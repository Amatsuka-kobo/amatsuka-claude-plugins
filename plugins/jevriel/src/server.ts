import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { log } from "./log.js"
import { registerApiTools } from "./tools/api.js"
import { createBrowserToolDeps, registerBrowserTools } from "./tools/browser.js"
import { registerJudgingTools } from "./tools/judging.js"
import {
  clientProjectDir,
  createToolDeps,
  scopeProjectDir
} from "./tools/shared.js"

export async function main(): Promise<void> {
  const server = new McpServer(
    { name: "jevriel", version: "0.3.0-dev" },
    // Codex は、この能力を宣言したサーバーへの呼び出しに、サンドボックスの作業ディレクトリを付ける
    { capabilities: { experimental: { "codex/sandbox-state": {} } } }
  )

  const deps = createToolDeps(process.env)
  scopeProjectDir(server, (meta) =>
    clientProjectDir({
      env: process.env,
      clientName: server.server.getClientVersion()?.name,
      rootsSupported:
        server.server.getClientCapabilities()?.roots !== undefined,
      listRoots: async () =>
        (await server.server.listRoots()).roots.map((root) => root.uri),
      meta
    })
  )
  registerJudgingTools(server, deps)
  registerApiTools(server, deps)
  registerBrowserTools(server, createBrowserToolDeps(deps))

  await server.connect(new StdioServerTransport())
}

main().catch((err: unknown) => {
  log.error("Jevriel server startup failed", {
    message: err instanceof Error ? err.message : String(err)
  })
  process.exit(1)
})
