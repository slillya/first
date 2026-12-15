// dezeigner MCP server over stdio: engineering calculations, design rules, part review.
// Claude Code starts it from .mcp.json. Stdout carries protocol messages only; everything else goes to stderr.
// The data folder (knowledge bundle, part files) is DEZEIGNER_DATA, default ./data.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { callTool, createTools, defaultEnv, type ToolEnv } from "./tools";

export function createServer(env: ToolEnv = defaultEnv()): Server {
  const tools = createTools(env);
  const server = new Server({ name: "dezeigner", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const r = await callTool(tools, req.params.name, req.params.arguments);
    return { content: [{ type: "text", text: r.text }], ...(r.isError ? { isError: true } : {}) };
  });
  return server;
}

export async function serve(transport: Transport = new StdioServerTransport()): Promise<Server> {
  // Library code that prints must not corrupt the protocol stream.
  console.log = (...a: unknown[]) => console.error(...a);
  console.info = console.log;
  const server = createServer();
  await server.connect(transport);
  console.error("[dezeigner] MCP server ready");
  return server;
}

import { fileURLToPath } from "node:url";
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  serve().catch((e) => {
    console.error("[dezeigner] failed to start:", e);
    process.exit(1);
  });
}
