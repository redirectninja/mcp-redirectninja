import { createServer as createNodeServer, IncomingMessage } from "node:http";
import { createHttpHandler, httpOptionsFromEnv } from "./http.js";

/**
 * The hosted mode on a plain Node server, for trying it locally:
 *   MCP_RESOURCE_URL=http://localhost:8787/mcp OAUTH_ISSUER=http://localhost:3010 \
 *   OAUTH_PUBLIC_KEY="$(cat oauth-public.pem)" REDIRECTNINJA_API_URL=http://localhost:4000/v1 node dist/serve.js
 */
const handle = createHttpHandler(httpOptionsFromEnv());
const port = Number(process.env.PORT ?? 8787);

async function toRequest(req: IncomingMessage): Promise<Request> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const method = req.method ?? "GET";
    return new Request(`http://${req.headers.host ?? `localhost:${port}`}${req.url ?? "/"}`, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks),
    });
}

createNodeServer(async (req, res) => {
    try {
        const response = await handle(await toRequest(req));
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
    } catch (err) {
        console.error(err);
        res.writeHead(500).end();
    }
}).listen(port, () => console.error(`redirectninja-mcp (HTTP) on http://localhost:${port}`));
