import { describe, expect, it } from "vitest";
import { ApiError, RedirectNinjaClient } from "../src/client.js";
import { fakeFetch } from "./helpers.js";

const make = (f: typeof fetch, token: string | null = "rn_live_abc") =>
    new RedirectNinjaClient({ getToken: () => token ?? undefined, userAgent: "redirectninja-mcp/test", baseUrl: "https://api.test/v1/", fetch: f });

describe("RedirectNinjaClient", () => {
    it("sends the key as a bearer token, with its user agent, to the base URL", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { id: "o1" } }));
        await make(fetch).getOrganization();
        expect(calls[0].url.href).toBe("https://api.test/v1/organization");
        expect(calls[0].headers.Authorization).toBe("Bearer rn_live_abc");
        expect(calls[0].headers["User-Agent"]).toBe("redirectninja-mcp/test");
    });

    it("asks for the token on every call", async () => {
        let token = "rn_live_one";
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: {} }));
        const client = new RedirectNinjaClient({ getToken: () => token, userAgent: "x", fetch });
        await client.getOrganization();
        token = "rn_live_two";
        await client.getOrganization();
        expect(calls.map(c => c.headers.Authorization)).toEqual(["Bearer rn_live_one", "Bearer rn_live_two"]);
    });

    it("leaves out empty query parameters and encodes ids", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { data: [], has_more: false, next_cursor: null } }));
        const client = make(fetch);
        await client.listRedirects({ hostname: "old.com", cursor: undefined, limit: 10 });
        await client.getRedirect("a/b");
        expect(calls[0].url.search).toBe("?hostname=old.com&limit=10");
        expect(calls[1].url.pathname).toBe("/v1/redirects/a%2Fb");
    });

    it("doesn't call the API without a token", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: {} }));
        await expect(make(fetch, null).getOrganization()).rejects.toMatchObject({ code: "missing_api_key", status: 401 });
        expect(calls).toHaveLength(0);
    });

    it("turns error answers into ApiError with the code, details and retry time", async () => {
        const { fetch } = fakeFetch(() => ({
            status: 429,
            body: { error: { code: "rate_limited", message: "Slow down.", docs: "https://x/docs" } },
            headers: { RateLimit: '"requests";r=0;t=42' },
        }));
        const err = await make(fetch).getOrganization().catch(e => e);
        expect(err).toBeInstanceOf(ApiError);
        expect(err).toMatchObject({ status: 429, code: "rate_limited", message: "Slow down.", retryAfterSeconds: 42 });
        expect(err.details.docs).toBe("https://x/docs");
    });

    it("ignores the RateLimit header on errors that aren't rate limits", async () => {
        const { fetch } = fakeFetch(() => ({
            status: 401,
            body: { error: { code: "invalid_api_key", message: "Bad key." } },
            headers: { RateLimit: '"ip";r=299;t=60' },
        }));
        const err = await make(fetch).getOrganization().catch(e => e);
        expect(err.retryAfterSeconds).toBeUndefined();
    });

    it("copes with an error answer that isn't JSON", async () => {
        const f = (async () => new Response("<html>Bad gateway</html>", { status: 502 })) as typeof fetch;
        await expect(make(f).getOrganization()).rejects.toMatchObject({ status: 502, code: "http_502" });
    });

    it("reports a network failure as status 0", async () => {
        const f = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
        await expect(make(f).getOrganization()).rejects.toMatchObject({ status: 0, code: "network_error" });
    });
});
