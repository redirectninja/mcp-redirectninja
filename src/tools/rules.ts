import { z } from "zod";
import type { components } from "../generated/api.js";

type Condition = components["schemas"]["RuleCondition"];
type Visit = components["schemas"]["SimulatedVisit"];

/** Every value of a union from openapi.json, checked both ways so a new one fails the typecheck. */
function all<T extends string>() {
    return <const L extends readonly T[]>(list: L & ([T] extends [L[number]] ? unknown : "missing a value")) => list;
}

const FIELDS = all<Condition["field"]>()(["country", "language", "device", "os", "browser", "date", "weekday", "time", "split", "query", "path", "referrer", "bot"]);
const OPS = all<Condition["op"]>()(["in", "notIn", "before", "from", "between", "yearly", "below", "has", "equals", "startsWith", "matches", "endsWith", "is"]);
const MATCHES = all<components["schemas"]["RuleConditions"]["match"]>()(["all", "any", "none"]);
export const DEVICES = all<NonNullable<Visit["device"]>>()(["mobile", "tablet", "desktop", "bot", "unknown"]);
export const OPERATING_SYSTEMS = all<NonNullable<Visit["os"]>>()(["ios", "android", "windows", "macos", "linux", "chromeos", "unknown"]);
export const BROWSERS = all<NonNullable<Visit["browser"]>>()(["chrome", "safari", "firefox", "edge", "opera", "samsung", "unknown"]);

const id = z.string().max(40).optional().describe("Leave out; the API gives each condition and group one.");

const condition = z.object({
    id,
    field: z.enum(FIELDS),
    op: z.enum(OPS),
    value: z.unknown().describe(
        "Depends on field and op: " +
        "country in/notIn [\"DK\", \"SE\"] (ISO codes); language in/notIn [\"da\", \"en\"]; " +
        "device in/notIn [mobile, tablet, desktop]; os in/notIn [ios, android, windows, macos, linux, chromeos]; " +
        "browser in/notIn [chrome, safari, firefox, edge, opera, samsung]; " +
        "date before/from \"2027-10-01T09:00\" (local time in the rule's timezone); date between {from, to} local date-times, end excluded; " +
        "date yearly {from: \"12-01\", to: \"12-24\"} every year, both days included; weekday in [mon, tue, wed, thu, fri, sat, sun]; " +
        "time between {from: \"09:00\", to: \"17:00\"}, end excluded, may wrap over midnight; " +
        "split below 40 (40% of visitors, the same visitor always on the same side); " +
        "query has {name}; query equals {name, value}; path startsWith \"/shop\"; path matches a regular expression (RE2); " +
        "referrer endsWith \"facebook.com\" (the site and its subdomains); bot is true/false."),
});

const group = z.object({
    id,
    match: z.enum(MATCHES).describe("all: every condition is true; any: at least one; none: no condition is true."),
    items: z.array(condition).min(1).describe("Conditions only: groups can't contain groups."),
});

export const conditions = z.object({
    version: z.literal(1).optional().describe("Always 1; filled in when left out."),
    timezone: z.string().min(1).describe("IANA time zone for date, weekday and time conditions, e.g. Europe/Copenhagen. Ask the user's if a time matters and you don't know it."),
    match: z.enum(MATCHES).describe("How the items combine: all (and), any (or), none (not any)."),
    items: z.array(z.union([condition, group])).min(1).max(20).describe(
        "Conditions, or groups of conditions, one level deep. E.g. Denmark in October or December: " +
        "match all, items [country in [\"DK\"], {match any, items [date yearly {from 10-01, to 10-31}, date yearly {from 12-01, to 12-31}]}]."),
}).describe("The rule as structured conditions. Prefer these to rule: they are checked field by field and easy to explain to the user.");

const destination = z.object({
    url: z.string().min(1).describe("Where these visitors are sent. May use {name} variables from the sources' paths."),
    conditions: conditions.optional(),
    rule: z.string().max(500).optional().describe(
        "The rule as a CEL expression instead of conditions, e.g. country in ['DK', 'SE'] && device == 'mobile'. For experts; ignored when conditions are sent."),
});

export const destinations = z.array(destination).min(1).max(10).describe(
    "Destination rules: send visitors to different places by country, language, device, operating system, browser, date, weekday, time, " +
    "a traffic split, query, path, referrer or bots. In order: a visit goes to the first destination whose rule is true. " +
    "The last destination has no rule: it catches everyone else. Rules are included from the Ninja Adept plan " +
    "(get_organization: features.destination_rules). Check rules with simulate_visit before saving them.");

export type DestinationInput = z.infer<typeof destination>;

/** Fills in version 1 and drops a rule sent alongside conditions, as the API would ignore it. */
export function toApiDestinations(list: DestinationInput[]): components["schemas"]["RedirectInput"]["destinations"] {
    return list.map(({ url, conditions, rule }) => {
        if (conditions) return { url, conditions: { ...conditions, version: 1 } as components["schemas"]["RuleConditions"] };
        return rule?.trim() ? { url, rule: rule.trim() } : { url };
    });
}

/** How many destinations have a rule, as sent or as saved. */
export const ruleCount = (list: readonly { rule?: string | null; conditions?: unknown }[]) =>
    list.filter(d => (typeof d.rule === "string" && d.rule.trim() !== "") || (d.conditions !== null && d.conditions !== undefined)).length;
