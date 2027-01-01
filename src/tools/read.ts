import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { RedirectNinjaClient } from "../client.js";
import { run } from "./result.js";

const redirectId = z.string().min(1).describe("The redirect's id, from list_redirects or create_redirect.");

export function registerReadTools(server: McpServer, client: RedirectNinjaClient): void {
    server.registerTool("get_organization", {
        title: "Get organization",
        description:
            "The Redirect Ninja organization the assistant is connected to (by API key or login): its plan, how many domains (hostnames) it uses and may use, " +
            "whether the plan includes destination rules (features.destination_rules, from Ninja Adept), and what the connection may do. " +
            "Call it first to check the connection works, and before creating redirects to see whether the plan has room.",
        inputSchema: {},
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, () => run(async () => {
        const org = await client.getOrganization();
        return { organization: org };
    }));

    server.registerTool("list_redirects", {
        title: "List redirects",
        description:
            "The organization's redirects, oldest first. Each has its sources (the domains or URLs that redirect), its destinations " +
            "(in order; each but the last may have a rule, as conditions and as the CEL rule they compile to; a visit goes to the first whose rule is true), " +
            "and whether it is live (every source has DNS verified and HTTPS working; see each source for which ones work). Filter by hostname to find the redirect a domain belongs to. " +
            "If has_more is true, call again with next_cursor as cursor to get the next page; only fetch more pages when needed.",
        inputSchema: {
            hostname: z.string().optional().describe("Only redirects with a source on this domain, e.g. old.com."),
            limit: z.number().int().min(1).max(100).optional().describe("Redirects per page (default 50)."),
            cursor: z.string().optional().describe("next_cursor from the previous page."),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, (args) => run(async () => {
        const page = await client.listRedirects(args);
        return { redirects: page.data, has_more: page.has_more, next_cursor: page.next_cursor };
    }));

    server.registerTool("get_redirect", {
        title: "Get redirect",
        description:
            "One redirect with its settings and, for each source, the DNS status, the HTTPS certificate status and whether it is live. " +
            "Its destinations are in order: a visit goes to the first whose rule is true, and the last catches everyone else. " +
            "Explain rules to the user in plain words (\"visitors from Denmark on a phone go to …\"), from conditions when present. " +
            "Use this to see whether a redirect works yet; it doesn't run a new DNS check. " +
            "The top-level live is true only when every source is live: one source still waiting for DNS or its certificate " +
            "makes it false while the other sources keep working. Report each source's live, not just the top-level one.",
        inputSchema: { id: redirectId },
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, ({ id }) => run(async () => ({ redirect: await client.getRedirect(id) })));

    server.registerTool("get_dns_setup", {
        title: "Get DNS setup",
        description:
            "The DNS records the user must add at their DNS provider (where the domain's DNS is managed) for a redirect to work: " +
            "for each hostname, the zone to add it in, the record to add (add exactly one; the first is recommended), what DNS returns now, " +
            "and the problem when it doesn't verify yet. Empty current_records means DNS has no such record yet: not added, not spread yet, " +
            "or added under the wrong name or domain. Show the user the record as type, name and value, in plain steps.",
        inputSchema: { id: redirectId },
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, ({ id }) => run(async () => await client.getSetup(id)));
}
