import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ApiError } from "./client.js";

const API_KEYS_PAGE = "https://account.redirectninja.com/api-keys";

/**
 * What the assistant should tell the user, per error code. The API's own message comes first;
 * this adds the next step, since the user may not know where keys live or what a scope is.
 */
const NEXT_STEP: Record<string, string> = {
    missing_api_key:
        `The user needs to create an API key at ${API_KEYS_PAGE} and set it as REDIRECTNINJA_API_KEY in this MCP server's configuration, then restart the AI app.`,
    invalid_api_key:
        `The API key is wrong, deleted or expired. The user can create a new one at ${API_KEYS_PAGE} and update REDIRECTNINJA_API_KEY in this MCP server's configuration.`,
    invalid_token:
        "The connection to Redirect Ninja expired or was disconnected. Ask the user to reconnect Redirect Ninja in their AI app's connector settings.",
    missing_scope:
        `This connection can't make changes. With an API key, the user can create one with write access at ${API_KEYS_PAGE}; when they logged in, they can reconnect Redirect Ninja and allow changes.`,
    api_access_disabled:
        "Redirect Ninja has turned off API access for this organization. The user should contact support@redirectninja.com. Don't retry.",
    hostname_limit:
        "The organization's plan doesn't allow more domains. Tell the user how many they use and allow (get_organization), and that they can upgrade at https://account.redirectninja.com/plan or remove a redirect they no longer need.",
    source_exists:
        "One of these sources (a domain or a URL on it) is already in another redirect. Find it with list_redirects (filter by its hostname) and offer to change that redirect instead.",
    plan_required:
        "The organization's plan doesn't include destination rules (from Ninja Adept). Tell the user: they can upgrade at https://account.redirectninja.com/plan, or keep one destination without rules.",
    redirect_loop:
        "The redirect would send visitors in a circle through the organization's own redirects, so it can never work. Show the user the route and ask where it should really go.",
    not_found:
        "No redirect with that id in this organization. Use list_redirects to find the right one.",
    rate_limited:
        "Too many requests in a short time. Wait before trying again, and don't repeat the same call in a loop.",
    timeout: "Try once more; if it fails again, tell the user Redirect Ninja isn't answering right now.",
    network_error: "Try once more; if it fails again, tell the user Redirect Ninja can't be reached right now.",
    internal_error: "Something went wrong at Redirect Ninja. Try once more, then suggest support@redirectninja.com.",
};

export function errorResult(err: unknown): CallToolResult {
    if (!(err instanceof ApiError)) {
        const message = err instanceof Error ? err.message : String(err);
        return { isError: true, content: [{ type: "text", text: `Unexpected error: ${message}` }] };
    }

    const lines = [`Redirect Ninja error (${err.code}): ${err.message}`];
    for (const e of err.details.errors ?? []) {
        const where = e.condition_path?.length ? ` (condition ${e.condition_path.join(".")} in items, counted from 0)` :
            typeof e.position === "number" ? ` (at character ${e.position} of the rule)` : "";
        lines.push(`- ${e.field ? `${e.field}: ` : ""}${e.message ?? ""}${where}`);
    }
    if (err.retryAfterSeconds !== undefined) lines.push(`Retry after ${err.retryAfterSeconds} seconds.`);
    const next = NEXT_STEP[err.code];
    if (next) lines.push(`Next step: ${next}`);
    if (err.details.docs) lines.push(`More: ${err.details.docs}`);

    return {
        isError: true,
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: { error: { status: err.status, code: err.code, message: err.message } },
    };
}
