import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { errorResult } from "../errors.js";

/**
 * Runs a tool and returns its answer both as text (for clients that ignore structured output)
 * and as structuredContent. Errors become tool errors the assistant can explain, never thrown.
 */
export async function run(fn: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
    try {
        const data = await fn();
        return {
            content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
            structuredContent: data,
        };
    } catch (err) {
        return errorResult(err);
    }
}
