# @redirectninja/mcp

[![mcptry](https://mcptry.com/badge/com.redirectninja/mcp)](https://mcptry.com/servers/com.redirectninja/mcp) [![Serverdex report card](https://serverdex.io/server/com-redirectninja-mcp/report-badge.svg)](https://serverdex.io/server/com-redirectninja-mcp?utm_source=report-badge)

MCP server for [Redirect Ninja](https://redirectninja.com): lets AI assistants (Claude, ChatGPT, Cursor, …) see and manage your domain redirects through the public API (`api.redirectninja.com/v1`).

## Use it

### Hosted: no install, log in instead of an API key

The easiest way in: nothing to install and no API key to copy. Add `https://mcp.redirectninja.com/mcp` as a custom connector in your AI app, then log in to your Redirect Ninja account and choose the organization and the permission (read, or read and write). The hosted server is run by Redirect Ninja itself, so the npm package's age and number of maintainers don't apply to it.

- **claude.ai** (and the Claude desktop and phone apps): Settings → Connectors → Add custom connector → paste the URL → Connect.
- **Claude Code:** `claude mcp add --transport http redirectninja https://mcp.redirectninja.com/mcp`, then `/mcp` to log in.
- **Other apps** that support remote MCP servers with OAuth: add the URL the same way.

You can see and disconnect connected apps in the dashboard under API keys. Running and deploying the hosted server: [docs/hosting.md](docs/hosting.md).

Found a security problem? See [SECURITY.md](SECURITY.md).

### Local, with an API key

Create an API key at https://account.redirectninja.com/api-keys, then add the server to your AI app.

Claude Code:

```sh
claude mcp add redirectninja --env REDIRECTNINJA_API_KEY=rn_live_… -- npx -y @redirectninja/mcp
```

Claude Desktop, Cursor and others (`mcpServers` in the app's config file):

```json
{
  "mcpServers": {
    "redirectninja": {
      "command": "npx",
      "args": ["-y", "@redirectninja/mcp"],
      "env": { "REDIRECTNINJA_API_KEY": "rn_live_…" }
    }
  }
}
```

| Variable | |
|---|---|
| `REDIRECTNINJA_API_KEY` | Required. A read-only key is enough to look around. |
| `REDIRECTNINJA_API_URL` | Optional. Defaults to `https://api.redirectninja.com/v1`. |

## Tools

| Tool | API |
|---|---|
| `get_organization` | `GET /organization` |
| `list_redirects` | `GET /redirects` |
| `get_redirect` | `GET /redirects/{id}` |
| `get_dns_setup` | `GET /redirects/{id}/setup` |
| `create_redirect` | `POST /redirects` (with `dry_run`, `Idempotency-Key`); one `destination`, or `destinations` with rules |
| `update_redirect` | `PATCH /redirects/{id}`; refuses to remove rules without `confirm_remove_rules: true` |
| `simulate_visit` | `POST /redirects/{id}/simulate`, or `POST /redirects/simulate` before the redirect exists |
| `delete_redirect` | `DELETE /redirects/{id}`, only with `confirm: true` |
| `check_redirect` | `POST /redirects/{id}/check` |

Destination rules send visitors to different places by country, language, device, operating system, browser, date, weekday, time, a traffic split, query, path, referrer or bots. Assistants send them as structured conditions and try them with `simulate_visit` before saving. They are included from the Ninja Adept plan (`get_organization` shows `features.destination_rules`).

## Develop

```sh
npm install
npm test               # unit tests, fake API
npm run build
npm run inspect        # MCP Inspector in the browser
REDIRECTNINJA_API_KEY=rn_live_… node scripts/smoke.mjs list_redirects '{"limit":5}'
npm run types:fetch    # refresh openapi.json and src/generated/api.ts from production
```

The server is a thin client of the public API: checks, limits and the audit log live in the Redirect Ninja API. `src/server.ts` doesn't depend on the transport: `src/stdio.ts` runs it locally, and `src/http.ts` (on Lambda through `src/lambda.ts`) runs the hosted Streamable HTTP mode with OAuth. Write only to stderr in stdio mode: stdout is the MCP channel.

## Release

```sh
npm version patch               # bumps package.json and server.json, signed commit + tag
git push && git push origin v$(node -p "require('./package.json').version")
npm publish                     # runs typecheck, tests and build first
npm run registry:publish        # logs in to the MCP Registry and lists server.json
npm run deploy:lambda           # the hosted server (docs/hosting.md)
```

The registry name `com.redirectninja/mcp` (`mcpName` in package.json, `name` in server.json) is proved by a TXT record on the apex of redirectninja.com: `v=MCPv1; k=ed25519; p=<public key>`. Keep the private key out of the repo: `registry:publish` reads it from `~/.config/redirectninja-mcp-registry.pem` (or `MCP_REGISTRY_KEY`).
