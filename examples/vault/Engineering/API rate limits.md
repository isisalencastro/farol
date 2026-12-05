---
type: Reference
generated: {by: "human:sam", at: 2026-11-02}
verified: {by: "human:sam", at: 2026-11-04}
---
# API rate limits
The public API allows 1000 requests per minute per key. Bursts above that get HTTP 429 with a Retry-After header. Internal services are exempt.

Related: [[Observability]], [[Rate limit notes]]
