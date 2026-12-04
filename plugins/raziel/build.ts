import esbuild from "esbuild"

await esbuild.build({
  bundle: true,
  entryPoints: {
    aggregate: "./src/aggregate.ts",
    report: "./src/report.ts",
    collect: "./src/collect.ts"
  },
  outdir: "./scripts",
  outExtension: { ".js": ".mjs" },
  platform: "node",
  format: "esm",
  sourcemap: false,
  target: "node22"
})
