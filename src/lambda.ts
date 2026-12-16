import { createHttpHandler, httpOptionsFromEnv, type HttpHandler } from "./http.js";

/** The parts of an API Gateway HTTP API (payload format 2.0) event this handler reads. */
export interface HttpApiEvent {
    rawPath: string;
    rawQueryString?: string;
    headers?: Record<string, string | undefined>;
    cookies?: string[];
    body?: string;
    isBase64Encoded?: boolean;
    requestContext: { http: { method: string }; domainName: string };
}

export interface HttpApiResult {
    statusCode: number;
    headers: Record<string, string>;
    body: string;
    isBase64Encoded: false;
}

let handle: HttpHandler | undefined;
/** Why this request's token was refused; a Lambda container handles one request at a time. */
let refused: string | undefined;

/** AWS Lambda entry point behind API Gateway (HTTP API). Built once per warm container. */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
    refused = undefined;
    handle ??= createHttpHandler({ ...httpOptionsFromEnv(), onTokenRefused: reason => { refused = reason; } });
    const result = await toResult(await handle(toRequest(event)));
    console.log(JSON.stringify(requestLine(event, result.statusCode, refused)));
    return result;
}

/** One log line per request: enough to follow an app's login and calls, without tokens or bodies. */
export function requestLine(event: HttpApiEvent, status: number, refused?: string) {
    let rpc: string | undefined;
    if (event.requestContext.http.method === "POST" && event.body) {
        try {
            const text = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString() : event.body;
            const parsed = JSON.parse(text);
            rpc = (Array.isArray(parsed) ? parsed : [parsed]).map((m: { method?: string; params?: { name?: string } }) =>
                m.method === "tools/call" ? `tools/call:${m.params?.name}` : m.method).join(",");
        } catch { rpc = "unparsable"; }
    }
    const header = (name: string) => event.headers?.[name] ?? event.headers?.[name.toLowerCase()];
    return {
        method: event.requestContext.http.method,
        path: event.rawPath,
        status,
        rpc,
        auth: header("authorization") ? "bearer" : "none",
        refused,
        agent: header("user-agent"),
    };
}

export function toRequest(event: HttpApiEvent): Request {
    const method = event.requestContext.http.method;
    const query = event.rawQueryString ? `?${event.rawQueryString}` : "";
    const url = `https://${event.requestContext.domainName}${event.rawPath}${query}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(event.headers ?? {})) if (v !== undefined) headers.set(k, v);
    if (event.cookies?.length) headers.set("cookie", event.cookies.join("; "));
    const body = event.body === undefined || method === "GET" || method === "HEAD"
        ? undefined
        : event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body;
    return new Request(url, { method, headers, body });
}

export async function toResult(response: Response): Promise<HttpApiResult> {
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => { headers[key] = value; });
    return { statusCode: response.status, headers, body: await response.text(), isBase64Encoded: false };
}
