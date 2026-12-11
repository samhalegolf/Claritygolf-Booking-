/**
 * Connected apps: how an AI assistant signs in to a business in Clarity.
 *
 * An API key is something a person copies and pastes. An assistant's connector
 * (Claude, ChatGPT, Gemini) does not take a pasted key: it expects to send the
 * coach to the service to sign in and say yes, then be handed tokens. That is
 * OAuth 2.1 with PKCE, and this file is Clarity's half of it:
 *
 *   1. The app introduces itself       POST /oauth/register     (registerClient)
 *   2. The coach signs in and says yes /oauth/authorize         (issueAuthorizationCode)
 *   3. The app trades the code         POST /oauth/token        (exchangeAuthorizationCode)
 *   4. ...and later renews             POST /oauth/token        (refreshTokens)
 *
 * What the app ends up holding is not a new kind of credential. Saying yes
 * makes an ordinary api_keys row -- the connection -- that nobody is ever
 * shown the key of, and the tokens hang off it. So a connected app is listed,
 * rate limited, scoped and revoked exactly like a key, in the same screen.
 *
 * Only hashes are stored, as with keys. Apps are public clients (no secret):
 * PKCE is what stops a stolen code being used, and a refresh token changes on
 * every use so a copied one is noticed.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getDatabase } from "../database.mts";
import { authenticateApiKey, cleanScopes, createApiKey, type ApiKeyMode, type ApiPrincipal, type ApiScope } from "./keys.mts";

/** What a connected assistant may do: look things up and book, as the coach. Never billing. */
export const CONNECTOR_SCOPES: ApiScope[] = [
  "bookings:read",
  "bookings:write",
  "bookings:coach",
  "clients:read",
  "clients:write",
  "catalog:read",
];

export const ACCESS_TOKEN_SECONDS = 60 * 60;
export const REFRESH_TOKEN_DAYS = 180;
export const CODE_SECONDS = 5 * 60;
/**
 * How long a just-replaced refresh token still works. Two tabs of the same app
 * renewing at once, or a reply lost on the way back, must not disconnect the
 * coach. After this, an old refresh token turning up means it was copied.
 */
export const REFRESH_GRACE_SECONDS = 120;

const ACCESS_PREFIX = "cat_";
const REFRESH_PREFIX = "crt_";

function db() {
  return getDatabase();
}

/** An OAuth error, in the words RFC 6749 gives them. */
export class OAuthError extends Error {
  code: string;
  status: number;
  constructor(code: string, description: string, status = 400) {
    super(description);
    this.code = code;
    this.status = status;
  }
}

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function mintToken(prefix: string) {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export function looksLikeAccessToken(value: string) {
  return /^cat_[A-Za-z0-9_-]{43}$/.test(value);
}

/** The S256 challenge for a verifier. Pure; exported for tests. */
export function pkceChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

// ---------------------------------------------------------------------------
// Redirect addresses: where the coach's browser is sent back to
// ---------------------------------------------------------------------------

function isLoopbackHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * A redirect address an app may register, tidied, or "" if it may not.
 *
 * https anywhere, or http on this computer (how a desktop app receives the
 * answer). Nothing else: no other scheme, and no fragment.
 */
export function cleanRedirectUri(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 600) return "";
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return "";
  }
  if (url.hash || url.username || url.password) return "";
  if (url.protocol === "https:") return url.toString();
  if (url.protocol === "http:" && isLoopbackHost(url.hostname)) return url.toString();
  return "";
}

/**
 * Whether the address an app asks to be sent back to is one it registered.
 *
 * An exact match -- except on this computer, where the port is ignored: a
 * desktop app listens on whichever port was free at that moment (RFC 8252).
 */
export function redirectUriAllowed(registered: string[], requested: string): boolean {
  const clean = cleanRedirectUri(requested);
  if (!clean) return false;
  if (registered.includes(clean)) return true;
  const asked = new URL(clean);
  if (asked.protocol !== "http:" || !isLoopbackHost(asked.hostname)) return false;
  return registered.some((entry) => {
    try {
      const known = new URL(entry);
      return (
        known.protocol === "http:" &&
        isLoopbackHost(known.hostname) &&
        known.hostname === asked.hostname &&
        known.pathname === asked.pathname &&
        known.search === asked.search
      );
    } catch {
      return false;
    }
  });
}

// ---------------------------------------------------------------------------
// 1. The app introduces itself
// ---------------------------------------------------------------------------

export type OAuthClient = { id: string; name: string; redirectUris: string[] };

function toClient(row: any): OAuthClient {
  return {
    id: String(row.id),
    name: String(row.name || ""),
    redirectUris: Array.isArray(row.redirect_uris) ? row.redirect_uris.map(String) : [],
  };
}

/** What a registration asks for, checked. Pure; exported for tests. */
export function cleanClientRegistration(body: Record<string, unknown>) {
  const list = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (!list.length) throw new OAuthError("invalid_redirect_uri", "Give at least one redirect_uri.");
  if (list.length > 10) throw new OAuthError("invalid_redirect_uri", "At most 10 redirect_uris.");
  const redirectUris = list.map((entry) => cleanRedirectUri(entry));
  if (redirectUris.some((entry) => !entry)) {
    throw new OAuthError(
      "invalid_redirect_uri",
      "Each redirect_uri must be https, or http on localhost, with no fragment.",
    );
  }
  // Letters, digits and plain punctuation only: the name is shown to the coach
  // on the screen where they decide, so it must not be able to dress itself up.
  const name = (typeof body.client_name === "string" ? body.client_name : "")
    .replace(/[^\p{L}\p{N} .,'&()+_-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return { name: name || "An app", redirectUris: [...new Set(redirectUris)] };
}

export async function registerClient(body: Record<string, unknown>): Promise<OAuthClient> {
  const input = cleanClientRegistration(body);
  const id = `app_${randomUUID().replace(/-/g, "")}`;
  const rows = await db().sql`
    INSERT INTO oauth_clients (id, name, redirect_uris)
    VALUES (${id}, ${input.name}, ${input.redirectUris})
    RETURNING id, name, redirect_uris
  `;
  return toClient(rows[0]);
}

export async function readClient(clientId: string): Promise<OAuthClient | null> {
  if (!/^app_[a-f0-9]{32}$/.test(clientId)) return null;
  const rows = await db().sql`SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ${clientId}`;
  return rows[0] ? toClient(rows[0]) : null;
}

// ---------------------------------------------------------------------------
// 2. The coach signs in and says yes
// ---------------------------------------------------------------------------

export type AuthorizeRequest = {
  client: OAuthClient;
  redirectUri: string;
  state: string;
  codeChallenge: string;
};

/**
 * The request an app sent the coach's browser here with, checked.
 *
 * Every failure here is shown to the coach rather than sent back to the app:
 * until the app and its return address are known to be real, there is nowhere
 * safe to send anything.
 */
export async function readAuthorizeRequest(params: URLSearchParams | Record<string, unknown>): Promise<AuthorizeRequest> {
  const get = (key: string) => {
    const value = params instanceof URLSearchParams ? params.get(key) : params[key];
    return typeof value === "string" ? value.trim() : "";
  };
  const client = await readClient(get("client_id"));
  if (!client) {
    throw new OAuthError("invalid_client", "This connection request is not from an app Clarity knows. Start again from the app.");
  }
  const redirectUri = get("redirect_uri") || (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
  if (!redirectUriAllowed(client.redirectUris, redirectUri)) {
    throw new OAuthError("invalid_request", "This connection request has a return address the app did not register. Start again from the app.");
  }
  if (get("response_type") !== "code") {
    throw new OAuthError("unsupported_response_type", "This connection request is not one Clarity supports. Start again from the app.");
  }
  const codeChallenge = get("code_challenge");
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge) || get("code_challenge_method") !== "S256") {
    throw new OAuthError("invalid_request", "This connection request is missing its security check (PKCE S256). Start again from the app.");
  }
  return { client, redirectUri: cleanRedirectUri(redirectUri), state: get("state").slice(0, 2000), codeChallenge };
}

/** The address to send the coach's browser back to, with the answer on it. Pure; exported for tests. */
export function redirectWith(redirectUri: string, params: Record<string, string>) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

export async function issueAuthorizationCode(input: {
  request: AuthorizeRequest;
  accountId: string;
  mode: ApiKeyMode;
  createdBy: string;
}): Promise<string> {
  const code = mintToken("cac_");
  await db().sql`
    INSERT INTO oauth_codes (code_hash, client_id, account_id, mode, created_by, redirect_uri, code_challenge, scopes, expires_at)
    VALUES (
      ${hashToken(code)}, ${input.request.client.id}, ${input.accountId}, ${input.mode},
      ${input.createdBy.slice(0, 180)}, ${input.request.redirectUri}, ${input.request.codeChallenge},
      ${CONNECTOR_SCOPES}, NOW() + make_interval(secs => ${CODE_SECONDS})
    )
  `;
  return code;
}

// ---------------------------------------------------------------------------
// 3 and 4. Tokens
// ---------------------------------------------------------------------------

export type TokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

async function issueTokenPair(keyId: string, clientId: string, scopes: string[]): Promise<TokenResponse> {
  const access = mintToken(ACCESS_PREFIX);
  const refresh = mintToken(REFRESH_PREFIX);
  await db().sql`
    INSERT INTO oauth_tokens (id, key_id, client_id, access_hash, access_expires_at, refresh_hash, refresh_expires_at)
    VALUES (
      ${`tok_${randomUUID().replace(/-/g, "")}`}, ${keyId}, ${clientId},
      ${hashToken(access)}, NOW() + make_interval(secs => ${ACCESS_TOKEN_SECONDS}),
      ${hashToken(refresh)}, NOW() + make_interval(days => ${REFRESH_TOKEN_DAYS})
    )
  `;
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_SECONDS,
    refresh_token: refresh,
    scope: scopes.join(" "),
  };
}

const badGrant = (description: string) => new OAuthError("invalid_grant", description);

/** The code from step 2, traded for tokens. Makes the connection. */
export async function exchangeAuthorizationCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<TokenResponse> {
  if (!input.code) throw new OAuthError("invalid_request", "'code' is required.");
  if (!input.codeVerifier) throw new OAuthError("invalid_request", "'code_verifier' is required.");
  // Claimed in one statement, so a code can never be traded twice -- not even
  // by two requests that arrive together.
  const rows = await db().sql`
    UPDATE oauth_codes SET used_at = NOW()
    WHERE code_hash = ${hashToken(input.code)} AND used_at IS NULL AND expires_at > NOW()
    RETURNING client_id, account_id, mode, created_by, redirect_uri, code_challenge, scopes
  `;
  const row = rows[0];
  if (!row) throw badGrant("That code is not valid. It may have expired or been used already.");
  if (row.client_id !== input.clientId) throw badGrant("That code was issued to a different app.");
  if (input.redirectUri && cleanRedirectUri(input.redirectUri) !== row.redirect_uri) {
    throw badGrant("'redirect_uri' does not match the one the code was issued for.");
  }
  if (pkceChallenge(input.codeVerifier) !== row.code_challenge) throw badGrant("'code_verifier' does not match.");

  const client = await readClient(String(row.client_id));
  const scopes = cleanScopes(row.scopes);
  const { record } = await createApiKey({
    accountId: String(row.account_id),
    mode: row.mode === "test" ? "test" : "live",
    name: client?.name || "Connected app",
    scopes,
    createdBy: String(row.created_by || ""),
    hint: "connected app",
  });
  return issueTokenPair(record.id, String(row.client_id), scopes);
}

/** A refresh token traded for the next pair. The old one stops working. */
export async function refreshTokens(input: { refreshToken: string; clientId: string }): Promise<TokenResponse> {
  if (!input.refreshToken) throw new OAuthError("invalid_request", "'refresh_token' is required.");
  const rows = await db().sql`
    SELECT oauth_tokens.id, oauth_tokens.key_id, oauth_tokens.client_id, oauth_tokens.replaced_at,
           oauth_tokens.refresh_expires_at <= NOW() AS expired,
           oauth_tokens.replaced_at < NOW() - make_interval(secs => ${REFRESH_GRACE_SECONDS}) AS reused,
           api_keys.scopes
    FROM oauth_tokens
    JOIN api_keys ON api_keys.id = oauth_tokens.key_id
      AND api_keys.revoked_at IS NULL
      AND (api_keys.expires_at IS NULL OR api_keys.expires_at > NOW())
    JOIN accounts ON accounts.id = api_keys.account_id AND accounts.status = 'active'
    WHERE oauth_tokens.refresh_hash = ${hashToken(input.refreshToken)}
    LIMIT 1
  `;
  const row = rows[0];
  const gone = "That refresh token is no longer valid. Connect the app again.";
  if (!row || row.expired) throw badGrant(gone);
  if (input.clientId && row.client_id !== input.clientId) throw badGrant(gone);
  if (row.reused) {
    // A refresh token that was replaced a while ago is being used again: either
    // the app kept a stale copy, or someone else has one. Either way the safe
    // answer is to end the connection and have the coach connect again.
    await db().sql`UPDATE api_keys SET revoked_at = NOW() WHERE id = ${row.key_id} AND revoked_at IS NULL`;
    throw badGrant(gone);
  }
  await db().sql`UPDATE oauth_tokens SET replaced_at = NOW() WHERE id = ${row.id} AND replaced_at IS NULL`;
  return issueTokenPair(String(row.key_id), String(row.client_id), cleanScopes(row.scopes));
}

/** The app saying it is done (RFC 7009). Ends the whole connection; an unknown token is not an error. */
export async function revokeToken(token: string) {
  if (!token) return;
  const hash = hashToken(token);
  await db().sql`
    UPDATE api_keys SET revoked_at = NOW()
    WHERE revoked_at IS NULL
      AND id IN (SELECT key_id FROM oauth_tokens WHERE access_hash = ${hash} OR refresh_hash = ${hash})
  `;
}

/**
 * Access token -> principal, or null. The same answer authenticateApiKey gives
 * for a key, so everything past the front door treats the two alike.
 */
export async function authenticateAccessToken(token: string): Promise<ApiPrincipal | null> {
  if (!looksLikeAccessToken(token)) return null;
  const rows = await db().sql`
    SELECT api_keys.id, api_keys.account_id, api_keys.mode, api_keys.scopes, api_keys.last_used_at
    FROM oauth_tokens
    JOIN api_keys ON api_keys.id = oauth_tokens.key_id
      AND api_keys.revoked_at IS NULL
      AND (api_keys.expires_at IS NULL OR api_keys.expires_at > NOW())
    JOIN accounts ON accounts.id = api_keys.account_id AND accounts.status = 'active'
    WHERE oauth_tokens.access_hash = ${hashToken(token)}
      AND oauth_tokens.access_expires_at > NOW()
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  const last = row.last_used_at ? new Date(row.last_used_at).getTime() : 0;
  if (Date.now() - last > 60_000) {
    await db().sql`UPDATE api_keys SET last_used_at = NOW() WHERE id = ${row.id}`.catch(() => undefined);
  }
  return {
    keyId: String(row.id),
    accountId: String(row.account_id),
    mode: row.mode === "test" ? "test" : "live",
    scopes: new Set(cleanScopes(row.scopes)),
  };
}

/** Whatever came after "Bearer": a pasted API key or a connected app's access token. */
export async function authenticateBearer(token: string): Promise<ApiPrincipal | null> {
  return looksLikeAccessToken(token) ? authenticateAccessToken(token) : authenticateApiKey(token);
}

/** Spent codes, dead tokens, and apps that registered and never connected. Run from the webhook worker's schedule. */
export async function pruneOAuthTables() {
  await db().sql`DELETE FROM oauth_codes WHERE expires_at < NOW() - INTERVAL '1 day'`;
  await db().sql`
    DELETE FROM oauth_tokens
    WHERE refresh_expires_at < NOW() OR replaced_at < NOW() - INTERVAL '1 day'
  `;
  await db().sql`
    DELETE FROM oauth_clients
    WHERE created_at < NOW() - INTERVAL '7 days'
      AND NOT EXISTS (SELECT 1 FROM oauth_tokens WHERE oauth_tokens.client_id = oauth_clients.id)
      AND NOT EXISTS (SELECT 1 FROM oauth_codes WHERE oauth_codes.client_id = oauth_clients.id)
  `;
}
