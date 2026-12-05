//! A vault is a folder of Markdown notes: an OKF bundle and an Obsidian vault at the same time. The files are the
//! source of truth; Farol's index lives in `.farol/` and can always be rebuilt. Hidden folders are never touched.
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};

/// OKF reserved file names: listings and history, not concepts.
pub const RESERVED: [&str; 2] = ["index.md", "log.md"];

pub struct Vault {
    pub root: PathBuf,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Edge {
    pub from: String,
    /// Link target as written (`[[Name]]` → "Name", `[x](/a/b.md)` → "/a/b.md").
    pub to: String,
}

fn hidden(rel: &Path) -> bool {
    rel.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
}

/// Paths always use `/`, on every OS, so ids and links are portable.
pub fn rel_str(p: &Path) -> String {
    p.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")
}

impl Vault {
    pub fn open(root: impl Into<PathBuf>) -> Result<Vault, String> {
        let root = root.into();
        if !root.is_dir() {
            return Err(format!("not a folder: {}", root.display()));
        }
        Ok(Vault { root })
    }

    /// Every concept note (`.md`, not hidden, not reserved), sorted, as vault-relative `/` paths.
    pub fn notes(&self) -> Vec<String> {
        let mut out = vec![];
        let mut stack = vec![self.root.clone()];
        while let Some(dir) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else { continue };
            for e in entries.flatten() {
                let p = e.path();
                let Ok(rel) = p.strip_prefix(&self.root) else { continue };
                if hidden(rel) {
                    continue;
                }
                if p.is_dir() {
                    stack.push(p);
                } else if p.extension().is_some_and(|x| x == "md") {
                    let name = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
                    if !RESERVED.contains(&name.as_str()) {
                        out.push(rel_str(rel));
                    }
                }
            }
        }
        out.sort();
        out
    }

    /// Resolves a vault-relative path, refusing absolute paths, `..` and hidden folders.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf, String> {
        let r = Path::new(rel.trim().trim_start_matches('/'));
        let bad = rel.trim().is_empty() || r.components().any(|c| !matches!(c, Component::Normal(_))) || hidden(r);
        if bad {
            return Err(format!("invalid path: {rel}"));
        }
        Ok(self.root.join(r))
    }

    pub fn read(&self, rel: &str) -> Result<String, String> {
        fs::read_to_string(self.resolve(rel)?).map_err(|_| format!("note not found: {rel}"))
    }

    /// Writes next to the target and renames over it: a crash mid-write keeps the old note.
    pub fn write(&self, rel: &str, text: &str, create_only: bool) -> Result<(), String> {
        let p = self.resolve(rel)?;
        if p.extension().is_none_or(|x| x != "md") {
            return Err("notes must end in .md".into());
        }
        if create_only && p.exists() {
            return Err(format!("already exists: {rel}"));
        }
        if let Some(dir) = p.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = p.with_file_name(format!(".{}.farol-tmp", p.file_name().unwrap_or_default().to_string_lossy()));
        fs::write(&tmp, text).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &p).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            e.to_string()
        })
    }

    /// The link graph: `[[wikilinks]]` (Obsidian) and Markdown links to `.md` files (OKF).
    pub fn edges(&self) -> Vec<Edge> {
        self.notes()
            .into_iter()
            .flat_map(|n| {
                let text = self.read(&n).unwrap_or_default();
                links(&text).into_iter().map(move |to| Edge { from: n.clone(), to })
            })
            .collect()
    }

    /// Resolves a link target to a note path: by path (absolute `/x.md` or relative to `from`) or by name, the
    /// shallowest match winning (Obsidian's rule).
    pub fn resolve_link(&self, from: &str, to: &str, notes: &[String]) -> Option<String> {
        let to = to.split('#').next().unwrap_or("").trim();
        if to.is_empty() {
            return None;
        }
        if to.ends_with(".md") {
            let joined = if let Some(abs) = to.strip_prefix('/') {
                abs.to_string()
            } else {
                let dir = from.rsplit_once('/').map_or("", |x| x.0);
                normalize(&format!("{dir}/{to}"))
            };
            return notes.iter().find(|n| **n == joined).cloned();
        }
        let wanted = to.to_lowercase();
        notes
            .iter()
            .filter(|n| n.rsplit('/').next().unwrap_or(n).trim_end_matches(".md").to_lowercase() == wanted)
            .min_by_key(|n| n.matches('/').count())
            .cloned()
    }

    /// Notes that link to `rel`.
    pub fn backlinks(&self, rel: &str) -> Vec<String> {
        let notes = self.notes();
        let mut v: Vec<String> = self
            .edges()
            .into_iter()
            .filter(|e| e.from != rel && self.resolve_link(&e.from, &e.to, &notes).as_deref() == Some(rel))
            .map(|e| e.from)
            .collect();
        v.dedup();
        v
    }
}

fn normalize(p: &str) -> String {
    let mut parts: Vec<&str> = vec![];
    for s in p.split('/') {
        match s {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

/// Link targets in a note body, without repeats.
pub fn links(text: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let mut push = |t: &str| {
        let t = t.trim();
        if !t.is_empty() && !t.contains('\n') && !out.iter().any(|x| x == t) {
            out.push(t.to_string());
        }
    };
    for part in text.split("[[").skip(1) {
        if let Some(end) = part.find("]]") {
            push(part[..end].split(['|', '#']).next().unwrap_or(""));
        }
    }
    for part in text.split("](").skip(1) {
        if let Some(end) = part.find(')') {
            let target = &part[..end];
            if target.split('#').next().is_some_and(|t| t.ends_with(".md")) && !target.contains("://") {
                push(target.split('#').next().unwrap_or(""));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_reads_writes_and_links_safely() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::open(d.path()).unwrap();
        v.write("Ideas/Book.md", "# Book", true).unwrap();
        v.write("Ideas/Plan.md", "see [[Book]], [[Book|it]] and [ch](./Book.md#one)", true).unwrap();
        v.write("Deep/Down/Book.md", "other book", true).unwrap();
        v.write("index.md", "listing", false).unwrap();
        fs::create_dir_all(d.path().join(".obsidian")).unwrap();
        fs::write(d.path().join(".obsidian/x.md"), "x").unwrap();
        assert_eq!(v.notes(), vec!["Deep/Down/Book.md", "Ideas/Book.md", "Ideas/Plan.md"]);
        assert!(v.write("Ideas/Book.md", "x", true).is_err());
        for bad in ["../out.md", ".obsidian/y.md", "/etc/passwd/../x.md", "a.png"] {
            assert!(v.write(bad, "x", false).is_err(), "{bad}");
        }
        assert_eq!(links(&v.read("Ideas/Plan.md").unwrap()), vec!["Book", "./Book.md"]);
        let notes = v.notes();
        assert_eq!(v.resolve_link("Ideas/Plan.md", "Book", &notes).as_deref(), Some("Ideas/Book.md"));
        assert_eq!(v.resolve_link("Ideas/Plan.md", "/Deep/Down/Book.md", &notes).as_deref(), Some("Deep/Down/Book.md"));
        assert_eq!(v.backlinks("Ideas/Book.md"), vec!["Ideas/Plan.md"]);
    }
}
