import { createHash } from "node:crypto";

import { safeJsonStringify } from "./values.mts";

/**
 * A JSON response, uncached. Every function answers with this one.
 *
 * Serialised with safeJsonStringify, so a bigint from Postgres or a cycle
 * cannot turn a good answer into a 500.
 */
export function json(
  value: unknown,
  status = 200,
  extraHeaders: Record<string, string | string[] | null | undefined> = {},
) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  // An array value is appended one header at a time. Set-Cookie is the reason:
  // logout clears both the admin and the player cookie, and a comma-joined
  // Set-Cookie is not a valid header -- the browser would drop both.
  for (const [name, value] of Object.entries(extraHeaders)) {
    if (Array.isArray(value)) {
      for (const entry of value) headers.append(name, entry);
    } else if (value !== undefined && value !== null) {
      headers.set(name, value);
    }
  }
  return new Response(safeJsonStringify(value), { status, headers });
}

/**
 * Who a public request came from, as a short hash of their address: enough to
 * count one visitor's requests, without keeping the address itself.
 */
export function visitorKey(req: Request, context: { ip?: string } | null = null): string {
  const address = String(context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown");
  return createHash("sha256").update(address).digest("hex").slice(0, 32);
}
