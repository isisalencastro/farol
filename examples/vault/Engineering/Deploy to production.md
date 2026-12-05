---
type: Playbook
generated: {by: "human:sam", at: 2026-11-02}
verified: {by: "human:sam", at: 2026-11-03}
---
# Deploy to production
Run `make release VERSION=x.y.z` from a clean main branch. The pipeline builds the container, runs smoke tests and promotes it with a blue-green switch. Rollback: `make rollback`.

Never deploy on Fridays after 3 pm.

Related: [[Docker images]], [[Testing strategy]], [[Secrets]], [[On-call rotation]]
