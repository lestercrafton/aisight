# Morning Launch Checklist (~2 Minutes)

Everything that could be built, benchmarked, deployed, and pushed overnight is already live:

- **GitHub repo:** https://github.com/lestercrafton/aisight
- **Live landing page & audit API:** https://aisight.aisight-cli.workers.dev
- **Live remote MCP server:** https://aisight.aisight-cli.workers.dev/mcp
- **Verified npm tarball:** tested via `npm pack` + temp install (`aisight` is unclaimed on npm)

Here are the 4 quick sign-off steps that require your personal login / click:

## 1. Publish `aisight` to npm (~30s)
```bash
cd /Users/lestercrafton/.gemini/antigravity/scratch/aisight
npm login
npm publish --access public
```
Once published, anyone can run `npx aisight scan https://example.com` or `npx aisight mcp`.

## 2. Publish to the Official MCP Registry (~30s)
Using `server.json` in the repo root (includes both the npm stdio package and remote Streamable HTTP endpoint `https://aisight.aisight-cli.workers.dev/mcp`):
```bash
mcp-publisher login github
mcp-publisher publish
```
Docs: https://modelcontextprotocol.io/registry/about

## 3. List on `skills.sh` (~15s)
`SKILL.md` is already in the repo root. Verify installability:
```bash
npx skills add lestercrafton/aisight
```

## 4. Submit Remote MCP to Claude Connectors / ChatGPT Apps (Optional, ~1 min)
- Remote MCP endpoint: `https://aisight.aisight-cli.workers.dev/mcp`
- Server card: `https://aisight.aisight-cli.workers.dev/.well-known/mcp.json`
- Agent card: `https://aisight.aisight-cli.workers.dev/.well-known/agent-card.json`
- All tools declare `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true` and require **no auth**.
- Before wide traffic, consider switching the Cloudflare Worker from `workers.dev` to a custom domain (e.g., `aisight.dev` or `aisight.yourdomain.com`) if desired.
