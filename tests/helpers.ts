import type { Redirect } from "../src/client.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";

export interface Call { method: string; url: URL; headers: Record<string, string>; body?: unknown }

/** A fetch that records each call and answers from the given handler. */
export function fakeFetch(answer: (call: Call) => { status: number; body?: unknown; headers?: Record<string, string> }) {
    const calls: Call[] = [];
    const fn = (async (input: string | URL, init: RequestInit = {}) => {
        const call: Call = {
            method: init.method ?? "GET",
            url: new URL(String(input)),
            headers: init.headers as Record<string, string>,
            body: init.body ? JSON.parse(String(init.body)) : undefined,
        };
        calls.push(call);
        const { status, body, headers } = answer(call);
        return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
    }) as typeof fetch;
    return { fetch: fn, calls };
}

export async function connect(opts: { token?: string; fetch: typeof fetch }) {
    const server = createServer({ getToken: () => opts.token, fetch: opts.fetch, baseUrl: "https://api.test/v1" });
    const client = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
}

export const sampleRedirect: Redirect = {
    id: "r1",
    sources: [{ id: "s1", url: "old.com", hostname: "old.com", dns_status: "verified", certificate_status: "valid", live: true }],
    destinations: [{ url: "https://new.com", rule: null, conditions: null }],
    status_code: 301,
    path_forwarding: true,
    query_forwarding: true,
    tracking: true,
    note: "",
    live: true,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
};
