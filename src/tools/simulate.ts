import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { RedirectNinjaClient, SimulatedVisit } from "../client.js";
import { run } from "./result.js";
import { BROWSERS, destinations, DEVICES, OPERATING_SYSTEMS, toApiDestinations } from "./rules.js";

const visit = {
    country: z.string().regex(/^[A-Za-z]{2}$/).optional().describe("ISO country code, e.g. DK."),
    languages: z.array(z.string().regex(/^[A-Za-z]{2,3}$/)).max(10).optional().describe("The browser's languages, most preferred first, e.g. [\"da\", \"en\"]."),
    device: z.enum(DEVICES).optional(),
    os: z.enum(OPERATING_SYSTEMS).optional(),
    browser: z.enum(BROWSERS).optional(),
    time: z.string().optional().describe("When the visit happens, with an offset: 2027-03-01T09:00:00Z or 2027-03-01T10:00:00+01:00. Default now."),
    path: z.string().optional().describe("The path visited, e.g. /blog/hello. Default /."),
    query: z.record(z.string(), z.string()).optional().describe("The query visited, e.g. {\"utm_source\": \"newsletter\"}."),
    referrer: z.string().optional().describe("The site the visitor came from, e.g. facebook.com."),
    host: z.string().optional().describe("The hostname visited; one of the redirect's sources. Default the first."),
    bot: z.boolean().optional().describe("A search engine or other crawler."),
    split: z.number().int().min(0).max(99).optional().describe(
        "The visitor's side in a traffic split. Leave out to try all 100 and see how visitors divide."),
};

const VISIT_KEYS = Object.keys(visit) as (keyof typeof visit)[];

function refuse(text: string): CallToolResult {
    return { isError: true, content: [{ type: "text", text }] };
}

export function registerSimulateTool(server: McpServer, client: RedirectNinjaClient): void {
    server.registerTool("simulate_visit", {
        title: "Try a visit",
        description:
            "Answers where a visitor would be sent by a redirect's destination rules, without a real visit and without saving anything. " +
            "Describe the visitor (country, languages, device, os, browser, time, path, query, referrer, host, bot); what you leave out counts as unknown. " +
            "With id alone: the redirect as saved. With id and destinations: the redirect as that change would leave it. " +
            "Without id: send sources and destinations, to try rules before create_redirect. " +
            "Use it to check rules do what the user asked before saving them, trying a visitor who should match and one who shouldn't. " +
            "The answer's message says it in a sentence; outcomes shows how visitors divide when a rule uses split.",
        inputSchema: {
            id: z.string().min(1).optional().describe("The redirect's id, to try the saved redirect or a change to it."),
            sources: z.array(z.string().min(1)).min(1).max(100).optional().describe("Without id: the sources of the redirect to be created."),
            destinations: destinations.optional(),
            ...visit,
        },
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    }, async (args) => {
        const { id, sources, destinations: list } = args;
        const described: SimulatedVisit = Object.fromEntries(VISIT_KEYS.filter(k => args[k] !== undefined).map(k => [k, args[k]]));
        const body = {
            ...(list ? { destinations: toApiDestinations(list) } : {}),
            ...(Object.keys(described).length ? { visit: described } : {}),
        };
        if (id !== undefined) {
            if (sources !== undefined) return refuse("With id, leave out sources: the redirect's own are used.");
            return run(async () => ({ ...(await client.simulateRedirect(id, body)) }));
        }
        if (!sources || !list) return refuse("Send id (a saved redirect), or sources and destinations (a redirect not created yet).");
        return run(async () => ({ ...(await client.simulateNew({ sources, destinations: toApiDestinations(list), ...(body.visit ? { visit: body.visit } : {}) })) }));
    });
}
