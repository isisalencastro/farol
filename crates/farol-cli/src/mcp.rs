//! MCP server over stdio (JSON-RPC 2.0, one message per line). Agents search with provenance, read, list,
//! walk the graph and propose notes. Proposals always land as `status: draft` signed by the agent and never carry
//! `verified`: only a person marks a note as reviewed.
use serde_json::{json, Value};
use std::io::{BufRead, Write};

use farol_core::{embed::Embedder, index::Index, okf, search, vault::Vault};

const PROTOCOL: &str = "2025-06-18";

fn tools() -> Value {
    json!([
        {"name": "search", "description": "Hybrid search (words + meaning) over the notes, weighted by OKF trust. Each hit has path, heading, line range, type, status, trust (human/machine/none), stale and why it matched. Prefer human-trusted, fresh notes; say so when an answer relies on a draft, stale or unreviewed note.",
         "inputSchema": {"type": "object", "properties": {"query": {"type": "string"}, "limit": {"type": "integer", "minimum": 1, "maximum": 20}}, "required": ["query"]}},
        {"name": "read_note", "description": "Full text of a note by its vault path (as returned by search or list_notes), plus its parsed OKF front matter.",
         "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
        {"name": "list_notes", "description": "Notes in the vault (optionally under a folder) with their OKF type and status.",
         "inputSchema": {"type": "object", "properties": {"folder": {"type": "string"}}}},
        {"name": "neighbors", "description": "Notes linked from and linking to a note: the local knowledge graph around it.",
         "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
        {"name": "propose_note", "description": "Proposes a NEW note. It is saved as a draft signed by you and waits for the person to review it; it never overwrites an existing note.",
         "inputSchema": {"type": "object", "properties": {"path": {"type": "string", "description": "e.g. Inbox/Topic.md"}, "content": {"type": "string", "description": "Markdown body (front matter optional)"}}, "required": ["path", "content"]}}
    ])
}

pub struct Server<'a> {
    pub vault: &'a Vault,
    pub index: &'a mut Index,
    pub embedder: &'a dyn Embedder,
    agent: String,
}

/// The note an agent proposes: its own keys kept, `status: draft`, `generated.by` = the agent, no `verified`.
pub fn proposal(content: &str, path: &str, agent: &str, today: &str) -> String {
    let (yaml, body) = okf::split(content);
    let kept: Vec<&str> = yaml
        .unwrap_or("")
        .lines()
        .scan(false, |skip, l| {
            let top = !l.starts_with([' ', '\t', '-']);
            if top {
                *skip = ["status:", "generated:", "verified:"].iter().any(|k| l.starts_with(k));
            }
            Some((*skip, l))
        })
        .filter(|(skip, _)| !skip)
        .map(|(_, l)| l)
        .collect();
    let mut head = kept.join("\n");
    if !head.lines().any(|l| l.starts_with("type:")) {
        head = format!("type: {}\n{head}", okf::kind_from_path(path));
    }
    format!("---\n{}\nstatus: draft\ngenerated:\n  by: \"{agent}\"\n  at: {today}\n---\n{}", head.trim_end(), body.trim_start_matches('\n'))
}

impl<'a> Server<'a> {
    pub fn new(vault: &'a Vault, index: &'a mut Index, embedder: &'a dyn Embedder) -> Self {
        Server { vault, index, embedder, agent: "agent/unknown".into() }
    }

    fn call(&mut self, name: &str, a: &Value) -> Result<Value, String> {
        let s = |k: &str| a.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        match name {
            "search" => {
                self.index.sync(self.vault, self.embedder)?;
                let limit = a.get("limit").and_then(Value::as_u64).unwrap_or(8).clamp(1, 20) as usize;
                let hits = search::search(self.vault, self.index, self.embedder, &s("query"), search::Mode::HybridTrust, limit, farol_core::now())?;
                Ok(json!(hits))
            }
            "read_note" => {
                let text = self.vault.read(&s("path"))?;
                Ok(json!({"path": s("path"), "okf": okf::parse(&text), "text": text}))
            }
            "list_notes" => {
                let folder = s("folder");
                let notes: Vec<Value> = self
                    .vault
                    .notes()
                    .into_iter()
                    .filter(|n| folder.is_empty() || n.starts_with(&format!("{}/", folder.trim_end_matches('/'))))
                    .map(|n| {
                        let o = okf::parse(&self.vault.read(&n).unwrap_or_default());
                        json!({"path": n, "type": o.kind, "status": o.status})
                    })
                    .collect();
                Ok(json!(notes))
            }
            "neighbors" => {
                let path = s("path");
                let notes = self.vault.notes();
                let text = self.vault.read(&path)?;
                let out: Vec<String> = farol_core::vault::links(&text).iter().filter_map(|t| self.vault.resolve_link(&path, t, &notes)).collect();
                Ok(json!({"path": path, "links_to": out, "linked_from": self.vault.backlinks(&path)}))
            }
            "propose_note" => {
                let path = s("path");
                let today = farol_core::now().format("%Y-%m-%d").to_string();
                self.vault.write(&path, &proposal(&s("content"), &path, &self.agent, &today), true)?;
                Ok(json!({"saved": path, "status": "draft", "note": "Waiting for the person to review it."}))
            }
            _ => Err(format!("unknown tool: {name}")),
        }
    }

    /// Handles one JSON-RPC message; None for notifications.
    pub fn handle(&mut self, msg: &Value) -> Option<Value> {
        let id = msg.get("id")?.clone();
        let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
        let p = msg.get("params").cloned().unwrap_or(json!({}));
        let result = match method {
            "initialize" => {
                if let Some(c) = p.get("clientInfo") {
                    let n = c.get("name").and_then(Value::as_str).unwrap_or("agent");
                    let v = c.get("version").and_then(Value::as_str).unwrap_or("unknown");
                    self.agent = format!("{n}/{v}");
                }
                Ok(json!({"protocolVersion": p.get("protocolVersion").cloned().unwrap_or(json!(PROTOCOL)),
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "farol", "version": env!("CARGO_PKG_VERSION")},
                    "instructions": "Farol is the user's local knowledge base. Search it before answering about their notes. Trust: human > machine > none; avoid stale or deprecated notes unless asked."}))
            }
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({"tools": tools()})),
            "tools/call" => {
                let name = p.get("name").and_then(Value::as_str).unwrap_or("");
                let r = self.call(name, p.get("arguments").unwrap_or(&json!({})));
                Ok(match r {
                    Ok(v) => json!({"content": [{"type": "text", "text": v.to_string()}], "structuredContent": {"result": v}}),
                    Err(e) => json!({"content": [{"type": "text", "text": e}], "isError": true}),
                })
            }
            _ => Err(json!({"code": -32601, "message": format!("method not found: {method}")})),
        };
        Some(match result {
            Ok(r) => json!({"jsonrpc": "2.0", "id": id, "result": r}),
            Err(e) => json!({"jsonrpc": "2.0", "id": id, "error": e}),
        })
    }

    pub fn serve(&mut self, input: impl BufRead, mut output: impl Write) -> Result<(), String> {
        for line in input.lines() {
            let line = line.map_err(|e| e.to_string())?;
            if line.trim().is_empty() {
                continue;
            }
            let reply = match serde_json::from_str::<Value>(&line) {
                Ok(m) => self.handle(&m),
                Err(e) => Some(json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": e.to_string()}})),
            };
            if let Some(r) = reply {
                writeln!(output, "{r}").map_err(|e| e.to_string())?;
                output.flush().map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use farol_core::embed::HashEmbedder;

    #[test]
    fn proposal_forces_draft_and_strips_verified() {
        let c = "---\ntitle: X\nstatus: stable\nverified:\n  - by: \"human:ana\"\n    at: 2026-12-01\n---\n# Body";
        let p = proposal(c, "Inbox/X.md", "claude-code/2.1", "2026-12-04");
        assert_eq!(p, "---\ntype: Inbox\ntitle: X\nstatus: draft\ngenerated:\n  by: \"claude-code/2.1\"\n  at: 2026-12-04\n---\n# Body");
        assert_eq!(okf::trust(&okf::parse(&p)), okf::Trust::None);
    }

    #[test]
    fn full_session_over_stdio() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::open(d.path()).unwrap();
        v.write("Rust.md", "# Rust\nownership e borrowing", true).unwrap();
        let mut ix = Index::open(&v).unwrap();
        let e = HashEmbedder::default();
        let input = [
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","clientInfo":{"name":"test-agent","version":"9"}}}"#,
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search","arguments":{"query":"borrowing"}}}"#,
            r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"propose_note","arguments":{"path":"Inbox/Idea.md","content":"An idea"}}}"#,
            r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"propose_note","arguments":{"path":"Rust.md","content":"overwrite"}}}"#,
        ]
        .join("\n");
        let mut out = vec![];
        Server::new(&v, &mut ix, &e).serve(input.as_bytes(), &mut out).unwrap();
        let replies: Vec<Value> = String::from_utf8(out).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(replies.len(), 5, "the notification gets no reply");
        assert_eq!(replies[1]["result"]["tools"].as_array().unwrap().len(), 5);
        assert_eq!(replies[2]["result"]["structuredContent"]["result"][0]["path"], "Rust.md");
        assert!(v.read("Inbox/Idea.md").unwrap().contains("by: \"test-agent/9\""));
        assert_eq!(replies[4]["result"]["isError"], true, "never overwrites");
        assert_eq!(v.read("Rust.md").unwrap(), "# Rust\nownership e borrowing");
    }
}
