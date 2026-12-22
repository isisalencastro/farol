//! Open Knowledge Format (OKF v0.3, github.com/open-knowledge-format) front matter: what a note is (`type`, the only
//! required key), who wrote it (`generated`), who checked it (`verified`), whether it still holds (`status`) and until
//! when (`stale_after`). Farol reads it to weight search results and writes it without touching unknown keys.
use serde::Serialize;

#[derive(Serialize, Debug, Default, PartialEq, Clone)]
pub struct Okf {
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    pub description: String,
    pub tags: Vec<String>,
    /// draft, stable or deprecated. Empty means stable.
    pub status: String,
    pub stale_after: String,
    pub generated_by: String,
    pub generated_at: String,
    /// Verification events (by, at), as written.
    pub verified: Vec<(String, String)>,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Trust {
    /// A `human:` actor wrote it or verified it after the last change.
    Human,
    /// Only machines (agents, processes, teams) verified it.
    Machine,
    None,
}

/// Front matter (without the --- lines) and body. No front matter: the whole text is body.
pub fn split(text: &str) -> (Option<&str>, &str) {
    let t = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(rest) = t.strip_prefix("---\n").or_else(|| t.strip_prefix("---\r\n")) else { return (None, t) };
    let mut pos = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            return (Some(&rest[..pos]), &rest[pos + line.len()..]);
        }
        pos += line.len();
    }
    (None, t)
}

/// Each top-level key with the indented lines under it, kept verbatim so rewriting never loses anything.
fn blocks(yaml: &str) -> Vec<(String, String)> {
    let mut v: Vec<(String, String)> = vec![];
    for line in yaml.lines() {
        let nested = line.starts_with([' ', '\t']) || line.starts_with("- ");
        match line.split_once(':') {
            Some((k, _)) if !nested && !k.trim().is_empty() && !k.starts_with('#') => {
                v.push((k.trim().to_string(), line.to_string()))
            }
            _ => match v.last_mut() {
                Some(b) => {
                    b.1.push('\n');
                    b.1.push_str(line);
                }
                None => v.push((String::new(), line.to_string())),
            },
        }
    }
    v
}

fn clean(v: &str) -> String {
    let v = v.trim();
    let v = v.split(" #").next().unwrap_or(v).trim();
    v.trim_matches(|c| c == '"' || c == '\'').to_string()
}

fn scalar(block: &str) -> String {
    clean(block.lines().next().and_then(|l| l.split_once(':')).map_or("", |x| x.1))
}

/// `{by: x, at: y}` or `by: x` / `at: y` lines (indented or after `- `).
fn by_at(chunk: &str) -> (String, String) {
    let (mut by, mut at) = (String::new(), String::new());
    let t = chunk.trim().trim_start_matches("- ").trim().trim_start_matches('{').trim_end_matches('}');
    for part in t.split([',', '\n']) {
        let Some((k, v)) = part.trim().trim_start_matches("- ").split_once(':') else { continue };
        match k.trim() {
            "by" => by = clean(v),
            "at" => at = clean(v),
            _ => {}
        }
    }
    (by, at)
}

fn list(block: &str) -> Vec<String> {
    let first = scalar(block);
    if let Some(inner) = first.strip_prefix('[').and_then(|x| x.strip_suffix(']')) {
        return inner.split(',').map(clean).filter(|x| !x.is_empty()).collect();
    }
    if !first.is_empty() {
        return vec![first];
    }
    block.lines().skip(1).filter_map(|l| l.trim().strip_prefix("- ")).map(clean).collect()
}

pub fn parse(text: &str) -> Okf {
    let mut o = Okf::default();
    let Some(yaml) = split(text).0 else { return o };
    for (k, b) in blocks(yaml) {
        let rest = b.split_once(':').map_or("", |x| x.1);
        match k.as_str() {
            "type" => o.kind = scalar(&b),
            "title" => o.title = scalar(&b),
            "description" => o.description = scalar(&b),
            "tags" => o.tags = list(&b),
            "status" => o.status = scalar(&b),
            "stale_after" => o.stale_after = scalar(&b),
            "generated" => (o.generated_by, o.generated_at) = by_at(rest),
            "verified" => {
                let inline = rest.trim();
                let is_list = b.lines().skip(1).any(|l| l.trim_start().starts_with("- "));
                if !is_list {
                    // A bare mapping counts as a one-element list (OKF §5.2).
                    let body = if inline.is_empty() { b.split_once('\n').map_or("", |x| x.1) } else { inline };
                    o.verified.push(by_at(body));
                } else {
                    let mut cur = String::new();
                    for l in b.lines().skip(1) {
                        if l.trim_start().starts_with("- ") && !cur.is_empty() {
                            o.verified.push(by_at(&cur));
                            cur.clear();
                        }
                        cur.push_str(l);
                        cur.push('\n');
                    }
                    if !cur.trim().is_empty() {
                        o.verified.push(by_at(&cur));
                    }
                }
            }
            _ => {}
        }
    }
    o.verified.retain(|(by, at)| !by.is_empty() && !at.is_empty());
    o
}

type Instant = chrono::DateTime<chrono::FixedOffset>;

/// ISO 8601 with offset, or a bare date (UTC start of day, allowed again in v0.3).
pub fn instant(t: &str) -> Option<Instant> {
    chrono::DateTime::parse_from_rfc3339(t).ok().or_else(|| {
        chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d")
            .ok()
            .and_then(|d| d.and_hms_opt(0, 0, 0))
            .map(|d| d.and_utc().fixed_offset())
    })
}

/// Only verifications at or after `generated.at` count (OKF v0.3 §5.3).
pub fn trust(o: &Okf) -> Trust {
    let written = instant(&o.generated_at);
    let current: Vec<&String> = o
        .verified
        .iter()
        .filter(|(_, at)| match (instant(at), written) {
            (Some(v), Some(g)) => v >= g,
            (Some(_), None) => true,
            _ => false,
        })
        .map(|(by, _)| by)
        .collect();
    if current.iter().any(|by| by.starts_with("human:")) || o.generated_by.starts_with("human:") && o.verified.is_empty() {
        Trust::Human
    } else if !current.is_empty() {
        Trust::Machine
    } else {
        Trust::None
    }
}

/// Stale when `stale_after` has passed, or cannot be read (never treat that as fresh).
pub fn stale(o: &Okf, now: Instant) -> bool {
    !o.stale_after.is_empty() && instant(&o.stale_after).is_none_or(|v| now >= v)
}

/// How much search trusts a note: fresh and human-checked goes up; draft, stale and deprecated go down, never out.
pub fn weight(o: &Okf, now: Instant) -> f64 {
    let mut w = match o.status.as_str() {
        "" | "stable" => 1.0,
        "draft" => 0.85,
        "deprecated" => 0.5,
        _ => 0.9,
    };
    if stale(o, now) {
        w *= 0.6;
    }
    match trust(o) {
        Trust::Human => w * 1.15,
        Trust::Machine => w,
        Trust::None => w * 0.9,
    }
}

fn assemble(blocks: &[(String, String)], body: &str) -> String {
    let yaml: Vec<&str> = blocks.iter().map(|b| b.1.as_str()).collect();
    format!("---\n{}\n---\n{}", yaml.join("\n"), body)
}

/// Adds the missing required/provenance keys: `type` (from the folder, or "Note") and `generated` (`by`, `at`).
/// Unknown keys stay as they are. Returns None when the note already has both.
pub fn ensure(text: &str, path: &str, by: &str, at: &str) -> Option<String> {
    let (yaml, body) = split(text);
    let mut bs = yaml.map(blocks).unwrap_or_default();
    let has = |bs: &[(String, String)], k: &str| bs.iter().any(|b| b.0 == k);
    let before = bs.len();
    if !has(&bs, "type") {
        bs.insert(0, ("type".into(), format!("type: {}", kind_from_path(path))));
    }
    if !has(&bs, "generated") {
        bs.push(("generated".into(), format!("generated:\n  by: \"{by}\"\n  at: {at}")));
    }
    (bs.len() != before).then(|| assemble(&bs, body))
}

/// A note with no `type` gets its top folder's name ("Recipes/x.md" → "Recipes"), or "Note" at the root.
pub fn kind_from_path(path: &str) -> String {
    let p = path.replace('\\', "/");
    match p.split_once('/') {
        Some((dir, _)) if !dir.is_empty() => dir.to_string(),
        _ => "Note".to_string(),
    }
}

/// Records that `by` verified the note at `at` (one event per actor, latest wins). A person's review also ends the
/// draft: `status: draft` becomes `stable`. A machine's does not, and `deprecated` stays as it is.
pub fn verify(text: &str, path: &str, by: &str, at: &str) -> String {
    let base = ensure(text, path, by, &at[..10.min(at.len())]).unwrap_or_else(|| text.to_string());
    let o = parse(&base);
    let (yaml, body) = split(&base);
    let mut bs = yaml.map(blocks).unwrap_or_default();
    let mut events: Vec<(String, String)> = o.verified.into_iter().filter(|(b, _)| b != by).collect();
    events.push((by.to_string(), at.to_string()));
    let lines: Vec<String> = events.iter().map(|(b, a)| format!("  - by: \"{b}\"\n    at: {a}")).collect();
    let block = format!("verified:\n{}", lines.join("\n"));
    match bs.iter_mut().find(|b| b.0 == "verified") {
        Some(b) => b.1 = block,
        None => bs.push(("verified".into(), block)),
    }
    if by.starts_with("human:") && o.status == "draft" {
        if let Some(b) = bs.iter_mut().find(|b| b.0 == "status") {
            b.1 = "status: stable".into();
        }
    }
    assemble(&bs, body)
}

/// OKF §11 conformance problems of one note (empty = conformant).
pub fn problems(text: &str) -> Vec<String> {
    let mut v = vec![];
    match split(text).0 {
        None => v.push("missing front matter".into()),
        Some(_) if parse(text).kind.is_empty() => v.push("missing `type`".into()),
        _ => {}
    }
    let o = parse(text);
    if !o.status.is_empty() && !["draft", "stable", "deprecated"].contains(&o.status.as_str()) {
        v.push(format!("`status: {}` is outside draft|stable|deprecated (read as not stable)", o.status));
    }
    if !o.stale_after.is_empty() && instant(&o.stale_after).is_none() {
        v.push("`stale_after` is not an ISO 8601 date (read as stale)".into());
    }
    if !o.generated_at.is_empty() && instant(&o.generated_at).is_none() {
        v.push("`generated.at` is not an ISO 8601 date".into());
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(t: &str) -> Instant {
        instant(t).unwrap()
    }

    #[test]
    fn parses_nested_inline_and_list_forms() {
        let n = "---\ntype: Recipe\ntags: [a, b]\ngenerated:\n  by: \"agent/1\"\n  at: 2026-12-01\nverified:\n  - by: \"process:ci\"\n    at: 2026-12-02\n  - {by: \"human:ana\", at: 2026-12-03}\n---\nbody";
        let o = parse(n);
        assert_eq!(o.kind, "Recipe");
        assert_eq!(o.tags, vec!["a", "b"]);
        assert_eq!((o.generated_by.as_str(), o.generated_at.as_str()), ("agent/1", "2026-12-01"));
        assert_eq!(o.verified.len(), 2);
        assert_eq!(trust(&o), Trust::Human);
        let bare = parse("---\ntype: X\nverified: {by: \"team:docs\", at: 2026-12-02}\n---\n");
        assert_eq!(bare.verified, vec![("team:docs".into(), "2026-12-02".into())]);
        assert_eq!(trust(&bare), Trust::Machine);
    }

    #[test]
    fn verification_before_the_last_change_does_not_count() {
        let o = parse("---\ntype: X\ngenerated: {by: \"bot/1\", at: 2026-12-04}\nverified: {by: \"human:ana\", at: 2026-12-01}\n---\n");
        assert_eq!(trust(&o), Trust::None);
    }

    #[test]
    fn ensure_keeps_unknown_keys_and_is_idempotent() {
        let n = "---\ntags: [x]\naliases:\n  - y\n---\n# T\n";
        let e = ensure(n, "Recipes/Bread.md", "human:ana", "2026-12-04").unwrap();
        assert_eq!(e, "---\ntype: Recipes\ntags: [x]\naliases:\n  - y\ngenerated:\n  by: \"human:ana\"\n  at: 2026-12-04\n---\n# T\n");
        assert_eq!(ensure(&e, "Recipes/Bread.md", "human:ana", "2026-12-04"), None);
        assert!(ensure("plain", "Root.md", "human:ana", "2026-12-04").unwrap().starts_with("---\ntype: Note\n"));
        assert!(problems(&e).is_empty());
        assert_eq!(problems("plain"), vec!["missing front matter"]);
    }

    #[test]
    fn verify_replaces_the_same_actor() {
        let n = "---\ntype: X\ngenerated: {by: \"agent/1\", at: 2026-12-03}\n---\nb";
        let v1 = verify(n, "X.md", "human:ana", "2026-12-04T10:00:00Z");
        let v2 = verify(&v1, "X.md", "human:ana", "2026-12-05T10:00:00Z");
        assert_eq!(parse(&v2).verified, vec![("human:ana".into(), "2026-12-05T10:00:00Z".into())]);
        assert_eq!(trust(&parse(&v2)), Trust::Human);
        assert!(v2.ends_with("---\nb"));
    }

    #[test]
    fn only_a_person_ends_a_draft() {
        let note = |status: &str| format!("---\ntype: X\nstatus: {status}\nmine: kept\ngenerated: {{by: \"agent/1\", at: 2026-12-03}}\n---\nb");
        let after = |status: &str, by: &str| verify(&note(status), "X.md", by, "2026-12-04T10:00:00Z");
        let approved = after("draft", "human:ana");
        assert_eq!(parse(&approved).status, "stable");
        assert!(approved.contains("\nmine: kept\n"));
        assert_eq!(parse(&after("draft", "process:ci")).status, "draft");
        assert_eq!(parse(&after("deprecated", "human:ana")).status, "deprecated");
        let now = at("2026-12-04T12:00:00Z");
        assert!(weight(&parse(&approved), now) > weight(&parse(&note("draft")), now));
    }

    #[test]
    fn weight_orders_status_staleness_and_trust() {
        let now = at("2026-12-04T12:00:00Z");
        let base = parse("---\ntype: X\ngenerated: {by: \"human:ana\", at: 2026-12-01}\n---\n");
        let draft = Okf { status: "draft".into(), ..base.clone() };
        let old = Okf { stale_after: "2026-12-01".into(), ..base.clone() };
        let gone = Okf { status: "deprecated".into(), ..base.clone() };
        assert!(weight(&base, now) > weight(&draft, now));
        assert!(weight(&draft, now) > weight(&old, now));
        assert!(weight(&old, now) > weight(&gone, now));
        assert!(stale(&Okf { stale_after: "soon".into(), ..base }, now));
    }
}
