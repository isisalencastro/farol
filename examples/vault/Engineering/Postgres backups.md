---
type: Playbook
generated: {by: "human:sam", at: 2026-11-02}
---
# Postgres backups
Nightly `pg_dump` at 02:00 UTC to object storage, kept for 30 days. Point-in-time recovery uses WAL archiving. Test a restore every month.

Related: [[Backup idea]], [[Observability]]
