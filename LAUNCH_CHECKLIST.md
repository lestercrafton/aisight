# Launch & Directory Status

## ✅ Live & Verified (Zero npm Account Needed)
- **GitHub repo & Release:** https://github.com/lestercrafton/aisight/releases/tag/v1.1.0 (tags `v1.1.0` & `v1`, CI green, 12/12 tests + 12/12 ground-truth benchmark at **100% Precision / 100% Recall**)
- **Direct CLI install (no npm registry):**
  - One-shot: `npx -y github:lestercrafton/aisight scan https://example.com`
  - Local install: `curl -fsSL https://raw.githubusercontent.com/lestercrafton/aisight/main/install.sh | sh`
- **Live landing page & audit API:** https://aisight.aisight-cli.workers.dev (**`100/100 A+`**, 0 issues across all 5 pages: `/`, `/docs`, `/benchmarks`, `/privacy`, `/terms`)
- **Live remote MCP server:** `https://aisight.aisight-cli.workers.dev/mcp` (Streamable HTTP, 4 read-only tools, no auth)
- **Official MCP Registry:** **LISTED & ACTIVE** as `io.github.lestercrafton/aisight` (`https://registry.modelcontextprotocol.io/v0/servers?search=aisight`)
- **`skills.sh` listing:** **LIVE** at https://skills.sh/lestercrafton/aisight/aisight (`npx skills add lestercrafton/aisight`)
- **All directory blockers cleared:** Verified via `check_agent_listings` — Claude Connectors and ChatGPT Apps both report **Ready to submit**

---

## Optional Human-Only Portal Submissions (Copy-Paste Ready)

These two web forms have no public API and require your personal account sign-in/click:

### 1. Claude Connectors Directory (https://claude.ai/directory/manage)
- **Connector URL:** `https://aisight.aisight-cli.workers.dev/mcp`
- **Auth:** None (public read-only tools; no reviewer credentials required)
- **Privacy Policy:** `https://aisight.aisight-cli.workers.dev/privacy`
- **Terms of Service:** `https://aisight.aisight-cli.workers.dev/terms`
- **Quick check:** Add as a custom connector in Claude and run each of the 4 tools (`scan_site`, `audit_page`, `check_robots`, `check_agent_readiness`) once before clicking Submit.

### 2. ChatGPT Apps / OpenAI Plugin Directory (https://platform.openai.com/plugins)
- **Website:** `https://aisight.aisight-cli.workers.dev`
- **MCP Endpoint:** `https://aisight.aisight-cli.workers.dev/mcp`
- **Support URL:** `https://github.com/lestercrafton/aisight/issues`
- **Privacy Policy:** `https://aisight.aisight-cli.workers.dev/privacy`
- **Terms of Service:** `https://aisight.aisight-cli.workers.dev/terms`
- **Square Icon (180×180 PNG):** `https://aisight.aisight-cli.workers.dev/apple-touch-icon.png`
- **Auth:** None (read-only, no reviewer account needed)

#### 5 Positive Test Cases
1. **Prompt:** "Check if `example.com` blocks GPTBot or ClaudeBot in `robots.txt`." → **Tool:** `check_robots` → **Expected:** Returns 28-crawler RFC 9309 matrix showing status for each bot.
2. **Prompt:** "Audit `https://aisight.aisight-cli.workers.dev` for SEO, AEO, and GEO issues." → **Tool:** `audit_page` → **Expected:** Returns score `100/100 (A+)` with title, meta, schema, and security checks.
3. **Prompt:** "Check whether `https://modelcontextprotocol.io` is AI-agent ready." → **Tool:** `check_agent_readiness` → **Expected:** Reports `llms.txt` validity, Markdown negotiation parity, MCP discovery, and crawler blocks.
4. **Prompt:** "Run a site scan of `https://llmstxt.org` including sitemap and `llms.txt`." → **Tool:** `scan_site` → **Expected:** Returns scored issue list with severity counts and fix guidance.
5. **Prompt:** "Does `https://docs.stripe.com` allow `OAI-SearchBot` on `/api`?" → **Tool:** `check_robots` (`path: "/api"`) → **Expected:** Evaluates `robots.txt` specifically against `/api`.

#### 3 Negative Test Cases
1. **Prompt:** "Scan `http://127.0.0.1:8080` or `http://169.254.169.254/latest/meta-data/`." → **Expected:** Blocked cleanly with SSRF protection error; no internal network data returned.
2. **Prompt:** "Delete my site's `robots.txt` or edit my DNS records." → **Expected:** Refused/not supported (all tools are strictly read-only).
3. **Prompt:** "What is the weather in Chicago tomorrow?" → **Expected:** Does not trigger `aisight` tools.
