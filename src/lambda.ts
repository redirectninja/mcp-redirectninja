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

/** AWS Lambda entry point behind API Gateway (HTTP API). Built once per warm container. */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
    handle ??= createHttpHandler(httpOptionsFromEnv());
    return toResult(await handle(toRequest(event)));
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
