//! The local index: one SQLite file in `<vault>/.farol/index.db` with FTS5 (words, BM25) and the chunk vectors.
//! Incremental: a note is re-chunked and re-embedded only when its content hash changes. Deletable at any time.
use rusqlite::{params, Connection};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;

use crate::chunk;
use crate::embed::{Embedder, Kind};
use crate::vault::Vault;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes (path TEXT PRIMARY KEY, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL,
  heading TEXT NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  text TEXT NOT NULL,
  vector BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_by_path ON chunks (path);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, heading, title, tokenize = 'unicode61 remove_diacritics 2');
";

/// Function words (English and Portuguese, accents folded) that only add noise to BM25 for questions in natural
/// language. Short on purpose: content words must never be dropped.
const STOPWORDS: &[&str] = &[
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from", "how", "i", "in", "is", "it",
    "my", "of", "on", "or", "our", "should", "the", "to", "we", "what", "when", "where", "which", "who", "why",
    "with", "you", "como", "da", "de", "do", "das", "dos", "e", "em", "mais", "me", "na", "no", "o", "os", "as",
    "para", "por", "qual", "que", "se", "um", "uma",
];

pub struct Index {
    pub conn: Connection,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Report {
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
    pub unchanged: usize,
    pub chunks: usize,
}

#[derive(Debug, Clone)]
pub struct Row {
    pub id: i64,
    pub path: String,
    pub heading: String,
    pub start_line: usize,
    pub end_line: usize,
    pub text: String,
}

fn hash(t: &str) -> String {
    Sha256::digest(t.as_bytes())[..16].iter().map(|b| format!("{b:02x}")).collect()
}

fn to_bytes(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

pub fn from_bytes(b: &[u8]) -> Vec<f32> {
    b.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect()
}

pub fn title_of(path: &str) -> String {
    path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").to_string()
}

impl Index {
    pub fn open(vault: &Vault) -> Result<Index, String> {
        let dir = vault.root.join(".farol");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Self::at(&dir.join("index.db"))
    }

    pub fn at(path: &std::path::Path) -> Result<Index, String> {
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
        Ok(Index { conn })
    }

    fn meta(&self, key: &str) -> Option<String> {
        self.conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0)).ok()
    }

    fn remove(&self, path: &str) -> Result<(), String> {
        let e = |e: rusqlite::Error| e.to_string();
        self.conn
            .execute("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE path = ?1)", [path])
            .map_err(e)?;
        self.conn.execute("DELETE FROM chunks WHERE path = ?1", [path]).map_err(e)?;
        self.conn.execute("DELETE FROM notes WHERE path = ?1", [path]).map_err(e)?;
        Ok(())
    }

    /// Brings the index in line with the vault. A different embedder than last time wipes the vectors first.
    pub fn sync(&mut self, vault: &Vault, embedder: &dyn Embedder) -> Result<Report, String> {
        let e = |e: rusqlite::Error| e.to_string();
        if self.meta("embedder").as_deref() != Some(&embedder.name()) {
            self.conn.execute_batch("DELETE FROM chunks; DELETE FROM chunks_fts; DELETE FROM notes;").map_err(e)?;
            self.conn
                .execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('embedder', ?1)", [embedder.name()])
                .map_err(e)?;
        }
        let known: HashMap<String, String> = {
            let mut q = self.conn.prepare("SELECT path, hash FROM notes").map_err(e)?;
            let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?;
            rows.collect::<Result<_, _>>().map_err(e)?
        };
        let mut report = Report::default();
        let notes = vault.notes();
        for path in &notes {
            let Ok(text) = vault.read(path) else { continue };
            let h = hash(&text);
            match known.get(path) {
                Some(old) if *old == h => {
                    report.unchanged += 1;
                    continue;
                }
                Some(_) => report.updated += 1,
                None => report.added += 1,
            }
            let cs = chunk::chunks(&text);
            let title = title_of(path);
            // The model sees the title and heading too: "Setup" alone means nothing, "Rust > Setup" does.
            let inputs: Vec<String> = cs.iter().map(|c| format!("{title} > {}\n{}", c.heading, c.text)).collect();
            let vectors = if inputs.is_empty() { vec![] } else { embedder.embed(&inputs, Kind::Passage)? };
            let tx = self.conn.transaction().map_err(e)?;
            tx.execute("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE path = ?1)", [path])
                .map_err(e)?;
            tx.execute("DELETE FROM chunks WHERE path = ?1", [path]).map_err(e)?;
            for (c, v) in cs.iter().zip(&vectors) {
                tx.execute(
                    "INSERT INTO chunks (path, heading, start_line, end_line, text, vector) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![path, c.heading, c.start_line as i64, c.end_line as i64, c.text, to_bytes(v)],
                )
                .map_err(e)?;
                let id = tx.last_insert_rowid();
                tx.execute(
                    "INSERT INTO chunks_fts (rowid, text, heading, title) VALUES (?1, ?2, ?3, ?4)",
                    params![id, c.text, c.heading, title],
                )
                .map_err(e)?;
            }
            tx.execute("INSERT OR REPLACE INTO notes (path, hash) VALUES (?1, ?2)", params![path, h]).map_err(e)?;
            tx.commit().map_err(e)?;
            report.chunks += cs.len();
        }
        for gone in known.keys().filter(|k| !notes.contains(k)) {
            self.remove(gone)?;
            report.removed += 1;
        }
        Ok(report)
    }

    pub fn row(&self, id: i64) -> Result<Row, String> {
        self.conn
            .query_row(
                "SELECT id, path, heading, start_line, end_line, text FROM chunks WHERE id = ?1",
                [id],
                |r| {
                    Ok(Row {
                        id: r.get(0)?,
                        path: r.get(1)?,
                        heading: r.get(2)?,
                        start_line: r.get::<_, i64>(3)? as usize,
                        end_line: r.get::<_, i64>(4)? as usize,
                        text: r.get(5)?,
                    })
                },
            )
            .map_err(|e| e.to_string())
    }

    /// BM25 over chunk text, heading and note title (title weighs most). All words first; any word if none match.
    pub fn words(&self, query: &str, limit: usize) -> Result<Vec<i64>, String> {
        Ok(self.words_with_match(query, limit)?.0)
    }

    /// Same, also saying whether every word matched (`true`) or only some (the weaker OR fallback).
    pub fn words_with_match(&self, query: &str, limit: usize) -> Result<(Vec<i64>, bool), String> {
        let terms: Vec<String> = crate::embed::fold(query)
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| w.len() > 1 && !STOPWORDS.contains(w))
            .map(|w| format!("\"{w}\"*"))
            .collect();
        if terms.is_empty() {
            return Ok((vec![], true));
        }
        let run = |q: &str| -> Result<Vec<i64>, String> {
            let mut st = self
                .conn
                .prepare("SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?1 ORDER BY bm25(chunks_fts, 1.0, 2.0, 4.0) LIMIT ?2")
                .map_err(|e| e.to_string())?;
            let rows = st.query_map(params![q, limit as i64], |r| r.get(0)).map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<i64>, _>>().map_err(|e| e.to_string())
        };
        let all = run(&terms.join(" AND "))?;
        if !all.is_empty() || terms.len() == 1 {
            return Ok((all, true));
        }
        Ok((run(&terms.join(" OR "))?, false))
    }

    /// Cosine over every chunk vector. Brute force on purpose.
    /// shortcut: linear scan, fine to ~100k chunks (tens of ms); switch to sqlite-vec when vaults outgrow it.
    pub fn vectors(&self, query: &[f32], limit: usize) -> Result<Vec<(i64, f32)>, String> {
        let mut st = self.conn.prepare("SELECT id, vector FROM chunks").map_err(|e| e.to_string())?;
        let mut rows = st.query([]).map_err(|e| e.to_string())?;
        let mut best: Vec<(i64, f32)> = vec![];
        while let Some(r) = rows.next().map_err(|e| e.to_string())? {
            let blob = r.get_ref(1).map_err(|e| e.to_string())?.as_blob().map_err(|e| e.to_string())?;
            if blob.len() != query.len() * 4 {
                continue;
            }
            best.push((r.get(0).map_err(|e| e.to_string())?, crate::embed::dot(&from_bytes(blob), query)));
        }
        best.sort_by(|a, b| b.1.total_cmp(&a.1));
        best.truncate(limit);
        Ok(best)
    }

    pub fn stats(&self) -> (usize, usize) {
        let count = |q: &str| self.conn.query_row(q, [], |r| r.get::<_, i64>(0)).unwrap_or(0) as usize;
        (count("SELECT COUNT(*) FROM notes"), count("SELECT COUNT(*) FROM chunks"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::embed::HashEmbedder;

    #[test]
    fn sync_is_incremental_and_follows_deletes() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::open(d.path()).unwrap();
        v.write("a.md", "# Rust\nownership e borrowing", true).unwrap();
        v.write("b.md", "# Bolo\nreceita de cenoura", true).unwrap();
        let mut ix = Index::open(&v).unwrap();
        let e = HashEmbedder::default();
        let r = ix.sync(&v, &e).unwrap();
        assert_eq!((r.added, r.chunks), (2, 2));
        assert_eq!(ix.sync(&v, &e).unwrap().unchanged, 2);
        v.write("a.md", "# Rust\nlifetimes", false).unwrap();
        std::fs::remove_file(d.path().join("b.md")).unwrap();
        let r = ix.sync(&v, &e).unwrap();
        assert_eq!((r.updated, r.removed, r.unchanged), (1, 1, 0));
        assert_eq!(ix.stats(), (1, 1));
        let hit = ix.words("lifetime", 5).unwrap();
        assert_eq!(ix.row(hit[0]).unwrap().path, "a.md");
        assert!(ix.words("cenoura", 5).unwrap().is_empty());
        assert_eq!(ix.words("lifetimes inexistente", 5).unwrap().len(), 1, "falls back to any word");
    }
}
