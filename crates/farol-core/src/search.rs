//! Hybrid search: BM25 words and embedding similarity, fused by rank (RRF, k = 60) so the two scores never need
//! to be comparable, then weighted by each note's OKF trust. Every hit says why it was found.
use serde::Serialize;
use std::collections::HashMap;

use crate::embed::{Embedder, Kind};
use crate::index::{title_of, Index};
use crate::okf::{self, Trust};
use crate::vault::Vault;

const K: f64 = 60.0;
const POOL: usize = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Words,
    Vector,
    Hybrid,
    /// Hybrid weighted by OKF trust, status and staleness. The default.
    HybridTrust,
}

impl Mode {
    pub const ALL: [Mode; 4] = [Mode::Words, Mode::Vector, Mode::Hybrid, Mode::HybridTrust];
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Why {
    pub words_rank: Option<usize>,
    pub vector_rank: Option<usize>,
    pub trust_weight: f64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Hit {
    pub path: String,
    pub title: String,
    pub heading: String,
    pub start_line: usize,
    pub end_line: usize,
    pub snippet: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub status: String,
    pub trust: Trust,
    pub stale: bool,
    pub generated_by: String,
    pub score: f64,
    pub why: Why,
}

/// Best chunk per note, in order.
fn per_note(index: &Index, ids: &[i64]) -> Result<Vec<(String, i64)>, String> {
    let mut out: Vec<(String, i64)> = vec![];
    for &id in ids {
        let path = index.row(id)?.path;
        if !out.iter().any(|(p, _)| *p == path) {
            out.push((path, id));
        }
    }
    Ok(out)
}

pub fn search(
    vault: &Vault,
    index: &Index,
    embedder: &dyn Embedder,
    query: &str,
    mode: Mode,
    limit: usize,
    now: chrono::DateTime<chrono::FixedOffset>,
) -> Result<Vec<Hit>, String> {
    let (words, all_terms) = if mode == Mode::Vector {
        (vec![], true)
    } else {
        let (ids, all) = index.words_with_match(query, POOL)?;
        (per_note(index, &ids)?, all)
    };
    // A partial (OR) keyword match is weaker evidence than a full one: it counts half in the fusion.
    let words_weight = if all_terms { 1.0 } else { 0.5 };
    let vector = if mode == Mode::Words {
        vec![]
    } else {
        let q = embedder.embed(&[query.to_string()], Kind::Query)?.remove(0);
        let ids: Vec<i64> = index.vectors(&q, POOL)?.into_iter().map(|x| x.0).collect();
        per_note(index, &ids)?
    };
    // path -> (rrf, chunk id, words rank, vector rank)
    let mut fused: HashMap<String, (f64, i64, Option<usize>, Option<usize>)> = HashMap::new();
    for (i, (path, id)) in words.into_iter().enumerate() {
        fused.insert(path, (words_weight / (K + i as f64 + 1.0), id, Some(i + 1), None));
    }
    for (i, (path, id)) in vector.into_iter().enumerate() {
        let e = fused.entry(path).or_insert((0.0, id, None, None));
        e.0 += 1.0 / (K + i as f64 + 1.0);
        e.3 = Some(i + 1);
    }
    let mut hits: Vec<Hit> = vec![];
    for (path, (rrf, id, wr, vr)) in fused {
        let row = index.row(id)?;
        let o = vault.read(&path).map(|t| okf::parse(&t)).unwrap_or_default();
        let w = if mode == Mode::HybridTrust { okf::weight(&o, now) } else { 1.0 };
        hits.push(Hit {
            title: title_of(&path),
            heading: row.heading,
            start_line: row.start_line,
            end_line: row.end_line,
            snippet: row.text.chars().take(320).collect(),
            kind: o.kind.clone(),
            status: o.status.clone(),
            trust: okf::trust(&o),
            stale: okf::stale(&o, now),
            generated_by: o.generated_by.clone(),
            score: (rrf * w * 10_000.0).round() / 10_000.0,
            why: Why { words_rank: wr, vector_rank: vr, trust_weight: (w * 100.0).round() / 100.0 },
            path,
        });
    }
    hits.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.path.cmp(&b.path)));
    hits.truncate(limit);
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::embed::HashEmbedder;

    #[test]
    fn hybrid_finds_by_both_and_trust_reorders() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::open(d.path()).unwrap();
        let human = "---\ntype: Note\ngenerated: {by: \"human:ana\", at: 2026-12-01}\n---\n";
        let agent = "---\ntype: Note\nstatus: draft\ngenerated: {by: \"agent/1\", at: 2026-12-01}\n---\n";
        v.write("Rust ownership.md", &format!("{human}# Ownership\nCada valor tem um dono em Rust."), true).unwrap();
        v.write("Rust draft.md", &format!("{agent}# Ownership\nCada valor tem um dono em Rust."), true).unwrap();
        v.write("Bolo.md", "# Bolo\nreceita de cenoura", true).unwrap();
        let mut ix = Index::open(&v).unwrap();
        let e = HashEmbedder::default();
        ix.sync(&v, &e).unwrap();
        let now = okf::instant("2026-12-04T00:00:00Z").unwrap();
        let hits = search(&v, &ix, &e, "dono do valor rust", Mode::HybridTrust, 5, now).unwrap();
        assert_eq!(hits[0].path, "Rust ownership.md");
        assert_eq!(hits[0].trust, Trust::Human);
        assert!(hits[0].why.words_rank.is_some() && hits[0].why.vector_rank.is_some());
        assert_eq!(hits[0].start_line, 5);
        let draft = hits.iter().position(|h| h.path == "Rust draft.md").unwrap();
        assert_eq!(hits[draft].status, "draft");
        assert!(hits[0].score > hits[draft].score);
        assert!(search(&v, &ix, &e, "cenoura", Mode::Words, 5, now).unwrap()[0].path == "Bolo.md");
    }
}
