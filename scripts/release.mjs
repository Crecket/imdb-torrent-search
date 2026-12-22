import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { zipSync } from "fflate";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = path.join(root, "extension");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));

const files = {};
for (const entry of await readdir(source, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith(".") || entry.name.endsWith(".map")) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    files[path.relative(source, file).split(path.sep).join("/")] = await readFile(file);
}

const target = path.join(root, "releases", `extension_v${pkg.version}.zip`);
await mkdir(path.dirname(target), { recursive: true });
const zip = zipSync(files, { level: 9 });
await writeFile(target, zip);
console.log(`${path.relative(root, target)} — ${(zip.length / 1024).toFixed(1)} kB`);
