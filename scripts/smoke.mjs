// Starts the built server over stdio, like an AI app would, and calls get_organization.
// Usage: REDIRECTNINJA_API_KEY=rn_live_… node scripts/smoke.mjs [tool] [jsonArgs]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [tool = "get_organization", args = "{}"] = process.argv.slice(2);
const transport = new StdioClientTransport({
    command: process.execPath,
    args: [new URL("../dist/stdio.js", import.meta.url).pathname],
    env: { ...process.env },
    stderr: "inherit",
});
const client = new Client({ name: "smoke", version: "0" });
await client.connect(transport);
const info = client.getServerVersion();
const { tools } = await client.listTools();
console.log(`${info.name} ${info.version}: ${tools.map(t => t.name).join(", ")}`);
const res = await client.callTool({ name: tool, arguments: JSON.parse(args) });
console.log(res.isError ? "ERROR" : "OK", "\n" + res.content[0].text);
await client.close();
