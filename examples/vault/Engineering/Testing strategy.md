---
type: Process
generated: {by: "human:sam", at: 2026-11-02}
---
# Testing strategy
Unit tests for pure logic, integration tests against a real Postgres in Docker, a few end-to-end tests with Playwright. Flaky tests are quarantined within a day.

Related: [[Git workflow]]
