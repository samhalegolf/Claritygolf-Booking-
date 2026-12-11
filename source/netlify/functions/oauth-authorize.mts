import type { Config } from "@netlify/functions";

import { requireCoachActor } from "./_shared/coach-auth.mts";
import { readSandboxAccount } from "./_shared/sandbox.mts";
import { SCOPE_LABELS } from "./_shared/public-api/keys.mts";
import {
  CONNECTOR_SCOPES,
  OAuthError,
  issueAuthorizationCode,
  readAuthorizeRequest,
  redirectWith,
} from "./_shared/public-api/oauth.mts";
import { loadCatalog } from "./_shared/public-api/serialize.mts";

/**
 * The coach's half of connecting an app: the "Allow this app?" page at
 * /oauth/authorize asks here what it is being asked, and tells here what the
 * coach decided. The coach's own login, like Settings › API & webhooks -- and
 * like there, owners and admins only, because a connection can read every
 * client in the business.
 *
 *   GET  ?<the app's request>           who is asking, and for what
 *   POST { request, decision }          "allow" or "deny" -> where to send the browser
 *
 * The answer to a POST is an address, not a redirect: the page goes there
 * itself. A decision is only taken from Clarity's own page (same origin, JSON),
 * so another site cannot press Allow with the coach's cookie.
 */

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

function hostOf(address: string) {
  try {
    return new URL(address).host;
  } catch {
    return "";
  }
}

export default async function handler(req: Request) {
  try {
    const actor = await requireCoachActor(req);
    if (!actor.isAdmin) {
      return json({ error: "forbidden", message: "Only the business owner or an admin can connect an app." }, 403);
    }
    const url = new URL(req.url);

    if (req.method === "GET") {
      const request = await readAuthorizeRequest(url.searchParams);
      const mode = (await readSandboxAccount(actor.accountId)) ? "test" : "live";
      const catalog = await loadCatalog(actor.accountId, mode === "live");
      return json({
        app: request.client.name,
        // Where the answer goes. Shown to the coach: it is the one part of the
        // request an app cannot fake, so it is what tells them who is really asking.
        returnsTo: hostOf(request.redirectUri),
        business: catalog.name,
        mode,
        permissions: CONNECTOR_SCOPES.map((scope) => SCOPE_LABELS[scope]),
      });
    }

    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const origin = req.headers.get("origin");
    const isJson = (req.headers.get("content-type") || "").toLowerCase().includes("application/json");
    if (!isJson || (origin && origin !== url.origin)) {
      return json({ error: "forbidden", message: "This can only be answered from Clarity's own page." }, 403);
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const params = body.request && typeof body.request === "object" ? (body.request as Record<string, unknown>) : {};
    const request = await readAuthorizeRequest(params);

    if (body.decision !== "allow") {
      return json({
        redirect: redirectWith(request.redirectUri, {
          error: "access_denied",
          error_description: "The request was declined.",
          state: request.state,
        }),
      });
    }
    const mode = (await readSandboxAccount(actor.accountId)) ? "test" : "live";
    const code = await issueAuthorizationCode({ request, accountId: actor.accountId, mode, createdBy: actor.authUserId });
    return json({ redirect: redirectWith(request.redirectUri, { code, state: request.state }) });
  } catch (error: any) {
    if (error instanceof OAuthError) return json({ error: error.code, message: error.message }, 400);
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("oauth_authorize:failed", error);
    return json(
      { error: error?.code || "oauth_authorize_error", message: status >= 500 ? "Something went wrong. Try again." : error?.message },
      status,
    );
  }
}

export const config: Config = { path: "/api/oauth/authorize" };
