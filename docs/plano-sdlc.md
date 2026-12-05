# Farol · plano de construção (SDLC)

> "Farol: your notes, trusted by your AI."
> Motor de conhecimento local e open source: notas em Markdown no padrão OKF, busca híbrida que pesa a confiança da
> nota e MCP com proveniência. App desktop no estilo Obsidian (Tauri). O RING Hub é o primeiro cliente.

## 1. Planejamento

| Item | Definição |
|---|---|
| Problema | IAs leem notas sem saber o que é confiável, atual ou escrito por outra IA. Apps de notas não falam com agentes; RAGs não respeitam a autoria. |
| Público | Dev/AI engineer com vault Obsidian; quem quer memória local para Claude/Cursor/agentes. |
| Diferenciais (medidos) | 1) busca híbrida + peso de confiança OKF, com **eval público com números**; 2) **OKF v0.3** lido, escrito e validado; 3) **MCP com proveniência** (nota, seção, linhas, quem escreveu, revisada, vencida); 4) **fila de revisão**: o que agente escreve entra como rascunho até a pessoa aprovar; 5) tudo local, nuvem opcional. |
| Fora da v1 | Plugins de terceiros, Canvas, publicar site, sync próprio pago, celular. |
| Sucesso | Eval mostra híbrida+confiança > só vetor (recall@5 e MRR); abre vault Obsidian de 1.000 notas sem erro; MCP funcionando no Claude Code; post + portfólio. |
| Riscos | Escopo "Obsidian inteiro" (cortar pela lista acima); modelos pesados (baixar sob demanda); builds macOS/Windows (decidir CI). |
| Licença | MIT. Repo `isisalencastro/farol`. |

## 2. Requisitos

**Funcionais**
- RF1 Abrir uma pasta como vault (OKF bundle e vault Obsidian ao mesmo tempo).
- RF2 Editor Markdown com prévia ao vivo, `[[links]]`, backlinks, tags, abas.
- RF3 Pastas, nota diária, modelos, paleta de comandos, busca rápida.
- RF4 Grafo de notas (filtro por tipo/tag, cor por confiança).
- RF5 Cabeçalho OKF: criar, migrar, validar (`farol check`), selo de confiança, botão Revisei.
- RF6 Índice local: palavras (FTS5) + vetores (sqlite-vec), incremental por hash.
- RF7 Busca híbrida RRF + peso OKF, com "por que este resultado".
- RF8 Servidor MCP (stdio e HTTP local): `search`, `read_note`, `list`, `neighbors`, `propose_note`, `log_session`.
- RF9 Fila de revisão das propostas de agentes (aprovar, editar, recusar).
- RF10 Ditado local (whisper.cpp) com atalho global.
- RF11 Sync opcional com Pinecone (chave do próprio usuário).
- RF12 Eval de busca (`farol eval`) com conjunto de perguntas e relatório.

**Não funcionais**
- Local-first: nada sai do PC sem o usuário ligar a nuvem. Chaves no chaveiro do sistema.
- Desempenho: indexar 1.000 notas < 60 s (CPU); busca < 150 ms; abrir vault < 2 s.
- Os `.md` são a fonte da verdade; o índice (`.farol/`) é descartável e se refaz.
- Nunca reescrever nota sem ação do usuário; chaves YAML desconhecidas preservadas.
- Acessível (teclado, contraste, reduzir movimento). Temas: escuro azul-marinho + branco; claro branco + azul-marinho.
- Linux, Windows e macOS desde a v1 (CI nos três).

## 3. Design

```
 farol-core (crate Rust, sem Tauri)      ← o coração, testado sozinho
   vault · okf · indice (SQLite FTS5 + sqlite-vec) · embed (fastembed/ONNX) · busca · grafo · eval
     ├── farol-app   (Tauri 2 + React + CodeMirror 6)   interface
     ├── farol-cli   farol index | search | check | eval | mcp
     └── farol-mcp   stdio + HTTP 127.0.0.1 (token)      agentes (Claude Code, Cursor, RING Hub)
```

ADRs (decisões registradas em `docs/adr/`):
1. Núcleo em Rust separado da interface: o mesmo código serve app, CLI e MCP.
2. SQLite único com FTS5 + vetores em BLOB com varredura linear (até ~100 mil trechos em dezenas de ms); sqlite-vec só quando um vault passar disso.
3. Embeddings `multilingual-e5-small` (384) via fastembed, baixado na primeira indexação.
4. Trechos por título e parágrafo (≤ 600 caracteres), id estável `caminho#título#n`.
5. Fusão RRF (k=60) × peso OKF; reranker opcional só se o eval provar ganho.
6. OKF v0.3 como formato canônico; `[[wikilinks]]` mantidos (Obsidian) e traduzidos para links OKF na exportação.
7. Proposta de agente = arquivo com `status: draft` e `generated.by: <agente>`, nunca `verified`.

## 4. Implementação (parte por parte)

Cada parte termina com teste e demo. Ordem pensada para ter algo útil cedo.

| # | Parte | Entrega | Pronto quando |
|---|---|---|---|
| P0 | Base | Monorepo (cargo workspace + app), CI de testes, lint, README esqueleto, tokens de tema | `cargo test` e `npm test` verdes |
| P1 | Vault + OKF | `farol-core::vault` e `okf` (portar `okf.rs` da RING), `farol check` | Valida bundles de exemplo do OKF e um vault Obsidian real |
| P2 | Índice | FTS5 + sqlite-vec, embeddings, indexação incremental | 1.000 notas < 60 s; mudar uma nota reindexa só ela |
| P3 | Busca | RRF + peso OKF + explicação; `farol search` | Testes de ordem; < 150 ms |
| P4 | Eval | `farol eval`: conjunto dourado (50 perguntas), recall@5, MRR, nDCG; compara palavras / vetor / híbrida / híbrida+confiança | Relatório Markdown com números, commitado |
| P5 | MCP | `farol mcp` stdio + HTTP, 6 ferramentas, proveniência, log de atividade | Claude Code busca e propõe nota num vault real |
| P6 | App: vault e editor | Árvore, abas, CodeMirror ao vivo, `[[links]]`, backlinks, paleta, busca rápida, temas | Edita o dia inteiro sem abrir o Obsidian |
| P7 | App: conhecimento | Grafo, selo de confiança, Revisei, fila de revisão, modelos, nota diária, migração OKF com prévia | Proposta do agente aprovada pela fila vira `verified` |
| P8 | Ditado | whisper.cpp (whisper-rs), botão e atalho global | Ditar uma nota de 2 min offline |
| P9 | Sync Pinecone | Envio de trechos + metadados OKF, chave no chaveiro, só pastas marcadas | Busca usa a nuvem quando ligada e segue local quando desligada |
| P10 | RING Hub | KB do RING Hub passa a usar o Farol pelo MCP | Post do Hub pode citar o motor |

## 5. Testes

- Unidade: `farol-core` (OKF, trechos, RRF, peso, grafo), núcleo TS da interface.
- Integração: CLI e MCP contra vaults de exemplo (fixtures no repo: OKF oficial, Obsidian, vault bagunçado).
- Qualidade da busca: `farol eval` roda no CI; queda de recall@5 maior que 2 pontos quebra o build.
- Interface: Playwright (abrir vault, editar, buscar, revisar, tema claro/escuro).
- Desempenho: benchmark com vault sintético de 1.000 e 10.000 notas.
- Segurança: MCP só em 127.0.0.1 com token; caminhos sem `..`; nenhuma chave em log.

## 6. Implantação

- CI no GitHub Actions (exceção aprovada em 04/12/2026, só para o Farol público): testes, clippy, build com o modelo real e eval em Linux, Windows e macOS a cada push. Release montado localmente juntando os binários dos três sistemas.
- `cargo install farol-cli` e binário do MCP para quem só quer o motor.
- LP no GitHub Pages (PT/EN), vídeo curto, README com o gráfico do eval.
- Portfólio: card no lugar do Radar de Vagas. LinkedIn pessoal: terça, com OK dela, algumas semanas depois do post do RING Hub.

## 7. Manutenção

- Issues com modelos (bug, ideia), CHANGELOG, versão semântica.
- Acompanhar o OKF (spec em `open-knowledge-format/open-knowledge-format`); teste de conformidade por versão.
- Eval cresce com cada bug de busca relatado (vira pergunta no conjunto dourado).
- Roadmap pós-v1: Windows/macOS, reranker, importação do Notion, celular só leitura.
