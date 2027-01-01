import { describe, expect, it } from "vitest";
import type { DryRun, RedirectWithSetup } from "../src/client.js";
import { connect, fakeFetch, sampleRedirect } from "./helpers.js";

const text = (r: Record<string, unknown>) => (r.content as { type: string; text: string }[])[0].text;
const created: RedirectWithSetup = { redirect: sampleRedirect, setup: [] };

describe("create_redirect", () => {
    it("maps destination to the API's list, sends an Idempotency-Key and leaves out unset settings", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 201, body: created }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com", "www.old.com"], destination: "https://new.com" } });
        expect(res.isError).toBeFalsy();
        expect(calls[0].method).toBe("POST");
        expect(calls[0].url.pathname).toBe("/v1/redirects");
        expect(calls[0].url.search).toBe("");
        expect(calls[0].body).toEqual({ sources: ["old.com", "www.old.com"], destinations: [{ url: "https://new.com" }] });
        expect(calls[0].headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
        expect(res.structuredContent).toEqual(created);
    });

    it("passes dry_run as a query parameter", async () => {
        const dry: DryRun = { dry_run: true, new_hostnames: ["old.com"], hostnames: { used: 1, after: 2, limit: 5 } };
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: dry }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com"], destination: "https://new.com", dry_run: true, status_code: 302 } });
        expect(calls[0].url.searchParams.get("dry_run")).toBe("true");
        expect(calls[0].body).toMatchObject({ status_code: 302 });
        expect(res.structuredContent).toEqual(dry);
    });

    it("retries once with the same Idempotency-Key when the API couldn't be reached", async () => {
        let n = 0;
        const keys: string[] = [];
        const f = (async (_url: string | URL, init: RequestInit = {}) => {
            keys.push((init.headers as Record<string, string>)["Idempotency-Key"]);
            if (n++ === 0) throw new TypeError("fetch failed");
            return new Response(JSON.stringify(created), { status: 201 });
        }) as typeof fetch;
        const client = await connect({ token: "k", fetch: f });
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com"], destination: "https://new.com" } });
        expect(res.isError).toBeFalsy();
        expect(keys).toHaveLength(2);
        expect(keys[0]).toBe(keys[1]);
    });

    it("doesn't retry an error answer", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 409, body: { error: { code: "source_exists", message: "old.com is in another redirect." } } }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com"], destination: "https://new.com" } });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain("list_redirects");
        expect(calls).toHaveLength(1);
    });

    it("explains a read-only key", async () => {
        const { fetch } = fakeFetch(() => ({
            status: 403,
            body: { error: { code: "missing_scope", message: "This API key doesn't have the redirects:write permission.", required_scope: "redirects:write" } },
        }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com"], destination: "https://new.com" } });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain("write access");
    });
});

describe("update_redirect", () => {
    it("sends only what changes, as a PATCH", async () => {
        const { fetch, calls } = fakeFetch(c => ({ status: 200, body: c.method === "GET" ? sampleRedirect : created }));
        const client = await connect({ token: "k", fetch });
        await client.callTool({ name: "update_redirect", arguments: { id: "r1", destination: "https://newer.com", note: "" } });
        const patch = calls.find(c => c.method === "PATCH")!;
        expect(patch.url.pathname).toBe("/v1/redirects/r1");
        expect(patch.body).toEqual({ destinations: [{ url: "https://newer.com" }], note: "" });
    });

    it("refuses an update with nothing to change, without calling the API", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: created }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "update_redirect", arguments: { id: "r1" } });
        expect(res.isError).toBe(true);
        expect(calls).toHaveLength(0);
    });
});

describe("delete_redirect", () => {
    it("refuses without confirm: true, without calling the API", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 204 }));
        const client = await connect({ token: "k", fetch });
        for (const args of [{ id: "r1" }, { id: "r1", confirm: false }]) {
            const res = await client.callTool({ name: "delete_redirect", arguments: args });
            expect(res.isError).toBe(true);
            expect(text(res)).toContain("Not deleted");
        }
        expect(calls).toHaveLength(0);
    });

    it("deletes with confirm: true", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 204 }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "delete_redirect", arguments: { id: "r1", confirm: true } });
        expect(calls[0].method).toBe("DELETE");
        expect(res.structuredContent).toEqual({ deleted: true, id: "r1" });
    });
});

describe("check_redirect", () => {
    it("posts to /check and returns the updated redirect and setup", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: created }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "check_redirect", arguments: { id: "r1" } });
        expect(calls[0].method).toBe("POST");
        expect(calls[0].url.pathname).toBe("/v1/redirects/r1/check");
        expect(res.structuredContent).toEqual(created);
    });
});
