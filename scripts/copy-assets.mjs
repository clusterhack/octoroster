// Copies the non-TypeScript files the server reads at runtime into a build
// folder, next to their compiled modules. Run after tsc:
//   node scripts/copy-assets.mjs [outDir]   (default: dist)
import { cpSync } from "node:fs";
import { join } from "node:path";

const ASSETS = [join("views", "theme.css")];
const outDir = process.argv[2] ?? "dist";

for (const asset of ASSETS) {
  cpSync(join("src", asset), join(outDir, asset));
}
