import { describe, expect, it } from "vitest";
import type { RedirectSetup } from "../src/client.js";
import { connect, fakeFetch, sampleRedirect } from "./helpers.js";

const text = (r: Record<string, unknown>) => (r.content as { type: string; text: string }[])[0].text;

describe("tools", () => {
    it("lists all tools, with only the ones that change nothing marked read-only", async () => {
        const { fetch } = fakeFetch(() => ({ status: 200, body: {} }));
        const client = await connect({ token: "k", fetch });
        const { tools } = await client.listTools();
        const readOnly = Object.fromEntries(tools.map(t => [t.name, t.annotations?.readOnlyHint]));
        expect(readOnly).toEqual({
            get_organization: true, list_redirects: true, get_redirect: true, get_dns_setup: true, check_redirect: true,
            create_redirect: false, update_redirect: false, delete_redirect: false, simulate_visit: true,
        });
        expect(tools.find(t => t.name === "delete_redirect")?.annotations?.destructiveHint).toBe(true);
    });

    it("list_redirects passes the filter and returns the page as text and structured content", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { data: [sampleRedirect], has_more: true, next_cursor: "c2" } }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "list_redirects", arguments: { hostname: "old.com" } });
        expect(calls[0].url.searchParams.get("hostname")).toBe("old.com");
        expect(res.isError).toBeFalsy();
        expect(res.structuredContent).toMatchObject({ redirects: [{ id: "r1" }], has_more: true, next_cursor: "c2" });
        expect(JSON.parse(text(res))).toEqual(res.structuredContent);
    });

    it("get_dns_setup returns the redirect's setup as the API gives it", async () => {
        const setup: RedirectSetup = {
            redirect_id: "r1",
            live: false,
            hostnames: [{
                hostname: "old.com", zone: "old.com", dns_status: "not_verified",
                records: [{ type: "A", name: "@", value: "1.2.3.4" }],
                current_records: [{ type: "A", value: "9.9.9.9" }],
                problem: "A records do not point to Redirect Ninja",
                sources: ["old.com"],
            }],
        };
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: setup }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "get_dns_setup", arguments: { id: "r1" } });
        expect(calls[0].url.pathname).toBe("/v1/redirects/r1/setup");
        expect(res.structuredContent).toEqual(setup);
    });

    it("explains a missing key without calling the API", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: {} }));
        const client = await connect({ token: undefined, fetch });
        const res = await client.callTool({ name: "get_organization", arguments: {} });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain("missing_api_key");
        expect(text(res)).toContain("account.redirectninja.com/api-keys");
        expect(calls).toHaveLength(0);
    });

    it("returns API errors as tool errors with the message, field errors and next step", async () => {
        const { fetch } = fakeFetch(() => ({
            status: 404,
            body: { error: { code: "not_found", message: "No such redirect.", errors: [{ field: "id", message: "unknown" }] } },
        }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "get_redirect", arguments: { id: "nope" } });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain("Redirect Ninja error (not_found): No such redirect.");
        expect(text(res)).toContain("- id: unknown");
        expect(text(res)).toContain("list_redirects");
        expect(res.structuredContent).toEqual({ error: { status: 404, code: "not_found", message: "No such redirect." } });
    });

    it("tells the assistant not to retry when API access is turned off", async () => {
        const { fetch } = fakeFetch(() => ({ status: 403, body: { error: { code: "api_access_disabled", message: "API access is turned off." } } }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "get_organization", arguments: {} });
        expect(text(res)).toContain("support@redirectninja.com");
        expect(text(res)).toContain("Don't retry");
    });
});
