# @redirectninja/mcp

MCP server for [Redirect Ninja](https://redirectninja.com): lets AI assistants (Claude, Cursor, …) see and manage your domain redirects through the public API (`api.redirectninja.com/v1`).

## Use it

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

### Hosted (no install, log in instead of an API key)

Coming at `https://mcp.redirectninja.com/mcp`: add it as a custom connector in claude.ai, ChatGPT or any app that supports remote MCP servers, then log in to Redirect Ninja and choose the organization and permission. Running and deploying it: [docs/hosting.md](docs/hosting.md).

## Tools

| Tool | API |
|---|---|
| `get_organization` | `GET /organization` |
| `list_redirects` | `GET /redirects` |
| `get_redirect` | `GET /redirects/{id}` |
| `get_dns_setup` | `GET /redirects/{id}/setup` |
| `create_redirect` | `POST /redirects` (with `dry_run`, `Idempotency-Key`) |
| `update_redirect` | `PATCH /redirects/{id}` |
| `delete_redirect` | `DELETE /redirects/{id}`, only with `confirm: true` |
| `check_redirect` | `POST /redirects/{id}/check` |

## Develop

```sh
npm install
npm test               # unit tests, fake API
npm run build
npm run inspect        # MCP Inspector in the browser
REDIRECTNINJA_API_KEY=rn_live_… node scripts/smoke.mjs list_redirects '{"limit":5}'
npm run types:fetch    # refresh openapi.json and src/generated/api.ts from production
```

The server is a thin client of the public API: checks, limits and the audit log live in the Redirect Ninja API. `src/server.ts` doesn't depend on the transport, so the hosted Streamable HTTP mode (with OAuth) can be added next to `src/stdio.ts`. Write only to stderr in stdio mode: stdout is the MCP channel.

## Release

```sh
npm version patch               # bumps package.json and server.json, signed commit + tag
git push && git push origin v$(node -p "require('./package.json').version")
npm publish                     # runs typecheck, tests and build first
mcp-publisher login dns --domain redirectninja.com --private-key "$(…)"   # see below
mcp-publisher publish           # lists server.json in the MCP Registry
```

The registry name `com.redirectninja/mcp` (`mcpName` in package.json, `name` in server.json) is proved by a TXT record on the apex of redirectninja.com: `v=MCPv1; k=ed25519; p=<public key>`. Keep the private key out of the repo.
