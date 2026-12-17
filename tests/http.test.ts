import { generateKeyPairSync } from "node:crypto";
import { SignJWT, importPKCS8 } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createHttpHandler, type HttpHandler } from "../src/http.js";
import { toRequest, toResult } from "../src/lambda.js";
import { fakeFetch, sampleRedirect } from "./helpers.js";

const RESOURCE = "https://mcp.example.com/mcp";
const ISSUER = "https://auth.example.com";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const publicKeyPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();

async function token(audience: string | string[] = [RESOURCE, "https://api.example.com/v1"], expiresIn = "1h", privateKey = keys.privateKey) {
    const key = await importPKCS8(privateKey.export({ type: "pkcs8", format: "pem" }).toString(), "ES256");
    return new SignJWT({ scope: "redirects:read", org: "o1", gid: "g1", client_id: "c1" })
        .setProtectedHeader({ alg: "ES256" }).setIssuer(ISSUER).setAudience(audience).setSubject("u1")
        .setIssuedAt().setExpirationTime(expiresIn).sign(key);
}

const rpc = (body: unknown, headers: Record<string, string> = {}) => new Request(RESOURCE, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18", ...headers },
    body: JSON.stringify(body),
});

let handle: HttpHandler;
let api: ReturnType<typeof fakeFetch>;

beforeAll(() => {
    api = fakeFetch(() => ({ status: 200, body: { data: [sampleRedirect], has_more: false, next_cursor: null } }));
    handle = createHttpHandler({ resourceUrl: RESOURCE, issuer: ISSUER, publicKeyPem, apiBaseUrl: "https://api.example.com/v1", fetch: api.fetch });
});

describe("hosted mode (Streamable HTTP + OAuth)", () => {
    it("publishes where to log in (RFC 9728), at both well-known paths", async () => {
        for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
            const res = await handle(new Request(`https://mcp.example.com${path}`));
            expect(res.status).toBe(200);
            expect(await res.json()).toMatchObject({ resource: RESOURCE, authorization_servers: [ISSUER], scopes_supported: ["redirects:read", "redirects:write"] });
            expect(res.headers.get("access-control-allow-origin")).toBe("*");
        }
    });

    it("answers 401 with the metadata URL when there's no token, so the app starts the login", async () => {
        const res = await handle(rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }));
        expect(res.status).toBe(401);
        expect(res.headers.get("www-authenticate")).toContain('resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"');
        expect(res.headers.get("access-control-expose-headers")).toContain("WWW-Authenticate");
    });

    it("lists the tools without a token, so directories can show what the server does", async () => {
        const res = await handle(rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
        expect(res.status).toBe(200);
        const tools = (await res.json()).result.tools.map((t: { name: string }) => t.name);
        expect(tools).toContain("create_redirect");
    });

    it.each([
        ["initialize", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} }],
        ["a tool call", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_redirects", arguments: {} } }],
        ["a batch that hides a tool call behind tools/list", [
            { jsonrpc: "2.0", id: 1, method: "tools/list" },
            { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_redirects", arguments: {} } },
        ]],
        ["a body that isn't JSON", "tools/list"],
    ])("still answers 401 without a token for %s", async (_name, body) => {
        const calls = api.calls.length;
        const res = await handle(rpc(body));
        expect(res.status).toBe(401);
        expect(res.headers.get("www-authenticate")).toContain("resource_metadata=");
        expect(api.calls.length).toBe(calls);
    });

    it.each([
        ["expired", () => token(undefined, "-1m")],
        ["meant for another server", () => token("https://other.example.com/mcp")],
        ["signed with another key", () => token(undefined, "1h", generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey)],
    ])("refuses a token that is %s with invalid_token", async (_name, make) => {
        const res = await handle(rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { Authorization: `Bearer ${await make()}` }));
        expect(res.status).toBe(401);
        expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
    });

    it("initializes and lists the tools with a valid token", async () => {
        const auth = { Authorization: `Bearer ${await token()}` };
        const init = await handle(rpc({
            jsonrpc: "2.0", id: 1, method: "initialize",
            params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
        }, auth));
        expect(init.status).toBe(200);
        expect((await init.json()).result.serverInfo.name).toBe("redirectninja");

        const list = await handle(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, auth));
        const tools = (await list.json()).result.tools.map((t: { name: string }) => t.name);
        expect(tools).toContain("create_redirect");
    });

    it("calls the API with the user's own token", async () => {
        const jwt = await token();
        const res = await handle(rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_redirects", arguments: {} } }, { Authorization: `Bearer ${jwt}` }));
        expect(res.status).toBe(200);
        expect((await res.json()).result.isError).toBeFalsy();
        expect(api.calls.at(-1)?.headers.Authorization).toBe(`Bearer ${jwt}`);
    });

    it("refuses GET on the endpoint: there are no sessions to stream", async () => {
        const res = await handle(new Request(RESOURCE, { headers: { Authorization: `Bearer ${await token()}` } }));
        expect(res.status).toBe(405);
    });
});

describe("Lambda adapter", () => {
    it("turns an API Gateway event into a request and the response back", async () => {
        const request = toRequest({
            rawPath: "/mcp", rawQueryString: "a=1",
            headers: { "content-type": "application/json", authorization: "Bearer x" },
            body: Buffer.from('{"x":1}').toString("base64"), isBase64Encoded: true,
            requestContext: { http: { method: "POST" }, domainName: "mcp.example.com" },
        });
        expect(request.url).toBe("https://mcp.example.com/mcp?a=1");
        expect(request.headers.get("authorization")).toBe("Bearer x");
        expect(await request.text()).toBe('{"x":1}');

        const result = await toResult(new Response("hi", { status: 201, headers: { "X-A": "b" } }));
        expect(result).toEqual({ statusCode: 201, headers: { "content-type": "text/plain;charset=UTF-8", "x-a": "b" }, body: "hi", isBase64Encoded: false });
    });
});
