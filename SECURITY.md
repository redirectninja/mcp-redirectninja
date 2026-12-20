# Security

## Reporting a problem

Email **support@redirectninja.com** with "Security" in the subject. Please don't open a public GitHub issue for a security problem.

Include what you can of:

- what is affected: the npm package `@redirectninja/mcp` (and its version), the hosted server at `https://mcp.redirectninja.com/mcp`, or the Redirect Ninja API behind them;
- the steps to reproduce it, and what you expected to happen instead;
- what an attacker could do with it;
- how to reach you, and whether you'd like to be credited.

Never include a real API key (`rn_live_…`) or access token in the report: describe it or send a revoked one.

## What happens next

- We reply within 3 working days to confirm we've got the report.
- We keep you posted while we fix it, and tell you when the fix is out.
- We fix the npm package in a new patch release and deploy fixes to the hosted server as soon as they're ready.

## Supported versions

Only the latest release of `@redirectninja/mcp` gets security fixes. The hosted server always runs the latest code.
