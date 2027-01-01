import { randomUUID } from "node:crypto";
import type { components, operations } from "./generated/api.js";

/** The documented JSON answer of an operation for a status code: from openapi.json, never by hand. */
type Answer<Op extends keyof operations, Status extends number> =
    operations[Op]["responses"] extends Record<Status, { content: { "application/json": infer T } }> ? T : never;

export type Redirect = components["schemas"]["Redirect"];
export type Organization = Answer<"getOrganization", 200>;
export type RedirectPage = Answer<"listRedirects", 200>;
export type RedirectSetup = Answer<"getRedirectSetup", 200>;
export type RedirectWithSetup = components["schemas"]["RedirectWithSetup"];
export type DryRun = components["schemas"]["DryRun"];
/** openapi-typescript makes fields with a default required; the API fills them in when left out. */
export type RedirectInput = Pick<components["schemas"]["RedirectInput"], "sources" | "destinations">
    & Partial<Omit<components["schemas"]["RedirectInput"], "sources" | "destinations">>;
export type RedirectPatch = components["schemas"]["RedirectPatch"];
export type ApiErrorBody = components["schemas"]["Error"]["error"];
export type Simulation = components["schemas"]["Simulation"];
/** Every field optional: openapi-typescript makes the ones with a default required. */
export type SimulatedVisit = Partial<components["schemas"]["SimulatedVisit"]>;
export type SimulateNewInput = RedirectInput & { visit?: SimulatedVisit };
export type SimulateInput = RedirectPatch & { visit?: SimulatedVisit };

export const DEFAULT_BASE_URL = "https://api.redirectninja.com/v1";

/** An error answer from the public API, or a failure to reach it (status 0). */
export class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly details: Partial<ApiErrorBody> = {},
        readonly retryAfterSeconds?: number,
    ) {
        super(message);
        this.name = "ApiError";
    }
}

export interface ApiClientOptions {
    /**
     * The credential for each call. Asked per call, not once, so the hosted server can later
     * hand in the key or OAuth token of the request it is serving.
     */
    getToken: () => string | undefined;
    userAgent: string;
    baseUrl?: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
}

type Query = Record<string, string | number | boolean | undefined>;

/**
 * A thin client for api.redirectninja.com/v1. All checks, limits and logging happen in the API;
 * this only sends the request and turns error answers into ApiError.
 */
export class RedirectNinjaClient {
    private readonly baseUrl: string;
    private readonly fetchFn: typeof fetch;
    private readonly timeoutMs: number;

    constructor(private readonly options: ApiClientOptions) {
        this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
        this.fetchFn = options.fetch ?? fetch;
        this.timeoutMs = options.timeoutMs ?? 30_000;
    }

    getOrganization(): Promise<Organization> {
        return this.request("GET", "/organization");
    }

    listRedirects(query: { limit?: number; cursor?: string; hostname?: string } = {}): Promise<RedirectPage> {
        return this.request("GET", "/redirects", { query });
    }

    getRedirect(id: string): Promise<Answer<"getRedirect", 200>> {
        return this.request("GET", `/redirects/${encodeURIComponent(id)}`);
    }

    getSetup(id: string): Promise<RedirectSetup> {
        return this.request("GET", `/redirects/${encodeURIComponent(id)}/setup`);
    }

    /**
     * Creates a redirect, or only checks it with dryRun. Sends an Idempotency-Key and retries once,
     * with the same key, when the API couldn't be reached: if the first attempt did arrive, the API
     * replays its answer instead of creating a second redirect.
     */
    async createRedirect(input: RedirectInput, opts: { dryRun?: boolean } = {}): Promise<RedirectWithSetup | DryRun> {
        const send = (key: string) => this.request<RedirectWithSetup | DryRun>("POST", "/redirects", {
            query: { dry_run: opts.dryRun ? true : undefined },
            body: input,
            headers: { "Idempotency-Key": key },
        });
        const key = randomUUID();
        try {
            return await send(key);
        } catch (err) {
            if (err instanceof ApiError && err.status === 0) return send(key);
            throw err;
        }
    }

    updateRedirect(id: string, patch: RedirectPatch): Promise<RedirectWithSetup> {
        return this.request("PATCH", `/redirects/${encodeURIComponent(id)}`, { body: patch });
    }

    async deleteRedirect(id: string): Promise<void> {
        await this.request("DELETE", `/redirects/${encodeURIComponent(id)}`);
    }

    checkRedirect(id: string): Promise<RedirectWithSetup> {
        return this.request("POST", `/redirects/${encodeURIComponent(id)}/check`);
    }

    /** Where a visitor would go with destinations not saved yet, before the redirect exists. Saves nothing. */
    simulateNew(input: SimulateNewInput): Promise<Simulation> {
        return this.request("POST", "/redirects/simulate", { body: input });
    }

    /** Where a visitor would go: the redirect as saved, or as a PATCH with these fields would leave it. Saves nothing. */
    simulateRedirect(id: string, input: SimulateInput): Promise<Simulation> {
        return this.request("POST", `/redirects/${encodeURIComponent(id)}/simulate`, { body: input });
    }

    async request<T>(method: string, path: string, opts: { query?: Query; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
        const token = this.options.getToken();
        if (!token) {
            throw new ApiError(401, "missing_api_key", "No Redirect Ninja API key is set.");
        }

        const url = new URL(this.baseUrl + path);
        for (const [k, v] of Object.entries(opts.query ?? {})) {
            if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
        }

        const headers: Record<string, string> = {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            "User-Agent": this.options.userAgent,
            ...opts.headers,
        };
        if (opts.body !== undefined) headers["Content-Type"] = "application/json";

        let res: Response;
        try {
            res = await this.fetchFn(url, {
                method,
                headers,
                body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
        } catch (err) {
            const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
            throw new ApiError(0, timedOut ? "timeout" : "network_error",
                timedOut ? "Redirect Ninja didn't answer in time." : "Couldn't reach Redirect Ninja.");
        }

        if (res.status === 204) return undefined as T;

        const text = await res.text();
        let json: unknown;
        try {
            json = text ? JSON.parse(text) : undefined;
        } catch {
            json = undefined;
        }

        if (!res.ok) {
            const body = (json as { error?: ApiErrorBody } | undefined)?.error;
            throw new ApiError(
                res.status,
                body?.code ?? `http_${res.status}`,
                body?.message ?? `Redirect Ninja answered ${res.status}.`,
                body ?? {},
                // Every answer carries RateLimit headers; they only mean "wait" when limited.
                res.status === 429 ? retryAfter(res.headers) : undefined,
            );
        }
        return json as T;
    }
}

/** Seconds until a retry is allowed, from Retry-After or the draft-8 RateLimit header (`t=`). */
function retryAfter(headers: Headers): number | undefined {
    const ra = headers.get("retry-after");
    if (ra && /^\d+$/.test(ra)) return Number(ra);
    const rl = headers.get("ratelimit");
    const t = rl?.match(/\bt=(\d+)/);
    return t ? Number(t[1]) : undefined;
}
