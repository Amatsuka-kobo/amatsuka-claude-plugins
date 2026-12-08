import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js"
import { Context, type RootsSource } from "./context.js"
import { createAsker, elicitThrough } from "./elicit.js"
import { registerTools } from "./register.js"
import { DEFAULT_TIMINGS } from "./timings.js"
import { INSTRUCTIONS } from "./tools.js"

/** MCP の roots/list を、許可ディレクトリの取得元として包む */
function rootsSource(server: McpServer): RootsSource {
  return {
    async listRoots() {
      const { roots } = await server.server.listRoots()
      // file:// 以外の URI はディレクトリとして扱えないので捨てる
      return roots.flatMap((root) => {
        try {
          return root.uri.startsWith("file:") ? [fileURLToPath(root.uri)] : []
        } catch {
          return []
        }
      })
    },
    supported() {
      return server.server.getClientCapabilities()?.roots !== undefined
    },
    onChanged(handler) {
      server.server.setNotificationHandler(
        RootsListChangedNotificationSchema,
        () => handler()
      )
    }
  }
}

export async function main(): Promise<void> {
  const server = new McpServer(
    { name: "cogni-code", version: "0.2.0-dev" },
    {
      instructions: INSTRUCTIONS,
      // Codex は、この能力を宣言したサーバーへの呼び出しに、サンドボックスの作業ディレクトリを付ける
      capabilities: { experimental: { "codex/sandbox-state": {} } }
    }
  )
  const context = new Context(
    rootsSource(server),
    process.env,
    DEFAULT_TIMINGS,
    createAsker(elicitThrough(server.server)),
    {
      clientName: () => server.server.getClientVersion()?.name,
      cwd: process.cwd(),
      // バンドル後のこのファイルは、プラグインのルートの dist/ にある
      pluginRoot: dirname(dirname(fileURLToPath(import.meta.url)))
    }
  )

  registerTools(server, context, DEFAULT_TIMINGS)

  let stopping = false
  const shutdown = () => {
    if (stopping) return
    stopping = true
    // 起動した言語サーバーをすべて止めてから終了する
    void context.stop().finally(() => process.exit(0))
  }
  process.on("SIGTERM", shutdown)
  process.on("SIGINT", shutdown)
  // StdioServerTransport は標準入力の終了を扱わないので、ここで受ける
  process.stdin.on("end", shutdown)

  await server.connect(new StdioServerTransport())
}

main().catch((err: unknown) => {
  process.stderr.write(
    `cogni-code の起動に失敗した: ${err instanceof Error ? err.message : String(err)}\n`
  )
  process.exit(1)
})
