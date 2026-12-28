# aisight v1.1.0 Benchmark Scorecard

Generated: `2026-12-28T09:05:46.644Z` | Zero npm dependencies | Pure Node.js ESM + Headless Chrome

## 1. Deterministic Ground-Truth Suite (12 Archetypes)

- **Precision:** 100.0% (19 TP / 0 FP)
- **Recall:** 100.0% (19 TP / 0 FN)
- **F1 Score:** 100.0%
- **Calibration Accuracy:** 12/12 (100.0%)
- **Total Runtime:** 1374ms (includes live headless Chrome CSR-SPA rendering)

| Archetype | Score | Mode | TP/FN/FP | Calibrated | Time |
| --- | ---: | --- | :---: | :---: | ---: |
| `01-gold-standard-ssr-agent-ready` | 100 (A+) | `unknown` | 0/0/0 | PASS | 60ms |
| `02-csr-only-react-spa` | 84 (B+) | `csr_only` | 2/0/0 | PASS | 1215ms |
| `03-nextjs-hydration-script-trap` | 95 (A+) | `unknown` | 0/0/0 | PASS | 13ms |
| `04-accidental-noindex-and-noai` | 86 (A-) | `unknown` | 2/0/0 | PASS | 11ms |
| `05-broken-canonical-farm` | 91 (A) | `unknown` | 2/0/0 | PASS | 11ms |
| `06-soft-404-spa-fallback` | 91 (A) | `unknown` | 3/0/0 | PASS | 9ms |
| `07-waf-challenged-site` | 35 (F) | `blocked` | 1/0/0 | PASS | 9ms |
| `08-rfc9309-robots-gauntlet` | 84 (B+) | `unknown` | 3/0/0 | PASS | 12ms |
| `09-multilingual-cjk-euro-site` | 92 (A) | `unknown` | 1/0/0 | PASS | 13ms |
| `10-broken-llms-and-thin-markdown` | 93 (A) | `unknown` | 2/0/0 | PASS | 9ms |
| `11-invalid-and-incomplete-schema` | 91 (A) | `unknown` | 2/0/0 | PASS | 10ms |
| `12-ssrf-redirect-trap` | — | `security` | 1/0/0 | PASS | 2ms |

## 2. Real-World Live Corpus

- **Sites Tested:** 10
- **Crashes:** 0
- **Duration p50:** 6.3s | **p95:** 21.1s

| Site | Score | Band | Mode | Platform | llms.txt | MD | MCP | Issues | Time |
| --- | ---: | --- | --- | --- | :---: | :---: | :---: | ---: | ---: |
| `aplaceforagents.com` | **99** (A+) | `excellent` | `ssr` | Cloudflare | OK | yes | yes | 2 | 21.1s |
| `ovanova.co` | **35** (F) | `blocked` | `blocked` | Cloudflare | OK | no | no | 5 | 2.7s |
| `whywontai.com` | **91** (A) | `excellent` | `ssr` | Cloudflare | OK | yes | yes | 8 | 5.6s |
| `developers.cloudflare.com` | **94** (A) | `excellent` | `ssr` | Cloudflare, Astro | OK | yes | yes | 11 | 17.4s |
| `docs.stripe.com` | **92** (A) | `excellent` | `ssr` | nginx | OK | yes | yes | 14 | 11.1s |
| `vercel.com` | **92** (A) | `excellent` | `ssr` | Vercel, Next.js | OK | yes | no | 11 | 6.3s |
| `modelcontextprotocol.io` | **95** (A+) | `excellent` | `ssr` | Cloudflare, Vercel | OK | yes | yes | 10 | 6.9s |
| `llmstxt.org` | **90** (A) | `excellent` | `ssr` | Cloudflare | OK | no | no | 18 | 3.2s |
| `nodejs.org` | **89** (A-) | `good` | `ssr` | Cloudflare, Vercel | OK | no | no | 17 | 6.7s |
| `example.com` | **75** (B) | `needs_work` | `csr_only` | Cloudflare | missing | no | no | 26 | 1.9s |
