/**
 * The assistant connector: Clarity as something an AI assistant can use.
 *
 * Claude, ChatGPT and Gemini all connect to outside services the same way, the
 * Model Context Protocol (MCP): the assistant is given one address, asks it
 * what tools it has, and calls them. This is that address, /api/mcp. The coach
 * adds it once as a custom connector, signs in (see ../public-api/oauth.mts),
 * and can then say "book Alex for an hour on Thursday at ten" to the assistant
 * -- in the car, by voice.
 *
 * The protocol is JSON-RPC over plain HTTP POST ("Streamable HTTP"). This
 * server is the simplest kind the specification allows, and deliberately so:
 *
 *   - Stateless. Every request stands alone, so there are no sessions to keep
 *     and a serverless function can answer it.
 *   - No streaming. Each POST gets one JSON reply; a GET (which would open a
 *     stream) is refused with 405, which the specification says to do.
 *   - Tools only. No prompts, resources or sampling.
 *
 * What a tool does lives in tools.mts. This file is only the envelope: who is
 * calling, which message it is, and the reply in the shape MCP expects.
 */
import { ApiError, checkRateLimit, CORS_HEADERS } from "../public-api/http.mts";
import { bearerToken, callRoute } from "../public-api/handler.mts";
import type { ApiPrincipal } from "../public-api/keys.mts";
import { authenticateBearer } from "../public-api/oauth.mts";
import { loadCatalog, type Catalog } from "../public-api/serialize.mts";
import { ASSISTANT_INSTRUCTIONS, ToolInputError, toolsFor, type RouteCall } from "./tools.mts";

export const MCP_PATH = "/api/mcp";

/** Newest first. A client asking for one of these gets it; anything else is offered the newest. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export const SERVER_INFO = { name: "clarity-booking", title: "Clarity Booking", version: "1.0.0" };

/** Everything the envelope needs from outside, so a test can stand in for the database. */
export type McpDeps = {
  authenticate: (token: string) => Promise<ApiPrincipal | null>;
  rateLimit: (keyId: string) => Promise<{ allowed: boolean; retryAfter: number }>;
  /** A caller for the public API's routes, acting as this principal. */
  routeCaller: (principal: ApiPrincipal, origin: string, netlifyContext: unknown) => RouteCall;
};

const liveDeps: McpDeps = {
  authenticate: authenticateBearer,
  rateLimit: checkRateLimit,
  routeCaller: (principal, origin, netlifyContext) => {
    // One catalog read shared by every route a single tool call touches.
    let catalog: Promise<Catalog> | null = null;
    return (method, path, options = {}) =>
      callRoute(principal, { method, path, query: options.query, body: options.body }, {
        origin,
        netlifyContext,
        catalog: () => (catalog ||= loadCatalog(principal.accountId, principal.mode === "live")),
      });
  },
};

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  ...CORS_HEADERS,
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id",
  "access-control-allow-methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });

type RpcId = string | number | null;
const rpcResult = (id: RpcId, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: RpcId, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

/**
 * Where an assistant is told to go and sign in. A 401 carrying this is what
 * makes Claude open the sign-in window; without it the connection just fails.
 */
export function unauthorized(origin: string, description: string) {
  return reply({ error: "invalid_token", error_description: description }, 401, {
    "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", error="invalid_token", error_description="${description.replace(/"/g, "'")}"`,
  });
}

function toolResult(value: unknown, isError = false) {
  return {
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
    ...(isError ? { isError: true } : {}),
  };
}

/** A tool that failed, as something the assistant can read and act on -- not a protocol error. */
function toolFailure(error: unknown) {
  if (error instanceof ToolInputError) return toolResult(error.message, true);
  if (error instanceof ApiError) {
    if (error.status >= 500) return toolResult("Clarity could not do that just now. Nothing was changed. Try once more.", true);
    return toolResult(error.message, true);
  }
  console.error("assistant:tool_failed", error);
  return toolResult("Clarity could not do that just now. Nothing was changed. Try once more.", true);
}

async function handleMessage(message: any, principal: ApiPrincipal, call: RouteCall) {
  const id: RpcId = message?.id ?? null;
  const isNotification = message?.id === undefined;
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return isNotification ? null : rpcError(id, -32600, "Not a JSON-RPC 2.0 request.");
  }
  // Notifications (initialized, cancelled...) are heard and need no answer.
  if (isNotification) return null;

  switch (message.method) {
    case "initialize": {
      const asked = String(message.params?.protocolVersion || "");
      return rpcResult(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: ASSISTANT_INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, {
        tools: toolsFor(principal.scopes).map((tool) => ({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: { title: tool.title, openWorldHint: false, ...tool.annotations },
        })),
      });
    case "tools/call": {
      const name = String(message.params?.name || "");
      const tool = toolsFor(principal.scopes).find((entry) => entry.name === name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
      const args = message.params?.arguments;
      try {
        const result = await tool.run(args && typeof args === "object" && !Array.isArray(args) ? args : {}, { call });
        return rpcResult(id, toolResult(result));
      } catch (error) {
        return rpcResult(id, toolFailure(error));
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${message.method}`);
  }
}

export async function handleMcpRequest(req: Request, netlifyContext: unknown = null, deps: McpDeps = liveDeps): Promise<Response> {
  const url = new URL(req.url);
  const method = req.method.toUpperCase();
  if (method === "OPTIONS") return reply(null, 204);

  // Signed in first, whatever the method: an assistant that has not connected
  // yet probes with a GET as often as a POST, and the 401 is what tells it how.
  const token = bearerToken(req);
  if (!token) return unauthorized(url.origin, "Sign in to Clarity to connect.");
  let principal: ApiPrincipal | null;
  try {
    principal = await deps.authenticate(token);
  } catch (error) {
    console.error("assistant:auth_failed", error);
    return reply(rpcError(null, -32603, "Clarity could not check that connection just now."), 500);
  }
  if (!principal) return unauthorized(url.origin, "That connection is no longer valid. Connect to Clarity again.");

  if (method !== "POST") return reply(rpcError(null, -32000, "Use POST."), 405, { allow: "POST, OPTIONS" });

  const limit = await deps.rateLimit(principal.keyId);
  if (!limit.allowed) {
    return reply(rpcError(null, -32000, "Too many requests. Slow down and try again shortly."), 429, {
      "retry-after": String(limit.retryAfter),
    });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(await req.text());
  } catch {
    return reply(rpcError(null, -32700, "The request body is not valid JSON."), 400);
  }
  const call = deps.routeCaller(principal, url.origin, netlifyContext);
  if (Array.isArray(payload)) {
    if (!payload.length || payload.length > 20) return reply(rpcError(null, -32600, "Send between 1 and 20 messages."), 400);
    const answers = [];
    for (const message of payload) {
      const answer = await handleMessage(message, principal, call);
      if (answer) answers.push(answer);
    }
    return answers.length ? reply(answers) : reply(null, 202);
  }
  const answer = await handleMessage(payload, principal, call);
  return answer ? reply(answer) : reply(null, 202);
}
