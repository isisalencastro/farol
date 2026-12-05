//! Farol core: a local knowledge engine over a folder of Markdown notes.
//! `vault` (files) · `okf` (front matter) · `chunk` · `embed` · `index` (SQLite) · `search` (hybrid) · `eval`.
pub mod chunk;
pub mod embed;
pub mod eval;
pub mod index;
pub mod okf;
pub mod search;
pub mod vault;

pub use chrono;

pub fn now() -> chrono::DateTime<chrono::FixedOffset> {
    chrono::Local::now().fixed_offset()
}
