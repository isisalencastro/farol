//! Embedders turn text into vectors. The default `HashEmbedder` needs no model (hashed words and character
//! trigrams): it makes Farol work offline from the first second and keeps tests deterministic. The `local-embed`
//! feature adds a real multilingual model (multilingual-e5-small, 384 dims, ONNX) downloaded once.

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Query,
    Passage,
}

pub trait Embedder: Send + Sync {
    /// Stored in the index: changing the embedder rebuilds the vectors.
    fn name(&self) -> String;
    fn embed(&self, texts: &[String], kind: Kind) -> Result<Vec<Vec<f32>>, String>;
}

pub fn fold(t: &str) -> String {
    t.to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            c => c,
        })
        .collect()
}

pub fn normalize(v: &mut [f32]) {
    let n = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if n > f32::EPSILON {
        v.iter_mut().for_each(|x| *x /= n);
    }
}

pub struct HashEmbedder {
    pub dim: usize,
}

impl Default for HashEmbedder {
    fn default() -> Self {
        HashEmbedder { dim: 512 }
    }
}

fn fnv(s: &str) -> u64 {
    s.bytes().fold(0xcbf29ce484222325, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3))
}

impl Embedder for HashEmbedder {
    fn name(&self) -> String {
        format!("hash-{}", self.dim)
    }
    fn embed(&self, texts: &[String], _: Kind) -> Result<Vec<Vec<f32>>, String> {
        Ok(texts
            .iter()
            .map(|t| {
                let mut v = vec![0f32; self.dim];
                for w in fold(t).split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() > 1) {
                    v[(fnv(w) % self.dim as u64) as usize] += 1.0;
                    // Trigrams make "embedding" close to "embeddings" and survive small typos.
                    let cs: Vec<char> = format!(" {w} ").chars().collect();
                    for g in cs.windows(3) {
                        v[(fnv(&g.iter().collect::<String>()) % self.dim as u64) as usize] += 0.3;
                    }
                }
                normalize(&mut v);
                v
            })
            .collect())
    }
}

#[cfg(feature = "local-embed")]
pub struct LocalEmbedder {
    model: std::sync::Mutex<fastembed::TextEmbedding>,
}

#[cfg(feature = "local-embed")]
impl LocalEmbedder {
    /// Downloads the model into `cache` the first time (~120 MB).
    pub fn new(cache: std::path::PathBuf) -> Result<Self, String> {
        let opts = fastembed::TextInitOptions::new(fastembed::EmbeddingModel::MultilingualE5Small).with_cache_dir(cache);
        let model = fastembed::TextEmbedding::try_new(opts).map_err(|e| e.to_string())?;
        Ok(LocalEmbedder { model: std::sync::Mutex::new(model) })
    }
}

#[cfg(feature = "local-embed")]
impl Embedder for LocalEmbedder {
    fn name(&self) -> String {
        "multilingual-e5-small".into()
    }
    fn embed(&self, texts: &[String], kind: Kind) -> Result<Vec<Vec<f32>>, String> {
        // E5 models were trained with these prefixes; leaving them out costs recall.
        let p = if kind == Kind::Query { "query: " } else { "passage: " };
        let input: Vec<String> = texts.iter().map(|t| format!("{p}{t}")).collect();
        let mut m = self.model.lock().map_err(|_| "embedder poisoned".to_string())?;
        let mut out = m.embed(input, None).map_err(|e| e.to_string())?;
        out.iter_mut().for_each(|v| normalize(v));
        Ok(out)
    }
}

pub fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_embedder_is_deterministic_and_close_for_related_text() {
        let e = HashEmbedder::default();
        let v = e
            .embed(&["Embeddings para busca".into(), "embedding de busca".into(), "receita de bolo".into()], Kind::Passage)
            .unwrap();
        assert!(dot(&v[0], &v[1]) > dot(&v[0], &v[2]) + 0.2);
        assert_eq!(v[0], e.embed(&["Embeddings para busca".into()], Kind::Query).unwrap()[0]);
    }
}
