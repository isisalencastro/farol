//! Notes are split into chunks by heading, then by paragraph, so each one fits what a small embedding model reads
//! well (~128 tokens). Every chunk keeps its heading and line range: that is the provenance agents get back.
use crate::okf;

pub const TARGET: usize = 600;

#[derive(Debug, Clone, PartialEq)]
pub struct Chunk {
    pub heading: String,
    /// 1-based, inclusive, counted in the whole file (front matter included), so editors can jump there.
    pub start_line: usize,
    pub end_line: usize,
    pub text: String,
}

pub fn chunks(text: &str) -> Vec<Chunk> {
    let (yaml, body) = okf::split(text);
    // Lines before the body: the front matter plus its two --- lines.
    let offset = yaml.map_or(0, |y| y.lines().count() + 2);
    let mut out: Vec<Chunk> = vec![];
    let mut heading = String::new();
    let mut buf: Vec<(usize, &str)> = vec![];
    let mut fence = false;
    let flush = |buf: &mut Vec<(usize, &str)>, heading: &str, out: &mut Vec<Chunk>| {
        // Paragraph-sized pieces until the target size.
        let mut cur: Vec<(usize, &str)> = vec![];
        let mut size = 0;
        let emit = |cur: &mut Vec<(usize, &str)>, out: &mut Vec<Chunk>| {
            let text = cur.iter().map(|x| x.1).collect::<Vec<_>>().join("\n").trim().to_string();
            if !text.is_empty() {
                out.push(Chunk { heading: heading.to_string(), start_line: cur[0].0, end_line: cur[cur.len() - 1].0, text });
            }
            cur.clear();
        };
        for &(n, l) in buf.iter() {
            if l.trim().is_empty() && size >= TARGET {
                emit(&mut cur, out);
                size = 0;
                continue;
            }
            size += l.len() + 1;
            cur.push((n, l));
        }
        emit(&mut cur, out);
        buf.clear();
    };
    for (i, line) in body.lines().enumerate() {
        let n = offset + i + 1;
        if line.trim_start().starts_with("```") {
            fence = !fence;
        }
        if !fence && line.starts_with('#') && line.trim_start_matches('#').starts_with(' ') {
            flush(&mut buf, &heading, &mut out);
            heading = line.trim_start_matches('#').trim().to_string();
        }
        buf.push((n, line));
    }
    flush(&mut buf, &heading, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_by_heading_with_file_line_numbers() {
        let n = "---\ntype: X\n---\nintro\n\n# One\nalpha\n```\n# not a heading\n```\n## Two\nbeta\n";
        let c = chunks(n);
        let got: Vec<_> = c.iter().map(|c| (c.heading.as_str(), c.start_line, c.end_line)).collect();
        assert_eq!(got, vec![("", 4, 5), ("One", 6, 10), ("Two", 11, 12)]);
        assert!(c[1].text.contains("# not a heading"));
    }

    #[test]
    fn long_sections_split_at_paragraphs() {
        let para = "word ".repeat(150);
        let n = format!("# Big\n{para}\n\n{para}\n\n{para}");
        let c = chunks(&n);
        assert_eq!(c.len(), 3);
        assert!(c.iter().all(|c| c.heading == "Big" && c.text.len() < 2 * TARGET));
    }
}
