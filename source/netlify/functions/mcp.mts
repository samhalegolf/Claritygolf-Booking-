import type { Config, Context } from "@netlify/functions";

import { handleMcpRequest } from "./_shared/assistant/mcp.mts";

// The assistant connector: the address a coach gives Claude, ChatGPT or Gemini
// so it can book for them. Everything is in _shared/assistant/; this file only
// claims the path. Docs: docs/assistant-connector.md.
export default async function handler(req: Request, context: Context) {
  return handleMcpRequest(req, context);
}

export const config: Config = {
  path: "/api/mcp",
};
