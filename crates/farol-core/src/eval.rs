//! Retrieval evaluation: a golden set of questions with the notes that answer them, scored per search mode.
//! This is how Farol proves hybrid + trust beats plain vector search instead of claiming it.
use serde::{Deserialize, Serialize};

use crate::embed::Embedder;
use crate::index::Index;
use crate::search::{search, Mode};
use crate::vault::Vault;

#[derive(Deserialize, Debug, Clone)]
pub struct Case {
    pub query: String,
    pub relevant: Vec<String>,
    /// Notes that would mislead (deprecated, stale, unreviewed drafts that contradict the answer).
    #[serde(default)]
    pub avoid: Vec<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Score {
    pub mode: Mode,
    pub recall_at_5: f64,
    pub mrr_at_10: f64,
    pub ndcg_at_10: f64,
    /// Share of questions with traps where a misleading note ranks above the first right one. Lower is better.
    pub trap_rate: f64,
}

fn round(x: f64) -> f64 {
    (x * 1000.0).round() / 1000.0
}

/// Binary-relevance metrics of one ranked list.
pub fn metrics(ranked: &[String], relevant: &[String]) -> (f64, f64, f64) {
    if relevant.is_empty() {
        return (0.0, 0.0, 0.0);
    }
    let rel = |p: &String| relevant.contains(p);
    let recall = ranked.iter().take(5).filter(|p| rel(p)).count() as f64 / relevant.len().min(5) as f64;
    let mrr = ranked.iter().take(10).position(rel).map_or(0.0, |i| 1.0 / (i as f64 + 1.0));
    let dcg: f64 = ranked.iter().take(10).enumerate().filter(|(_, p)| rel(p)).map(|(i, _)| 1.0 / (i as f64 + 2.0).log2()).sum();
    let ideal: f64 = (0..relevant.len().min(10)).map(|i| 1.0 / (i as f64 + 2.0).log2()).sum();
    (recall, mrr, dcg / ideal)
}

pub fn run(
    vault: &Vault,
    index: &Index,
    embedder: &dyn Embedder,
    cases: &[Case],
    now: chrono::DateTime<chrono::FixedOffset>,
) -> Result<Vec<Score>, String> {
    let mut out = vec![];
    for mode in Mode::ALL {
        let (mut r, mut m, mut n, mut traps, mut trapped) = (0.0, 0.0, 0.0, 0, 0);
        for c in cases {
            let ranked: Vec<String> = search(vault, index, embedder, &c.query, mode, 10, now)?.into_iter().map(|h| h.path).collect();
            let (a, b, d) = metrics(&ranked, &c.relevant);
            (r, m, n) = (r + a, m + b, n + d);
            if !c.avoid.is_empty() {
                traps += 1;
                let right = ranked.iter().position(|p| c.relevant.contains(p)).unwrap_or(usize::MAX);
                let wrong = ranked.iter().position(|p| c.avoid.contains(p)).unwrap_or(usize::MAX);
                if wrong < right {
                    trapped += 1;
                }
            }
        }
        let k = cases.len().max(1) as f64;
        out.push(Score {
            mode,
            recall_at_5: round(r / k),
            mrr_at_10: round(m / k),
            ndcg_at_10: round(n / k),
            trap_rate: round(trapped as f64 / traps.max(1) as f64),
        });
    }
    Ok(out)
}

/// A question and, per mode (in `Mode::ALL` order), the position of its first relevant hit.
pub type CaseRanks = (String, Vec<Option<usize>>);

/// Position (1-based) of the first relevant note per mode, for each question: where a mode wins or loses.
pub fn ranks(
    vault: &Vault,
    index: &Index,
    embedder: &dyn Embedder,
    cases: &[Case],
    now: chrono::DateTime<chrono::FixedOffset>,
) -> Result<Vec<CaseRanks>, String> {
    cases
        .iter()
        .map(|c| {
            let per_mode = Mode::ALL
                .iter()
                .map(|&m| {
                    let hits = search(vault, index, embedder, &c.query, m, 10, now)?;
                    Ok(hits.iter().position(|h| c.relevant.contains(&h.path)).map(|i| i + 1))
                })
                .collect::<Result<Vec<_>, String>>()?;
            Ok((c.query.clone(), per_mode))
        })
        .collect()
}

pub fn markdown(scores: &[Score], embedder: &str, cases: usize) -> String {
    let mut s = format!("Embedder: `{embedder}` · {cases} questions\n\n| Mode | Recall@5 | MRR@10 | nDCG@10 | Trap rate ↓ |\n|---|---|---|---|---|\n");
    for x in scores {
        let name = serde_json::to_string(&x.mode).unwrap_or_default().trim_matches('"').to_string();
        s.push_str(&format!("| {name} | {:.3} | {:.3} | {:.3} | {:.3} |\n", x.recall_at_5, x.mrr_at_10, x.ndcg_at_10, x.trap_rate));
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metrics_on_a_known_list() {
        let ranked: Vec<String> = ["a", "x", "b"].iter().map(|s| s.to_string()).collect();
        let (r, m, n) = metrics(&ranked, &["a".into(), "b".into()]);
        assert_eq!(r, 1.0);
        assert_eq!(m, 1.0);
        assert!((n - (1.0 + 0.5) / (1.0 + 1.0 / 3f64.log2())).abs() < 1e-9);
        assert_eq!(metrics(&ranked, &["z".into()]), (0.0, 0.0, 0.0));
    }
}
