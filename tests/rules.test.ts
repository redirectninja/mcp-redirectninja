import { describe, expect, it } from "vitest";
import type { Redirect, RedirectWithSetup, Simulation } from "../src/client.js";
import { connect, fakeFetch, sampleRedirect } from "./helpers.js";

const text = (r: Record<string, unknown>) => (r.content as { type: string; text: string }[])[0].text;
const created: RedirectWithSetup = { redirect: sampleRedirect, setup: [] };

const danishPhones = {
    timezone: "Europe/Copenhagen",
    match: "all",
    items: [{ field: "country", op: "in", value: ["DK"] }, { field: "device", op: "in", value: ["mobile", "tablet"] }],
};

const withRules: Redirect = {
    ...sampleRedirect,
    destinations: [
        { url: "https://new.com/dk", rule: "country in ['DK']", conditions: { version: 1, ...danishPhones } as Redirect["destinations"][number]["conditions"] },
        { url: "https://new.com/b", rule: "split < 40", conditions: null },
        { url: "https://new.com", rule: null, conditions: null },
    ],
};

const simulation: Simulation = {
    visit: {}, destination: { index: 0, url: "https://new.com/dk" }, outcomes: [{ index: 0, url: "https://new.com/dk", percent: 100 }],
    rule_errors: [], message: "This visitor goes to destinations[0] (https://new.com/dk).",
};

describe("create_redirect with destination rules", () => {
    it("sends the destinations with conditions, filling in version 1 and dropping a rule sent beside them", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 201, body: created }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: {
            sources: ["old.com"],
            destinations: [
                { url: "https://new.com/dk", conditions: danishPhones, rule: "ignored" },
                { url: "https://new.com/b", rule: " split < 40 " },
                { url: "https://new.com" },
            ],
        } });
        expect(res.isError).toBeFalsy();
        expect(calls[0].body).toEqual({
            sources: ["old.com"],
            destinations: [
                { url: "https://new.com/dk", conditions: { version: 1, ...danishPhones } },
                { url: "https://new.com/b", rule: "split < 40" },
                { url: "https://new.com" },
            ],
        });
    });

    it("accepts groups, one level deep", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 201, body: created }));
        const client = await connect({ token: "k", fetch });
        const conditions = {
            timezone: "Europe/Copenhagen", match: "all",
            items: [
                { field: "country", op: "in", value: ["DK"] },
                { match: "any", items: [{ field: "date", op: "yearly", value: { from: "10-01", to: "10-10" } }, { field: "date", op: "yearly", value: { from: "12-01", to: "12-10" } }] },
            ],
        };
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com"], destinations: [{ url: "https://new.com/sale", conditions }, { url: "https://new.com" }] } });
        expect(res.isError).toBeFalsy();
        expect((calls[0].body as any).destinations[0].conditions.items[1].match).toBe("any");
    });

    it("refuses an unknown field before calling the API", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 201, body: created }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: {
            sources: ["old.com"], destinations: [{ url: "https://new.com/x", conditions: { ...danishPhones, items: [{ field: "city", op: "in", value: ["Aarhus"] }] } }, { url: "https://new.com" }],
        } });
        expect(res.isError).toBe(true);
        expect(calls).toHaveLength(0);
    });

    it.each([
        [{}],
        [{ destination: "https://new.com", destinations: [{ url: "https://new.com" }] }],
    ])("asks for either destination or destinations: %j", async (args) => {
        const { fetch, calls } = fakeFetch(() => ({ status: 201, body: created }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com"], ...args } });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain("not both and not neither");
        expect(calls).toHaveLength(0);
    });
});

describe("update_redirect and saved rules", () => {
    const answer = (redirect: Redirect) => fakeFetch(c => ({ status: 200, body: c.method === "GET" ? redirect : created }));

    it("refuses a plain destination that would erase the rules, and lists them", async () => {
        const { fetch, calls } = answer(withRules);
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "update_redirect", arguments: { id: "r1", destination: "https://newer.com" } });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain("leave 0 of the redirect's 2 rules");
        expect(text(res)).toContain("destinations[1] → https://new.com/b: split < 40");
        expect(calls.map(c => c.method)).toEqual(["GET"]);
    });

    it("refuses a list with fewer rules", async () => {
        const { fetch, calls } = answer(withRules);
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "update_redirect", arguments: { id: "r1", destinations: [{ url: "https://new.com/b", rule: "split < 40" }, { url: "https://new.com" }] } });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain("leave 1 of the redirect's 2 rules");
        expect(calls.some(c => c.method === "PATCH")).toBe(false);
    });

    it("saves once the user has agreed", async () => {
        const { fetch, calls } = answer(withRules);
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "update_redirect", arguments: { id: "r1", destination: "https://newer.com", confirm_remove_rules: true } });
        expect(res.isError).toBeFalsy();
        expect(calls.map(c => c.method)).toEqual(["PATCH"]);
    });

    it("saves a change that keeps as many rules", async () => {
        const { fetch, calls } = answer(withRules);
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "update_redirect", arguments: { id: "r1", destinations: [
            { url: "https://new.com/dk", conditions: danishPhones }, { url: "https://new.com/b", rule: "split < 50" }, { url: "https://new.com" },
        ] } });
        expect(res.isError).toBeFalsy();
        expect(calls.map(c => c.method)).toEqual(["GET", "PATCH"]);
    });

    it("doesn't look at the rules when the destinations don't change", async () => {
        const { fetch, calls } = answer(withRules);
        const client = await connect({ token: "k", fetch });
        await client.callTool({ name: "update_redirect", arguments: { id: "r1", note: "x" } });
        expect(calls.map(c => c.method)).toEqual(["PATCH"]);
    });
});

describe("simulate_visit", () => {
    it("tries a visitor on the saved redirect", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: simulation }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "simulate_visit", arguments: { id: "r1", country: "DK", device: "mobile", languages: ["da"] } });
        expect(res.isError).toBeFalsy();
        expect(calls[0].method).toBe("POST");
        expect(calls[0].url.pathname).toBe("/v1/redirects/r1/simulate");
        expect(calls[0].body).toEqual({ visit: { country: "DK", device: "mobile", languages: ["da"] } });
        expect(res.structuredContent).toEqual(simulation);
    });

    it("tries a change to a saved redirect", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: simulation }));
        const client = await connect({ token: "k", fetch });
        await client.callTool({ name: "simulate_visit", arguments: { id: "r1", destinations: [{ url: "https://new.com/dk", conditions: danishPhones }, { url: "https://new.com" }] } });
        expect(calls[0].body).toEqual({ destinations: [{ url: "https://new.com/dk", conditions: { version: 1, ...danishPhones } }, { url: "https://new.com" }] });
    });

    it("tries rules before the redirect exists", async () => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: simulation }));
        const client = await connect({ token: "k", fetch });
        await client.callTool({ name: "simulate_visit", arguments: { sources: ["old.com"], destinations: [{ url: "https://new.com/b", rule: "split < 40" }, { url: "https://new.com" }], time: "2027-03-01T09:00:00Z" } });
        expect(calls[0].url.pathname).toBe("/v1/redirects/simulate");
        expect(calls[0].body).toEqual({
            sources: ["old.com"],
            destinations: [{ url: "https://new.com/b", rule: "split < 40" }, { url: "https://new.com" }],
            visit: { time: "2027-03-01T09:00:00Z" },
        });
    });

    it.each([
        [{ country: "DK" }, "Send id"],
        [{ sources: ["old.com"] }, "Send id"],
        [{ id: "r1", sources: ["old.com"] }, "leave out sources"],
    ])("refuses %j without calling the API", async (args, message) => {
        const { fetch, calls } = fakeFetch(() => ({ status: 200, body: simulation }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "simulate_visit", arguments: args });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain(message);
        expect(calls).toHaveLength(0);
    });
});

describe("rule errors", () => {
    it("points at the condition that is wrong", async () => {
        const { fetch } = fakeFetch(() => ({ status: 400, body: { error: {
            code: "validation_failed", message: "The request has invalid fields; see errors.",
            errors: [{ field: "destinations[0].conditions", message: "use mobile, tablet, desktop.", condition_path: [1, 0] }],
        } } }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com"], destinations: [{ url: "https://new.com/dk", conditions: danishPhones }, { url: "https://new.com" }] } });
        expect(text(res)).toContain("- destinations[0].conditions: use mobile, tablet, desktop. (condition 1.0 in items, counted from 0)");
    });

    it("explains a plan without destination rules", async () => {
        const { fetch } = fakeFetch(() => ({ status: 403, body: { error: { code: "plan_required", message: "Destination rules are included from Ninja Adept." } } }));
        const client = await connect({ token: "k", fetch });
        const res = await client.callTool({ name: "create_redirect", arguments: { sources: ["old.com"], destinations: [{ url: "https://new.com/dk", conditions: danishPhones }, { url: "https://new.com" }] } });
        expect(text(res)).toContain("account.redirectninja.com/plan");
    });
});
