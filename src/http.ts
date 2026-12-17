import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { importSPKI, jwtVerify, type CryptoKey, type KeyObject } from "jose";
import { createServer } from "./server.js";

/**
 * The hosted MCP server (Streamable HTTP), for AI apps that can't run a local program:
 * claude.ai, ChatGPT and the phone apps. Users log in with OAuth at the identity service
 * instead of pasting an API key; the access token is checked here, then sent on to the API,
 * which checks it again and holds it to the permissions the user granted.
 *
 * Stateless: every request builds its own server, so it runs on Lambda as well as anywhere
 * that speaks web-standard Request and Response.
 */
export interface HttpOptions {
    /** This server's MCP endpoint, e.g. https://mcp.redirectninja.com/mcp: the token's required audience. */
    resourceUrl: string;
    /** The OAuth server, e.g. https://auth.redirectninja.com. */
    issuer: string;
    /** The issuer's ES256 public key, PEM. */
    publicKeyPem: string;
    apiBaseUrl?: string;
    fetch?: typeof fetch;
    scopes?: string[];
    /** Told why a token was refused, for the logs; never given the token itself. */
    onTokenRefused?: (reason: string) => void;
}

export type HttpHandler = (request: Request) => Promise<Response>;

const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
    "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version",
    "Access-Control-Max-Age": "86400",
};

function withCors(response: Response): Response {
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

/**
 * A request without a token may only list the tools: names, descriptions and input fields, all public
 * on /developers anyway. Directory checkers use this to show what the server does. Everything else,
 * initialize included, still gets the 401, so AI apps (which always start with initialize) log in as before.
 * Only a single tools/list message counts, not a batch; the body is read from a copy, capped in size.
 */
async function isToolList(request: Request): Promise<boolean> {
    if (request.method !== "POST") return false;
    const text = await request.clone().text();
    if (text.length > 4096) return false;
    try {
        const message = JSON.parse(text) as unknown;
        return typeof message === "object" && message !== null && !Array.isArray(message)
            && (message as { method?: unknown }).method === "tools/list";
    } catch {
        return false;
    }
}

export function createHttpHandler(options: HttpOptions): HttpHandler {
    const resource = new URL(options.resourceUrl);
    const issuer = options.issuer.replace(/\/$/, "");
    const metadataPath = `/.well-known/oauth-protected-resource${resource.pathname === "/" ? "" : resource.pathname}`;
    const metadataUrl = `${resource.origin}${metadataPath}`;
    const scopes = options.scopes ?? ["redirects:read", "redirects:write"];
    let key: Promise<CryptoKey | KeyObject> | undefined;

    const metadata = {
        resource: options.resourceUrl,
        authorization_servers: [issuer],
        scopes_supported: scopes,
        bearer_methods_supported: ["header"],
        resource_name: "Redirect Ninja",
        resource_documentation: "https://redirectninja.com/developers#mcp-server",
    };

    /** RFC 9728 §5.1: tells the client where to log in. */
    const unauthorized = (error?: "invalid_token", description?: string) => {
        const params = [`resource_metadata="${metadataUrl}"`, `scope="${scopes.join(" ")}"`];
        if (error) params.push(`error="${error}"`, `error_description="${description}"`);
        return json(
            { error: error ?? "unauthorized", error_description: description ?? "Log in to Redirect Ninja to use this server." },
            401,
            { "WWW-Authenticate": `Bearer ${params.join(", ")}` },
        );
    };

    async function verify(token: string): Promise<boolean> {
        key ??= importSPKI(options.publicKeyPem.replace(/\\n/g, "\n").trim(), "ES256");
        try {
            await jwtVerify(token, await key, { issuer, audience: options.resourceUrl, algorithms: ["ES256"] });
            return true;
        } catch (err) {
            const e = err as { code?: string; message?: string };
            options.onTokenRefused?.(`${e.code ?? "error"}: ${e.message ?? String(err)}`);
            return false;
        }
    }

    return async (request: Request): Promise<Response> => {
        const url = new URL(request.url);
        if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }));

        if (request.method === "GET" && (url.pathname === metadataPath || url.pathname === "/.well-known/oauth-protected-resource")) {
            return withCors(json(metadata, 200, { "Cache-Control": "public, max-age=3600" }));
        }
        if (url.pathname !== resource.pathname) {
            if (url.pathname === "/" && request.method === "GET") {
                return new Response(null, { status: 302, headers: { Location: metadata.resource_documentation } });
            }
            return withCors(json({ error: "not_found" }, 404));
        }

        const header = request.headers.get("authorization") ?? "";
        const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
        if (!token) {
            // Stateless, so the SDK doesn't require initialize first: tools/list works on its own.
            return (await isToolList(request)) ? serve(request, undefined) : withCors(unauthorized());
        }
        if (!(await verify(token))) {
            return withCors(unauthorized("invalid_token", "The access token is invalid or expired."));
        }

        // Stateless: no sessions to resume and no server-sent stream to keep open, so GET and DELETE don't apply.
        if (request.method !== "POST") {
            return withCors(json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, 405, { Allow: "POST" }));
        }

        return serve(request, token);
    };

    async function serve(request: Request, token: string | undefined): Promise<Response> {
        const server = createServer({ getToken: () => token, baseUrl: options.apiBaseUrl, fetch: options.fetch });
        const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        await server.connect(transport);
        try {
            return withCors(await transport.handleRequest(request));
        } finally {
            await server.close();
        }
    }
}

/** Reads the settings from the environment, failing loudly when one is missing. */
export function httpOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): HttpOptions {
    const need = (name: string) => {
        const value = env[name]?.trim();
        if (!value) throw new Error(`Set ${name}.`);
        return value;
    };
    return {
        resourceUrl: need("MCP_RESOURCE_URL"),
        issuer: need("OAUTH_ISSUER"),
        publicKeyPem: need("OAUTH_PUBLIC_KEY"),
        apiBaseUrl: env.REDIRECTNINJA_API_URL?.trim() || undefined,
    };
}
