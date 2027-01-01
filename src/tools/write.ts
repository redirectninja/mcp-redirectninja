import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Redirect, RedirectNinjaClient, RedirectPatch } from "../client.js";
import { run } from "./result.js";
import { errorResult } from "../errors.js";
import { destinations, DestinationInput, ruleCount, toApiDestinations } from "./rules.js";

const redirectId = z.string().min(1).describe("The redirect's id, from list_redirects or create_redirect.");

/** The settings create and update share. */
const settings = {
    destination: z.string().min(1).describe(
        "Where every visitor is sent, e.g. https://new.com or https://new.com/shop. May use {name} variables defined in the sources' paths. " +
        "For different destinations by country, device, time and so on, send destinations instead."),
    destinations,
    status_code: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)]).describe(
        "301 for a permanent move (best for SEO, the default), 302 for a temporary one. 307/308 keep the request method."),
    path_forwarding: z.boolean().describe(
        "Append the visited path to the destination: old.com/about → new.com/about. Default true."),
    query_forwarding: z.boolean().describe("Pass the query string on: old.com?ref=x → new.com?ref=x. Default true."),
    tracking: z.boolean().describe("Count visits in the statistics. Default true."),
    note: z.string().max(1000).describe("A note for the user's own reference."),
};

const sources = z.array(z.string().min(1)).min(1).max(100).describe(
    "Domains or URLs to redirect: old.com, old.com/shop, old.com/blog/* or old.com/blog/{post}. " +
    "Include both old.com and www.old.com to catch both; www counts with its root toward the plan's limit.");

type Changes = { destination?: string; destinations?: DestinationInput[] } & Omit<RedirectPatch, "destinations">;

function toApi(args: Changes): RedirectPatch {
    const { destination, destinations, ...rest } = args;
    if (destinations !== undefined) return { ...rest, destinations: toApiDestinations(destinations) };
    return destination === undefined ? rest : { ...rest, destinations: [{ url: destination }] };
}

/** The saved rules, one line each, for the user to see before they are removed. */
function describeRules(redirect: Redirect): string {
    return redirect.destinations
        .map((d, i) => d.rule ? `- destinations[${i}] → ${d.url}: ${d.rule}` : null)
        .filter(Boolean)
        .join("\n");
}

function refuse(text: string): CallToolResult {
    return { isError: true, content: [{ type: "text", text }] };
}

export function registerWriteTools(server: McpServer, client: RedirectNinjaClient): void {
    server.registerTool("create_redirect", {
        title: "Create redirect",
        description:
            "Creates a redirect from one or more sources to a destination, or to several destinations chosen by rules (destinations). " +
            "First call it with dry_run: true: that checks everything " +
            "(valid sources, sources already used by another redirect, the plan's domain limit) and saves nothing. " +
            "Tell the user what will be created, then call again without dry_run. " +
            "The answer includes setup: the DNS record(s) the user must add at their DNS provider before the redirect works. " +
            "Show those to the user in plain steps for their provider. " +
            "A saved change takes up to about a minute to reach the redirect servers; until then the old behaviour is served, " +
            "even if live is already true. Wait a minute before testing the URL. " +
            "With rules, try them first with simulate_visit and tell the user in plain words who goes where.",
        inputSchema: {
            sources,
            destination: settings.destination.optional(),
            destinations: settings.destinations.optional(),
            status_code: settings.status_code.optional(),
            path_forwarding: settings.path_forwarding.optional(),
            query_forwarding: settings.query_forwarding.optional(),
            tracking: settings.tracking.optional(),
            note: settings.note.optional(),
            dry_run: z.boolean().optional().describe("Only check; save nothing."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async ({ dry_run, sources, destination, destinations, ...rest }) => {
        if ((destination === undefined) === (destinations === undefined)) {
            return refuse("Send either destination (one place for every visitor) or destinations (several, chosen by rules), not both and not neither.");
        }
        return run(async () => {
            const list = destinations ? toApiDestinations(destinations) : [{ url: destination as string }];
            const answer = await client.createRedirect({ sources, destinations: list, ...rest }, { dryRun: dry_run });
            return answer as unknown as Record<string, unknown>;
        });
    });

    server.registerTool("update_redirect", {
        title: "Change redirect",
        description:
            "Changes a redirect's settings. Send only what changes; the rest keeps its value. " +
            "sources replaces the whole list: to add or remove one, get the redirect first and send the full new list. " +
            "destination or destinations also replace the whole list, rules included: to change one rule, get the redirect first and send " +
            "every destination back with the change. If fewer rules would remain, the change is refused until the user has agreed and you " +
            "send confirm_remove_rules: true. Try changed rules with simulate_visit (with id and destinations) before saving. " +
            "New sources need DNS set up: the answer's setup says which records to add. " +
            "A saved change takes up to about a minute to reach the redirect servers; until then the old behaviour is served, " +
            "even if live is already true. Wait a minute before testing the URL.",
        inputSchema: {
            id: redirectId,
            sources: sources.optional(),
            destination: settings.destination.optional(),
            destinations: settings.destinations.optional(),
            status_code: settings.status_code.optional(),
            path_forwarding: settings.path_forwarding.optional(),
            query_forwarding: settings.query_forwarding.optional(),
            tracking: settings.tracking.optional(),
            note: settings.note.optional().describe("A note for the user's own reference. Send an empty string to clear it."),
            confirm_remove_rules: z.boolean().optional().describe(
                "true only after the user has agreed that rules will be removed (the refusal lists them)."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async ({ id, confirm_remove_rules, ...changes }) => {
        if (changes.destination !== undefined && changes.destinations !== undefined) {
            return refuse("Send either destination or destinations, not both.");
        }
        const patch = toApi(changes);
        if (Object.keys(patch).length === 0) return refuse("Nothing to change: send at least one setting besides id.");
        // Enforced here: a plain destination, or a list with fewer rules, silently erases the user's rules.
        if (patch.destinations && confirm_remove_rules !== true) {
            let current: Redirect;
            try {
                current = await client.getRedirect(id);
            } catch (err) {
                return errorResult(err);
            }
            const saved = ruleCount(current.destinations);
            const left = ruleCount(patch.destinations);
            if (left < saved) {
                return refuse(
                    `Not saved: this change would leave ${left} of the redirect's ${saved} rules. ` +
                    "Tell the user which rules would go, and call again with confirm_remove_rules: true only if they agree. Current rules:\n" +
                    describeRules(current));
            }
        }
        return run(async () => (await client.updateRedirect(id, patch)) as unknown as Record<string, unknown>);
    });

    server.registerTool("delete_redirect", {
        title: "Delete redirect",
        description:
            "Deletes a redirect: its sources stop redirecting right away. This can't be undone. " +
            "Before calling, tell the user which sources and destination will stop working and get their explicit OK; " +
            "then call with confirm: true.",
        inputSchema: {
            id: redirectId,
            confirm: z.boolean().optional().describe("true only after the user has explicitly agreed to delete this redirect."),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }, async ({ id, confirm }) => {
        // Enforced here, not left to the app: not every AI app asks before a destructive tool runs.
        if (confirm !== true) {
            return refuse(
                "Not deleted. Show the user this redirect's sources and destination (get_redirect), ask them to confirm, " +
                "and call delete_redirect again with confirm: true only if they agree.");
        }
        return run(async () => {
            await client.deleteRedirect(id);
            return { deleted: true, id };
        });
    });

    server.registerTool("check_redirect", {
        title: "Check DNS now",
        description:
            "Looks up the redirect's DNS right now (instead of waiting for the next automatic check) and returns its updated status " +
            "and setup. Use it once, after the user says they've added the DNS records. If it isn't live yet, explain the problem " +
            "shown in setup (empty current_records: DNS has no such record yet, so it wasn't added, hasn't spread yet, or went under the wrong name); " +
            "DNS changes can take from minutes to a few hours to spread. Don't call it repeatedly in a loop: " +
            "tell the user to ask again later, and use get_redirect to look at the status without a new check. " +
            "After DNS verifies, the HTTPS certificate is issued automatically, usually within minutes.",
        inputSchema: { id: redirectId },
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    }, ({ id }) => run(async () => (await client.checkRedirect(id)) as unknown as Record<string, unknown>));
}
