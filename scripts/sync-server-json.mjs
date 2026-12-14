// Run by `npm version`: copies the new package.json version into server.json, whose
// version (and its npm package's) the MCP Registry requires to match the published one.
import { readFileSync, writeFileSync } from "node:fs";

const { version, name, mcpName } = JSON.parse(readFileSync("package.json", "utf8"));
const server = JSON.parse(readFileSync("server.json", "utf8"));
if (server.name !== mcpName) throw new Error(`server.json name ${server.name} differs from mcpName ${mcpName}`);

server.version = version;
for (const pkg of server.packages) if (pkg.identifier === name) pkg.version = version;
writeFileSync("server.json", JSON.stringify(server, null, 2) + "\n");
