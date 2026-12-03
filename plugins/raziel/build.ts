import esbuild from "esbuild"

await esbuild.build({
  bundle: true,
  entryPoints: { aggregate: "./src/aggregate.ts" },
  outdir: "./scripts",
  outExtension: { ".js": ".mjs" },
  platform: "node",
  format: "esm",
  sourcemap: false,
  target: "node22"
})
