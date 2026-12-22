import { build, context } from "esbuild";
import * as sass from "sass";
import { watch as watchFiles } from "node:fs";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const outdir = path.join(root, "extension", "build");
const watch = process.argv.includes("--watch");
const dev = process.argv.includes("--dev");

const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));

const shared = {
    outdir,
    bundle: true,
    target: ["chrome110"],
    sourcemap: dev ? "inline" : false,
    minify: !dev,
    logLevel: "info",
    define: { "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production") },
};

// The service worker and the popup are loaded as modules and stay ESM.
// The content script is not: Chrome injects it as a classic script, so it must
// be an IIFE. Leaving it as "esm" happens to work only while the bundle stays
// flat, and would break the moment a dynamic import appeared.
const bundles = [
    {
        ...shared,
        format: "esm",
        entryPoints: {
            "service-worker": path.join(root, "src/background/service-worker.js"),
            popup: path.join(root, "src/popup/index.js"),
        },
    },
    {
        ...shared,
        format: "iife",
        entryPoints: { content: path.join(root, "src/content/index.js") },
    },
];

const styles = [
    ["src/styles/content.scss", "content.css"],
    ["src/styles/popup.scss", "popup.css"],
];

async function buildStyles() {
    await mkdir(outdir, { recursive: true });
    for (const [from, to] of styles) {
        const result = sass.compile(path.join(root, from), { style: dev ? "expanded" : "compressed" });
        await writeFile(path.join(outdir, to), result.css);
    }
}

async function syncManifestVersion() {
    const file = path.join(root, "extension", "manifest.json");
    const manifest = JSON.parse(await readFile(file, "utf8"));
    if (manifest.version !== pkg.version) {
        // Replace the one string rather than re-serialising, which reflows the file.
        const text = await readFile(file, "utf8");
        await writeFile(file, text.replace(/("version":\s*)"[^"]*"/, `$1"${pkg.version}"`));
    }
}

// The release zips this folder as it is, so nothing stale may survive in it.
await rm(outdir, { recursive: true, force: true });
await syncManifestVersion();
await buildStyles();

if (watch) {
    for (const options of bundles) {
        const ctx = await context(options);
        await ctx.watch();
    }

    let pending = null;
    watchFiles(path.join(root, "src", "styles"), () => {
        clearTimeout(pending);
        pending = setTimeout(() => buildStyles().catch((error) => console.error(error.message)), 50);
    });
    console.log("watching…");
} else {
    await Promise.all(bundles.map((options) => build(options)));
}
