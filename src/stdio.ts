#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, VERSION } from "./server.js";

// stdout is the MCP channel: anything else written there breaks the connection. Log to stderr.
const apiKey = process.env.REDIRECTNINJA_API_KEY?.trim();
if (!apiKey) {
    // Start anyway, so the app shows the tools; each call then explains how to add the key.
    console.error("redirectninja-mcp: REDIRECTNINJA_API_KEY is not set. Create a key at https://account.redirectninja.com/api-keys");
}

const server = createServer({
    getToken: () => apiKey,
    baseUrl: process.env.REDIRECTNINJA_API_URL || undefined,
});

await server.connect(new StdioServerTransport());
console.error(`redirectninja-mcp ${VERSION} running (stdio)`);
