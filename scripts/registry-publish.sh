#!/usr/bin/env bash
# Lists server.json (this version) in the MCP Registry as com.redirectninja/mcp.
#
# Logs in right before publishing, since the registry's login expires quickly. The login proves
# the domain with the Ed25519 key whose public half is the `v=MCPv1` TXT record on
# redirectninja.com. The key stays outside the repo, in ~/.config; set MCP_REGISTRY_KEY to use
# another file. Publish to npm first: the registry checks the package exists there.
#
#   npm run registry:publish
#
# bash 3.2 (macOS) and ASCII only.
set -euo pipefail

KEY="${MCP_REGISTRY_KEY:-$HOME/.config/redirectninja-mcp-registry.pem}"
[[ -r "$KEY" ]] || { echo "No registry key at ${KEY}; set MCP_REGISTRY_KEY." >&2; exit 1; }

cd "$(dirname "$0")/.."
VERSION="$(node -p "require('./package.json').version")"
PUBLISHED="$(npm view @redirectninja/mcp version 2>/dev/null || true)"
[[ "$PUBLISHED" == "$VERSION" ]] || { echo "npm has ${PUBLISHED:-nothing}, not ${VERSION}: npm publish first." >&2; exit 1; }

# The private key as hex, the form mcp-publisher takes. Never printed. The lines between priv:
# and pub:, whatever the line width (OpenSSL 3 prints 15 bytes a line, OpenSSL 4 prints 16).
HEX="$(openssl pkey -in "$KEY" -noout -text | awk '/^priv:/ { on = 1; next } /^[a-z]+:/ { on = 0 } on' | tr -d ' :\n')"
[[ ${#HEX} -eq 64 ]] || { echo "Couldn't read an Ed25519 private key from ${KEY}." >&2; exit 1; }
mcp-publisher login dns --domain redirectninja.com --private-key "$HEX"
mcp-publisher publish
