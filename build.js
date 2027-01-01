import { cpSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { resolveViewBundles } from "../antemeridiem/scripts/viewBundles.mjs";

const require = createRequire(import.meta.url);
const views = await resolveViewBundles(
  ["timeline", "resume", "calendar"].map((id) => ({
    id,
    source: require.resolve(`@markwhen/${id}/dist/index.html`),
  })),
);
for (const { id, source } of views) {
  cpSync(source, `view-templates/${id}.html`);
}

// Ship the shared resolver and view client inside the CLI. The published
// executable must not depend on sibling checkouts or a browser host.
const { dependencies } = JSON.parse(readFileSync("package.json", "utf8"));
await build({
  entryPoints: ["src/index.ts", "src/theme.ts", "src/bootstrap.ts", "src/watchProtocol.ts"],
  outdir: "lib",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "es2020",
  external: Object.keys(dependencies),
  sourcemap: true,
});
