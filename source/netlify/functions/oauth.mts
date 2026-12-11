import type { Config, Context } from "@netlify/functions";

import { checkRateLimit } from "./_shared/public-api/http.mts";
import { MCP_PATH } from "./_shared/assistant/mcp.mts";
import {
  CONNECTOR_SCOPES,
  OAuthError,
  exchangeAuthorizationCode,
  refreshTokens,
  registerClient,
  revokeToken,
} from "./_shared/public-api/oauth.mts";

/**
 * The public half of "connect an app to Clarity" (OAuth 2.1). An assistant's
 * connector calls these itself, with no coach present:
 *
 *   GET  /.well-known/oauth-protected-resource     "who do I sign in with?"
 *   GET  /.well-known/oauth-authorization-server   "how?"
 *   POST /oauth/register                           the app introduces itself
 *   POST /oauth/token                              a code or refresh token, traded for tokens
 *   POST /oauth/revoke                             the app disconnecting
 *
 * The step in between -- the coach signing in and saying yes -- is a page of
 * the app at /oauth/authorize, backed by /api/oauth/authorize
 * (oauth-authorize.mts). The rules are in _shared/public-api/oauth.mts.
 *
 * Nothing here is protected by a login, by design: these are the doors an app
 * knocks on before it has one. What they give out is either public
 * (the two documents), inert until a coach approves it (a registration), or
 * only obtainable with a code that coach's approval produced (tokens).
 */

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-max-age": "86400",
};

const json = (value: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS, ...extra },
  });

const oauthError = (error: OAuthError) => json({ error: error.code, error_description: error.message }, error.status);

function protectedResource(origin: string) {
  return {
    // Must be the connector's address exactly as the coach types it.
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [origin],
    scopes_supported: CONNECTOR_SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Clarity Booking",
  };
}

function authorizationServer(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    // Apps hold no secret: PKCE is what proves the app trading a code is the one that asked for it.
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...CONNECTOR_SCOPES, "offline_access"],
  };
}

/** One caller cannot flood these: they are open to anyone, so they are counted per address. */
async function throttled(context: Context | undefined, bucket: string, perMinute: number) {
  const ip = String(context?.ip || "unknown").slice(0, 80);
  const limit = await checkRateLimit(`oauth:${bucket}:${ip}`, perMinute);
  return limit.allowed ? null : json({ error: "slow_down", error_description: "Too many requests. Try again shortly." }, 429, { "retry-after": String(limit.retryAfter) });
}

/** A token request's fields. Form-encoded by the specification; JSON is accepted too. */
async function readFields(req: Request): Promise<Record<string, string>> {
  const raw = await req.text();
  const type = (req.headers.get("content-type") || "").toLowerCase();
  if (type.includes("application/json")) {
    try {
      const body = JSON.parse(raw || "{}");
      return Object.fromEntries(Object.entries(body || {}).map(([key, value]) => [key, typeof value === "string" ? value : ""]));
    } catch {
      throw new OAuthError("invalid_request", "The request body is not valid JSON.");
    }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

export default async function handler(req: Request, context: Context) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = req.method.toUpperCase();
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  try {
    if (path.startsWith("/.well-known/oauth-protected-resource")) {
      if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
      return json(protectedResource(url.origin), 200, { "cache-control": "public, max-age=300" });
    }
    if (path.startsWith("/.well-known/oauth-authorization-server")) {
      if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
      return json(authorizationServer(url.origin), 200, { "cache-control": "public, max-age=300" });
    }
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);

    if (path === "/oauth/register") {
      const blocked = await throttled(context, "register", 10);
      if (blocked) return blocked;
      let body: unknown;
      try {
        body = JSON.parse((await req.text()) || "{}");
      } catch {
        throw new OAuthError("invalid_client_metadata", "The request body is not valid JSON.");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new OAuthError("invalid_client_metadata", "The request body must be a JSON object.");
      }
      const client = await registerClient(body as Record<string, unknown>);
      return json(
        {
          client_id: client.id,
          client_id_issued_at: Math.floor(Date.now() / 1000),
          client_name: client.name,
          redirect_uris: client.redirectUris,
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
        201,
      );
    }

    if (path === "/oauth/token") {
      const blocked = await throttled(context, "token", 60);
      if (blocked) return blocked;
      const fields = await readFields(req);
      if (fields.grant_type === "authorization_code") {
        return json(
          await exchangeAuthorizationCode({
            code: fields.code || "",
            clientId: fields.client_id || "",
            redirectUri: fields.redirect_uri || "",
            codeVerifier: fields.code_verifier || "",
          }),
        );
      }
      if (fields.grant_type === "refresh_token") {
        return json(await refreshTokens({ refreshToken: fields.refresh_token || "", clientId: fields.client_id || "" }));
      }
      throw new OAuthError("unsupported_grant_type", "Use grant_type authorization_code or refresh_token.");
    }

    if (path === "/oauth/revoke") {
      const blocked = await throttled(context, "token", 60);
      if (blocked) return blocked;
      await revokeToken((await readFields(req)).token || "");
      return json({});
    }

    return json({ error: "not_found" }, 404);
  } catch (error) {
    if (error instanceof OAuthError) return oauthError(error);
    console.error("oauth:failed", { path, error });
    return json({ error: "server_error", error_description: "Something went wrong on Clarity's side. Try again." }, 500);
  }
}

export const config: Config = {
  path: [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/*",
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-authorization-server/*",
    "/oauth/register",
    "/oauth/token",
    "/oauth/revoke",
  ],
};
