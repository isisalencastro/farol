# Farol

**Your notes, trusted by your AI.** A local knowledge engine for Markdown notes: it reads and writes the
[Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format) (OKF v0.3), searches by words
and meaning at once, weights every result by how much the note can be trusted, and serves it all to AI agents over
[MCP](https://modelcontextprotocol.io) with provenance. Everything runs on your machine.

**[See it compared with plain vector search](https://farol-isisalencastro.vercel.app)** · [em português](https://farol-isisalencastro.vercel.app/pt)

> Status: early version. The engine, the CLI and the MCP server are tested on Linux, Windows and macOS on every push. The
> desktop app (Tauri, in [`app/`](app)) is at 0.1.0. The [build plan](docs/plano-sdlc.md) is in Portuguese.

## Why

Vector search finds text that *sounds* right. In a real vault that includes the outdated playbook, the expired
rotation and the draft an agent wrote last week. Farol knows the difference: OKF tells it what a note is, who wrote it,
whether a person reviewed it, and whether it is still valid, and search uses that.

## Results

`farol eval` on the [example vault](examples/vault) (29 notes, 34 questions in English and Portuguese, 9 of them with
a misleading note planted: deprecated, stale, or an unreviewed agent draft that contradicts the answer):

| Mode | Recall@5 | MRR@10 | nDCG@10 | Trap rate ↓ |
|---|---|---|---|---|
| words (BM25) | 0.794 | 0.716 | 0.736 | 0.222 |
| vector (multilingual-e5-small) | 0.971 | 0.888 | 0.916 | 0.556 |
| hybrid (RRF) | 0.971 | 0.863 | 0.890 | 0.556 |
| **hybrid + OKF trust (Farol)** | **0.971** | 0.920 | 0.939 | **0.000** |

*Trap rate*: share of trap questions where a misleading note ranks above the right one. Plain vector search falls for
the trap more than half the time; Farol never does in this set, with the same recall. Honest caveats: the set is small
and was written by the author; with real vaults your numbers will differ. Run it on your own golden set.

## How it works

```
vault/ (Markdown + OKF front matter, Obsidian-compatible)
  └─ farol-core
       chunk   heading + paragraph chunks with line ranges (provenance)
       index   SQLite: FTS5 (BM25) + chunk vectors, incremental by content hash, in vault/.farol/
       embed   multilingual-e5-small via ONNX (feature local-embed), or a model-free hashing embedder
       search  BM25 ⊕ cosine by reciprocal rank fusion, partial keyword matches count half, × OKF trust weight
       okf     parse / validate / add missing keys / verify, never dropping unknown keys
       eval    recall@5, MRR@10, nDCG@10, trap rate
  ├─ farol (CLI)      index · search · check · eval · mcp
  └─ farol mcp        stdio JSON-RPC for Claude Code, Cursor, any MCP client
```

Trust weight: `stable` 1.0, `draft` 0.85, `deprecated` 0.5, stale ×0.6; reviewed by a `human:` actor after the last
change ×1.15, never reviewed ×0.9. Agents can propose notes, but proposals always land as `status: draft` signed by
the agent, without `verified`: only a person marks a note as reviewed, and that review turns the draft into `stable`.

## Use

```bash
cargo install --git https://github.com/isisalencastro/farol farol-cli --features local-embed
farol check  ~/notes                      # OKF conformance (--fix --author human:you adds type/generated)
farol search ~/notes "how do we deploy"   # hybrid + trust, with file:line and trust
farol eval   ~/notes golden.json --cases  # your own numbers
claude mcp add farol -- farol mcp ~/notes # give Claude Code your notes
```

MCP tools: `search`, `read_note`, `list_notes`, `neighbors`, `propose_note`.

## Português

Farol é um motor de conhecimento local para notas em Markdown: lê e escreve o padrão OKF, busca por palavras e por
sentido ao mesmo tempo, pesa cada resultado pela confiança da nota e entrega tudo para agentes de IA pelo MCP, com a
origem de cada trecho. Na avaliação acima, a busca só por vetor coloca uma nota enganosa na frente da certa em 56%
das perguntas com armadilha; o Farol, em 0%.

MIT · made by [Isis Alencastro](https://github.com/isisalencastro)
