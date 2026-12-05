//! `farol`: index, search, check, eval and serve a vault over MCP.
mod mcp;

use farol_core::{embed, eval, index::Index, okf, search, vault::Vault};
use std::process::ExitCode;

const HELP: &str = "farol: local knowledge engine (OKF notes, hybrid search, MCP)

usage:
  farol index  <vault>                      build or update the local index
  farol search <vault> <query> [-n N] [--mode words|vector|hybrid|hybrid_trust] [--json]
  farol check  <vault> [--fix --author human:<you>]   OKF conformance (and add missing type/generated)
  farol eval   <vault> <golden.json> [--cases]   retrieval metrics per search mode
  farol mcp    <vault>                      MCP server on stdio (for Claude Code, Cursor, ...)

FAROL_EMBED=hash forces the model-free embedder.";

fn embedder(vault: &Vault) -> Result<Box<dyn embed::Embedder>, String> {
    #[cfg(feature = "local-embed")]
    if std::env::var("FAROL_EMBED").as_deref() != Ok("hash") {
        return Ok(Box::new(embed::LocalEmbedder::new(vault.root.join(".farol").join("models"))?));
    }
    let _ = vault;
    Ok(Box::new(embed::HashEmbedder::default()))
}

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn positional(args: &[String]) -> Vec<String> {
    let mut out = vec![];
    let mut skip = false;
    for a in args {
        if skip {
            skip = false;
        } else if ["-n", "--mode", "--author"].contains(&a.as_str()) {
            skip = true;
        } else if !a.starts_with("--") {
            out.push(a.clone());
        }
    }
    out
}

fn run(args: Vec<String>) -> Result<(), String> {
    let pos = positional(&args);
    let cmd = pos.first().map(String::as_str).unwrap_or("help");
    if cmd == "help" || args.iter().any(|a| a == "--help" || a == "-h") {
        println!("{HELP}");
        return Ok(());
    }
    let vault = Vault::open(pos.get(1).ok_or("missing <vault>")?)?;
    let json = args.iter().any(|a| a == "--json");
    match cmd {
        "index" => {
            let e = embedder(&vault)?;
            let r = Index::open(&vault)?.sync(&vault, e.as_ref())?;
            println!("{} added, {} updated, {} removed, {} unchanged ({} chunks) with {}", r.added, r.updated, r.removed, r.unchanged, r.chunks, e.name());
        }
        "search" => {
            let query = pos.get(2).ok_or("missing <query>")?;
            let mode = match flag(&args, "--mode").as_deref() {
                None | Some("hybrid_trust") => search::Mode::HybridTrust,
                Some("hybrid") => search::Mode::Hybrid,
                Some("words") => search::Mode::Words,
                Some("vector") => search::Mode::Vector,
                Some(m) => return Err(format!("unknown mode: {m}")),
            };
            let n = flag(&args, "-n").and_then(|x| x.parse().ok()).unwrap_or(8);
            let e = embedder(&vault)?;
            let mut ix = Index::open(&vault)?;
            ix.sync(&vault, e.as_ref())?;
            let hits = search::search(&vault, &ix, e.as_ref(), query, mode, n, farol_core::now())?;
            if json {
                println!("{}", serde_json::to_string_pretty(&hits).map_err(|e| e.to_string())?);
            } else {
                for h in hits {
                    let trust = serde_json::to_string(&h.trust).unwrap_or_default();
                    println!("{:.4}  {}:{}  [{} · {}{}]", h.score, h.path, h.start_line, if h.kind.is_empty() { "-" } else { &h.kind }, trust.trim_matches('"'), if h.stale { " · stale" } else { "" });
                    println!("        {}", h.snippet.replace('\n', " ").chars().take(110).collect::<String>());
                }
            }
        }
        "check" => {
            let fix = args.iter().any(|a| a == "--fix");
            let author = flag(&args, "--author").unwrap_or_else(|| "human:unknown".into());
            let today = farol_core::now().format("%Y-%m-%d").to_string();
            let (mut bad, mut fixed) = (0, 0);
            for n in vault.notes() {
                let text = vault.read(&n)?;
                let p = okf::problems(&text);
                if p.is_empty() {
                    continue;
                }
                bad += 1;
                println!("{n}: {}", p.join("; "));
                if fix {
                    if let Some(t) = okf::ensure(&text, &n, &author, &today) {
                        vault.write(&n, &t, false)?;
                        fixed += 1;
                    }
                }
            }
            let total = vault.notes().len();
            println!("{} of {total} notes conformant to OKF v0.3{}", total - bad, if fix { format!(", {fixed} fixed") } else { String::new() });
            if bad > fixed {
                return Err("not conformant".into());
            }
        }
        "eval" => {
            let file = pos.get(2).ok_or("missing <golden.json>")?;
            let cases: Vec<eval::Case> = serde_json::from_str(&std::fs::read_to_string(file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            let e = embedder(&vault)?;
            let mut ix = Index::open(&vault)?;
            ix.sync(&vault, e.as_ref())?;
            let scores = eval::run(&vault, &ix, e.as_ref(), &cases, farol_core::now())?;
            if json {
                println!("{}", serde_json::to_string_pretty(&scores).map_err(|e| e.to_string())?);
            } else {
                print!("{}", eval::markdown(&scores, &e.name(), cases.len()));
            }
            if args.iter().any(|a| a == "--cases") {
                println!("\nfirst relevant hit per question (words / vector / hybrid / hybrid_trust):");
                for (q, r) in eval::ranks(&vault, &ix, e.as_ref(), &cases, farol_core::now())? {
                    let cell = |x: &Option<usize>| x.map_or("-".to_string(), |n| n.to_string());
                    println!("{:>3} {:>3} {:>3} {:>3}  {q}", cell(&r[0]), cell(&r[1]), cell(&r[2]), cell(&r[3]));
                }
            }
        }
        "mcp" => {
            let e = embedder(&vault)?;
            let mut ix = Index::open(&vault)?;
            ix.sync(&vault, e.as_ref())?;
            let stdin = std::io::stdin();
            mcp::Server::new(&vault, &mut ix, e.as_ref()).serve(stdin.lock(), std::io::stdout().lock())?;
        }
        other => return Err(format!("unknown command: {other}\n\n{HELP}")),
    }
    Ok(())
}

fn main() -> ExitCode {
    match run(std::env::args().skip(1).collect()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("farol: {e}");
            ExitCode::FAILURE
        }
    }
}
