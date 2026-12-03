import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"

export async function main(): Promise<void> {
  const server = new McpServer({ name: "cogni-code", version: "0.1.0-dev" })
  await server.connect(new StdioServerTransport())
}

main().catch((err: unknown) => {
  process.stderr.write(
    `cogni-code の起動に失敗した: ${err instanceof Error ? err.message : String(err)}\n`
  )
  process.exit(1)
})
