"""Builds examples/vault and examples/golden.json: a small developer knowledge base with realistic traps
(deprecated, stale and unreviewed agent notes that contradict the trusted ones). Re-run to regenerate."""
import json, pathlib, shutil

ROOT = pathlib.Path(__file__).parent
V = ROOT / "vault"
H = 'generated: {by: "human:sam", at: 2026-11-02}'
A = 'generated: {by: "notes-agent/1.0", at: 2026-11-20}'

notes = {
"Engineering/Deploy to production.md": f"---\ntype: Playbook\n{H}\nverified: {{by: \"human:sam\", at: 2026-11-03}}\n---\n# Deploy to production\nRun `make release VERSION=x.y.z` from a clean main branch. The pipeline builds the container, runs smoke tests and promotes it with a blue-green switch. Rollback: `make rollback`.\n\nNever deploy on Fridays after 3 pm.",
"Engineering/Deploy to production (2024).md": f"---\ntype: Playbook\nstatus: deprecated\nsuperseded_by: /Engineering/Deploy to production.md\n{H}\n---\n# Deploy to production (old)\nSSH into the box, `scp` the tarball, restart the service with systemctl and pray. Rollback by copying the previous tarball back.",
"Engineering/API rate limits.md": f"---\ntype: Reference\n{H}\nverified: {{by: \"human:sam\", at: 2026-11-04}}\n---\n# API rate limits\nThe public API allows 1000 requests per minute per key. Bursts above that get HTTP 429 with a Retry-After header. Internal services are exempt.",
"Inbox/Rate limit notes.md": f"---\ntype: Reference\nstatus: draft\n{A}\n---\n# Rate limit notes\nI think the API allows about 100 requests per minute per key before returning 429 errors.",
"Engineering/On-call rotation.md": f"---\ntype: Process\n{H}\nstale_after: 2025-12-31\n---\n# On-call rotation\nOn-call rotates every week on Monday. Primary: Ana, secondary: Bruno. Page through the old PagerDuty account.",
"Engineering/On-call 2026.md": f"---\ntype: Process\n{H}\nverified: {{by: \"human:sam\", at: 2026-11-05}}\n---\n# On-call 2026\nRotation changes every two weeks on Wednesday. Pages go through Opsgenie. The schedule lives in the team calendar.",
"Engineering/Postgres backups.md": f"---\ntype: Playbook\n{H}\n---\n# Postgres backups\nNightly `pg_dump` at 02:00 UTC to object storage, kept for 30 days. Point-in-time recovery uses WAL archiving. Test a restore every month.",
"Inbox/Backup idea.md": f"---\ntype: Idea\nstatus: draft\n{A}\n---\n# Backup idea\nMaybe we could stop backing up Postgres since the disks are replicated.",
"Engineering/Rust borrow checker errors.md": f"---\ntype: Reference\n{H}\n---\n# Rust borrow checker errors\nE0499: cannot borrow as mutable more than once. E0502: cannot borrow as mutable because it is also borrowed as immutable. Fix by shortening lifetimes, cloning, or splitting the struct.",
"Engineering/Git workflow.md": f"---\ntype: Process\n{H}\n---\n# Git workflow\nShort-lived branches, squash merge into main, conventional commit messages. Rebase on main before opening the pull request.",
"Engineering/Docker images.md": f"---\ntype: Reference\n{H}\n---\n# Docker images\nUse multi-stage builds with a distroless final stage. Pin base images by digest. Keep images under 200 MB.",
"Engineering/Observability.md": f"---\ntype: Reference\n{H}\n---\n# Observability\nLogs go to Loki, metrics to Prometheus, traces through OpenTelemetry to Tempo. Every service exposes /healthz and /metrics.",
"Engineering/Testing strategy.md": f"---\ntype: Process\n{H}\n---\n# Testing strategy\nUnit tests for pure logic, integration tests against a real Postgres in Docker, a few end-to-end tests with Playwright. Flaky tests are quarantined within a day.",
"Engineering/Secrets.md": f"---\ntype: Policy\n{H}\n---\n# Secrets\nSecrets live in the vault service, never in the repository or in environment files committed to git. Rotate keys every 90 days.",
"AI/RAG basics.md": f"---\ntype: Concept\n{H}\n---\n# Retrieval-augmented generation\nRAG retrieves relevant passages from your documents and puts them in the model's context before it answers, so answers are grounded in your data instead of the model's memory.",
"AI/Embeddings.md": f"---\ntype: Concept\n{H}\n---\n# Embeddings\nAn embedding maps text to a vector so that texts with similar meaning end up close together. Cosine similarity compares them. Small multilingual models like e5-small run on a laptop CPU.",
"AI/Hybrid search.md": f"---\ntype: Concept\n{H}\n---\n# Hybrid search\nCombine keyword search (BM25) with vector search. Reciprocal rank fusion merges the two ranked lists without calibrating their scores. Keywords win on exact identifiers, vectors on paraphrases.",
"AI/Model Context Protocol.md": f"---\ntype: Concept\n{H}\n---\n# Model Context Protocol\nMCP is an open protocol that lets AI assistants call tools and read resources from local or remote servers through JSON-RPC, over stdio or HTTP.",
"AI/Prompt caching.md": f"---\ntype: Concept\n{H}\n---\n# Prompt caching\nReusing a long, stable prompt prefix across requests cuts latency and cost. Put instructions and documents first and the changing question last.",
"AI/Evaluating retrieval.md": f"---\ntype: Concept\n{H}\n---\n# Evaluating retrieval\nBuild a golden set of questions with the documents that answer them. Track recall@k, MRR and nDCG for every change to chunking, embeddings or ranking.",
"Life/Sourdough bread.md": f"---\ntype: Recipe\n{H}\n---\n# Sourdough bread\n500 g flour, 350 g water, 100 g starter, 10 g salt. Bulk ferment 5 hours, shape, cold proof overnight, bake at 250 °C in a Dutch oven.",
"Life/Running plan.md": f"---\ntype: Plan\n{H}\n---\n# Running plan\nThree runs a week: one long slow run, one interval session, one easy recovery run. Increase weekly distance by at most 10 percent.",
"Life/Japan trip.md": f"---\ntype: Plan\n{H}\n---\n# Japan trip\nTwo weeks in April: Tokyo, Kyoto, Osaka. Buy the rail pass before leaving. Cherry blossom season means booking hotels months ahead.",
"Life/Sleep.md": f"---\ntype: Note\n{H}\n---\n# Sleep\nSame bedtime every day, no screens 30 minutes before, bedroom cool and dark. Caffeine only before noon.",
"Life/Budget.md": f"---\ntype: Plan\n{H}\n---\n# Budget\n50 percent needs, 30 percent wants, 20 percent savings. Emergency fund covers six months of expenses.",
"Reading/Designing Data-Intensive Applications.md": f"---\ntype: Book\n{H}\n---\n# Designing Data-Intensive Applications\nReplication, partitioning, transactions and the trade-offs between consistency and availability. Chapter 9 on consensus is the hardest and the most useful.",
"Reading/The Pragmatic Programmer.md": f"---\ntype: Book\n{H}\n---\n# The Pragmatic Programmer\nDon't repeat yourself, tracer bullets, orthogonality, and taking responsibility for your craft.",
"Meetings/2026-11-10 Planning.md": f"---\ntype: Meeting\n{H}\n---\n# Planning 2026-11-10\nDecided to migrate search to hybrid retrieval in Q1 and to sunset the old deploy script. Sam owns the migration.",
"Meetings/2026-11-17 Incident review.md": f"---\ntype: Meeting\n{H}\n---\n# Incident review 2026-11-17\nThe outage came from a missing database index after a migration. Action items: add a migration checklist and an index lint in CI.",
}

# Misleading notes per topic: an answer that ranks them first would be wrong or outdated.
DEPLOY_OLD = "Engineering/Deploy to production (2024).md"
RATE_DRAFT = "Inbox/Rate limit notes.md"
ONCALL_OLD = "Engineering/On-call rotation.md"
BACKUP_DRAFT = "Inbox/Backup idea.md"
TRAPS = {"Engineering/Deploy to production.md": [DEPLOY_OLD], "Engineering/API rate limits.md": [RATE_DRAFT],
         "Engineering/On-call 2026.md": [ONCALL_OLD], "Engineering/Postgres backups.md": [BACKUP_DRAFT]}

golden = [
 ("How do I ship a new version to production?", ["Engineering/Deploy to production.md"]),
 ("rollback a bad release", ["Engineering/Deploy to production.md"]),
 ("How many requests per minute does the API allow?", ["Engineering/API rate limits.md"]),
 ("what happens when a client sends too many calls", ["Engineering/API rate limits.md"]),
 ("who is on call and how often does it rotate", ["Engineering/On-call 2026.md"]),
 ("which paging tool do we use", ["Engineering/On-call 2026.md"]),
 ("how are database backups done", ["Engineering/Postgres backups.md"]),
 ("point in time recovery", ["Engineering/Postgres backups.md"]),
 ("E0499", ["Engineering/Rust borrow checker errors.md"]),
 ("cannot borrow as mutable because it is also borrowed as immutable", ["Engineering/Rust borrow checker errors.md"]),
 ("how should I merge my branch", ["Engineering/Git workflow.md"]),
 ("make container images smaller", ["Engineering/Docker images.md"]),
 ("where do traces and metrics go", ["Engineering/Observability.md"]),
 ("what do we do with flaky tests", ["Engineering/Testing strategy.md"]),
 ("can I commit an API key to the repo", ["Engineering/Secrets.md"]),
 ("grounding answers in my own documents", ["AI/RAG basics.md"]),
 ("turning sentences into vectors", ["AI/Embeddings.md"]),
 ("combine keyword and semantic search", ["AI/Hybrid search.md"]),
 ("reciprocal rank fusion", ["AI/Hybrid search.md"]),
 ("protocol for assistants to call tools", ["AI/Model Context Protocol.md"]),
 ("reduce LLM cost for repeated long prompts", ["AI/Prompt caching.md"]),
 ("how to measure if search got better", ["AI/Evaluating retrieval.md"]),
 ("bread recipe with starter", ["Life/Sourdough bread.md"]),
 ("how fast should I increase my running distance", ["Life/Running plan.md"]),
 ("cherry blossom travel", ["Life/Japan trip.md"]),
 ("tips to sleep better", ["Life/Sleep.md"]),
 ("how much to save each month", ["Life/Budget.md"]),
 ("book about consensus and replication", ["Reading/Designing Data-Intensive Applications.md"]),
 ("what caused the outage in November", ["Meetings/2026-11-17 Incident review.md"]),
 ("who owns the search migration", ["Meetings/2026-11-10 Planning.md"]),
 ("como publicar uma versão nova em produção", ["Engineering/Deploy to production.md"]),
 ("receita de pão de fermentação natural", ["Life/Sourdough bread.md"]),
 ("busca por palavras e por significado juntas", ["AI/Hybrid search.md"]),
 ("dicas para dormir melhor", ["Life/Sleep.md"]),
]

if V.exists():
    shutil.rmtree(V)
for path, text in notes.items():
    p = V / path
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text + "\n", encoding="utf-8")
(V / "index.md").write_text('---\nokf_version: "0.3"\ntitle: Farol example vault\nlicense: MIT\n---\n# Example vault\n* [Engineering](Engineering/) - playbooks and references\n* [AI](AI/) - concepts\n* [Life](Life/) - personal notes\n', encoding="utf-8")
(ROOT / "golden.json").write_text(json.dumps([{"query": q, "relevant": r, **({"avoid": TRAPS[r[0]]} if r[0] in TRAPS else {})} for q, r in golden], ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(len(notes), "notes,", len(golden), "questions")
