// Bundles the hosted mode into one file for AWS Lambda: dist-lambda/index.mjs (handler: index.handler).
import { build } from "esbuild";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
await build({
    entryPoints: ["src/lambda.ts"],
    outfile: "dist-lambda/index.mjs",
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    minify: true,
    sourcemap: true,
    define: { __PACKAGE_VERSION__: JSON.stringify(version) },
    // Some dependencies still call require(); give the ESM bundle one.
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: "info",
});
