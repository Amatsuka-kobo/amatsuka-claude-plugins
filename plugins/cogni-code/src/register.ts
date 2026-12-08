import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { Context } from "./context.js"
import { Diagnostics } from "./diagnostics.js"
import {
  DESCRIPTIONS,
  FILE_INPUT,
  POSITION_INPUT,
  SymbolTools,
  WORKSPACE_SYMBOLS_INPUT
} from "./symbol-tools.js"
import type { Timings } from "./timings.js"
import {
  DIAGNOSTICS_DESCRIPTION,
  DIAGNOSTICS_INPUT,
  runDiagnostics
} from "./tools.js"

const text = (value: string) => ({
  content: [{ type: "text" as const, text: value }]
})
/** どのツールも、ファイルを書き換えない */
const READ_ONLY = { readOnlyHint: true }

/** 9つのツールを server に登録する */
export function registerTools(
  server: McpServer,
  context: Context,
  timings: Timings
): void {
  const diagnostics = new Diagnostics(timings)
  const symbols = new SymbolTools(context, diagnostics, timings)

  server.registerTool(
    "diagnostics",
    {
      description: DIAGNOSTICS_DESCRIPTION,
      inputSchema: DIAGNOSTICS_INPUT,
      annotations: READ_ONLY
    },
    async ({ files }, extra) =>
      context.withCallMeta(extra?._meta, async () =>
        text(await runDiagnostics(context, diagnostics, files, timings))
      )
  )

  // 位置を問うツール
  const positional = {
    inspect: (args) => symbols.inspect(args),
    hover: (args) => symbols.hover(args),
    definition: (args) => symbols.definition(args),
    implementation: (args) => symbols.implementation(args),
    references: (args) => symbols.references(args),
    call_hierarchy: (args) => symbols.callHierarchy(args)
  } satisfies Partial<
    Record<
      keyof typeof DESCRIPTIONS,
      (args: Parameters<SymbolTools["hover"]>[0]) => Promise<string>
    >
  >
  for (const [name, run] of Object.entries(positional))
    server.registerTool(
      name,
      {
        description: DESCRIPTIONS[name as keyof typeof positional],
        inputSchema: POSITION_INPUT,
        annotations: READ_ONLY
      },
      async (args, extra) =>
        context.withCallMeta(extra?._meta, async () => text(await run(args)))
    )

  server.registerTool(
    "symbols",
    {
      description: DESCRIPTIONS.symbols,
      inputSchema: FILE_INPUT,
      annotations: READ_ONLY
    },
    async (args, extra) =>
      context.withCallMeta(extra?._meta, async () =>
        text(await symbols.symbols(args))
      )
  )
  server.registerTool(
    "workspace_symbols",
    {
      description: DESCRIPTIONS.workspace_symbols,
      inputSchema: WORKSPACE_SYMBOLS_INPUT,
      annotations: READ_ONLY
    },
    async (args, extra) =>
      context.withCallMeta(extra?._meta, async () =>
        text(await symbols.workspaceSymbols(args))
      )
  )
}
