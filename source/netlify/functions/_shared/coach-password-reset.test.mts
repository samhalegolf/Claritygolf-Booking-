/**
 * Coach "forgot password".
 *
 * Coach credentials live in Supabase Auth; admin_users is only the original
 * workspace's transitional login. The reset flow used to know about admin_users
 * alone, so the owner of any business made with provision-business.mjs (an auth
 * user plus a membership, no admin_users row) was told "a reset link has been
 * sent" and nothing was.
 *
 * These drive the real routes end to end -- request the reset, read the link
 * out of the email, set a password, sign in with it -- against an in-memory
 * database, with Supabase Auth and Resend stubbed.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { setDatabaseForTests } from "./database.mts";
import { handleBookingApiRoute } from "../booking-core.mts";

const ORIGINAL_ACCOUNT = "sam-hale-golf";
const NEW_ACCOUNT = "fairway-golf";
const NEW_BUSINESS_NAME = "Fairway Golf";
const OWNER_AUTH_USER = "d9f5da19-c79d-4008-bb46-5b747e8c28bb";
const OWNER_EMAIL = "owner@fairway.test";
const ORIGINAL_AUTH_USER = "0b0f6c1e-54c5-4f0c-9d1c-0d8e2a3a7b11";
const ORIGINAL_EMAIL = "original@example.test";
const NEW_PASSWORD = "a-brand-new-password";

type State = {
  /** auth.users, with the password GoTrue currently accepts. */
  authUsers: { id: string; email: string; password: string }[];
  memberships: { id: string; account_id: string; auth_user_id: string; role: string; active: boolean }[];
  adminUsers: { id: string; email: string; password_hash: string; password_salt: string }[];
  resets: { id: string; token_hash: string; user_id: string | null; auth_user_id: string | null; used: boolean }[];
  /** Every email handed to Resend. */
  emails: { to: string[]; subject: string; from: string; text: string }[];
  /** When set, Supabase Auth refuses a new password with this message. */
  authRefusal?: string;
};

function installDatabase(state: State) {
  let snapshot = "";
  const answer = (raw: string, values: unknown[]): unknown[] => {
    const text = raw.replace(/\s+/g, " ").trim();

    if (text === "BEGIN") {
      snapshot = JSON.stringify([state.adminUsers, state.resets]);
      return [];
    }
    if (text === "ROLLBACK") {
      if (snapshot) [state.adminUsers, state.resets] = JSON.parse(snapshot);
      return [];
    }

    if (/^INSERT INTO admin_password_resets/i.test(text)) {
      const [id, tokenHash, userId, authUserId] = values as (string | null)[];
      state.resets.push({
        id: String(id),
        token_hash: String(tokenHash),
        user_id: userId,
        auth_user_id: authUserId,
        used: false,
      });
      return [];
    }
    if (/^UPDATE admin_password_resets SET used_at/i.test(text)) {
      const row = state.resets.find((reset) => reset.id === values[0] && !reset.used);
      if (!row) return [];
      row.used = true;
      return [{ id: row.id }];
    }
    if (/^SELECT .* FROM admin_password_resets/i.test(text)) {
      return state.resets.filter((reset) => reset.token_hash === values[0] && !reset.used);
    }

    if (/^UPDATE admin_users SET password_hash/i.test(text)) {
      const row = state.adminUsers.find((user) => user.id === values[2]);
      if (row) {
        row.password_hash = String(values[0]);
        row.password_salt = String(values[1]);
      }
      return [];
    }
    if (/FROM admin_users WHERE id =/i.test(text)) {
      return state.adminUsers.filter((user) => user.id === values[0]);
    }
    if (/FROM admin_users/i.test(text)) {
      const email = String(values[0] || "").toLowerCase();
      return state.adminUsers.filter((user) => user.email.toLowerCase() === email);
    }

    if (/SELECT id FROM auth\.users/i.test(text)) {
      return state.authUsers.filter((user) => user.email === values[0]).map(({ id }) => ({ id }));
    }
    if (/SELECT email FROM auth\.users/i.test(text)) {
      return state.authUsers.filter((user) => user.id === values[0]).map(({ email }) => ({ email }));
    }
    if (/FROM account_memberships/i.test(text)) {
      return state.memberships.filter((row) => row.auth_user_id === values[0] && row.active);
    }

    if (/FROM accounts/i.test(text)) {
      return [ORIGINAL_ACCOUNT, NEW_ACCOUNT].map((id) => ({ id, status: "active" }));
    }
    if (/FROM settings/i.test(text)) {
      const name = values[0] === NEW_ACCOUNT ? NEW_BUSINESS_NAME : "Sam Hale Golf";
      return [{ key: "accountBusinessName", value: name }];
    }
    // Everything else: DDL, session writes, the player lookups.
    return [];
  };

  setDatabaseForTests({
    async sql(strings: TemplateStringsArray, ...values: unknown[]) {
      let text = "";
      strings.forEach((part, index) => {
        text += part;
        if (index < values.length) text += `$${index + 1}`;
      });
      return answer(text, values);
    },
    pool: {
      async query(text: string, values: unknown[] = []) {
        return { rows: answer(text, values) };
      },
      async connect() {
        return {
          async query(text: string, values: unknown[] = []) {
            return { rows: answer(text, values) };
          },
          release() {},
        };
      },
    },
  });
}

/** Stands in for Supabase Auth (GoTrue) and Resend. */
function installOutbound(state: State) {
  const realFetch = globalThis.fetch;
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};

    if (url.includes("/auth/v1/token")) {
      const user = state.authUsers.find(
        (candidate) => candidate.email === body.email && candidate.password === body.password,
      );
      return user
        ? jsonResponse({ access_token: "tok", user: { id: user.id } })
        : jsonResponse({ error: "invalid_grant" }, 400);
    }
    if (url.includes("/auth/v1/logout")) return new Response("", { status: 204 });

    const adminUser = url.match(/\/auth\/v1\/admin\/users\/([^/?]+)$/);
    if (adminUser && init?.method === "PUT") {
      if (state.authRefusal) return jsonResponse({ msg: state.authRefusal }, 422);
      const user = state.authUsers.find((candidate) => candidate.id === adminUser[1]);
      if (!user) return jsonResponse({ msg: "User not found" }, 404);
      user.password = body.password;
      return jsonResponse({ id: user.id });
    }

    if (url === "https://api.resend.com/emails") {
      state.emails.push({ to: body.to, subject: body.subject, from: body.from, text: body.text });
      return jsonResponse({ id: "email-1" });
    }
    throw new Error(`unexpected outbound call in test: ${url}`);
  }) as typeof fetch;

  return () => {
    globalThis.fetch = realFetch;
  };
}

function emptyState(overrides: Partial<State> = {}): State {
  return { authUsers: [], memberships: [], adminUsers: [], resets: [], emails: [], ...overrides };
}

/** The case this was written for: Supabase Auth user + membership, no admin_users row. */
function provisionedOwner(): Partial<State> {
  return {
    authUsers: [{ id: OWNER_AUTH_USER, email: OWNER_EMAIL, password: "never-told-to-anyone" }],
    memberships: [
      { id: "m-1", account_id: NEW_ACCOUNT, auth_user_id: OWNER_AUTH_USER, role: "owner", active: true },
    ],
  };
}

function originalAdminUser() {
  return { id: "admin-1", email: ORIGINAL_EMAIL, password_hash: "00", password_salt: "00" };
}

async function post(path: string, body: Record<string, unknown>) {
  const request = new Request(`https://book.example.test${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await handleBookingApiRoute(request, path, {} as never);
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

/** Requests a reset and returns the token from the emailed link, or "" if no email went. */
async function requestReset(state: State, email: string) {
  const before = state.emails.length;
  const response = await post("/api/auth/forgot-password", { email });
  const sent = state.emails[before];
  const token = sent ? new URL(sent.text.match(/https:\/\/\S+/)![0]).searchParams.get("reset") || "" : "";
  return { ...response, sent, token };
}

async function withState(state: State, run: () => Promise<void>) {
  process.env.SUPABASE_URL ||= "https://stub.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= "service-key";
  process.env.SUPABASE_ANON_KEY ||= "anon-key";
  process.env.DATABASE_URL ||= "postgres://stub/stub";
  process.env.RESEND_API_KEY ||= "re_test";
  installDatabase(state);
  const restoreFetch = installOutbound(state);
  try {
    await run();
  } finally {
    restoreFetch();
    setDatabaseForTests(null);
  }
}

test("a coach who exists only in Supabase Auth can reset their password and sign in with it", async () => {
  const state = emptyState(provisionedOwner());
  await withState(state, async () => {
    const forgot = await requestReset(state, OWNER_EMAIL);
    assert.equal(forgot.status, 200);
    assert.ok(forgot.sent, "no reset email was sent to a coach with a membership");
    assert.deepEqual(forgot.sent.to, [OWNER_EMAIL]);
    assert.ok(forgot.token, "the email carries no reset link");

    const reset = await post("/api/auth/reset-password", { token: forgot.token, password: NEW_PASSWORD });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal(reset.body.authenticated, true);
    assert.equal(reset.body.accountId, NEW_ACCOUNT);
    assert.equal(state.authUsers[0].password, NEW_PASSWORD, "the password was not set in Supabase Auth");

    const login = await post("/api/auth/login", { email: OWNER_EMAIL, password: NEW_PASSWORD });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.authenticated, true);
    assert.equal(login.body.accountId, NEW_ACCOUNT);
  });
});

test("the reset email is branded for the coach's own business", async () => {
  const state = emptyState(provisionedOwner());
  await withState(state, async () => {
    const { sent } = await requestReset(state, OWNER_EMAIL);
    assert.match(sent.subject, new RegExp(NEW_BUSINESS_NAME));
    assert.match(sent.from, new RegExp(NEW_BUSINESS_NAME));
  });
});

test("a reset link works once", async () => {
  const state = emptyState(provisionedOwner());
  await withState(state, async () => {
    const { token } = await requestReset(state, OWNER_EMAIL);
    await post("/api/auth/reset-password", { token, password: NEW_PASSWORD });

    const again = await post("/api/auth/reset-password", { token, password: "a-second-password" });
    assert.equal(again.status, 400);
    assert.equal(again.body.error, "invalid_token");
    assert.equal(state.authUsers[0].password, NEW_PASSWORD);
  });
});

test("the original login resets both stores when it has a Supabase identity", async () => {
  const state = emptyState({
    authUsers: [{ id: ORIGINAL_AUTH_USER, email: ORIGINAL_EMAIL, password: "old-password" }],
    memberships: [
      { id: "m-0", account_id: ORIGINAL_ACCOUNT, auth_user_id: ORIGINAL_AUTH_USER, role: "owner", active: true },
    ],
    adminUsers: [originalAdminUser()],
  });
  await withState(state, async () => {
    const { token } = await requestReset(state, ORIGINAL_EMAIL);
    const reset = await post("/api/auth/reset-password", { token, password: NEW_PASSWORD });

    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal(reset.body.accountId, ORIGINAL_ACCOUNT);
    assert.equal(state.authUsers[0].password, NEW_PASSWORD);
    assert.notEqual(state.adminUsers[0].password_hash, "00", "admin_users kept the old password");

    // Prove the admin_users copy on its own: with Supabase Auth refusing the
    // grant, only the login fallback can let this through.
    state.authUsers[0].password = "something-else-entirely";
    const login = await post("/api/auth/login", { email: ORIGINAL_EMAIL, password: NEW_PASSWORD });
    assert.equal(login.status, 200, JSON.stringify(login.body));
  });
});

test("an admin_users login with no Supabase identity still resets as before", async () => {
  const state = emptyState({ adminUsers: [originalAdminUser()] });
  await withState(state, async () => {
    const forgot = await requestReset(state, ORIGINAL_EMAIL);
    assert.ok(forgot.sent, "the original login was not sent a reset");

    const reset = await post("/api/auth/reset-password", { token: forgot.token, password: NEW_PASSWORD });
    assert.notEqual(state.adminUsers[0].password_hash, "00", "admin_users was not updated");
    // Unchanged behaviour: the password is set, but a login with no membership
    // has no workspace to open.
    assert.equal(reset.status, 403);
    assert.equal(reset.body.error, "membership_required");
  });
});

test("an address that is not a coach gets the same answer and no email", async () => {
  const known = emptyState(provisionedOwner());
  let knownAnswer: unknown;
  await withState(known, async () => {
    knownAnswer = (await requestReset(known, OWNER_EMAIL)).body;
  });

  // Nobody at all, and a Supabase Auth user with no membership (a Caddy user,
  // or a coach whose membership was switched off).
  const state = emptyState({
    authUsers: [{ id: OWNER_AUTH_USER, email: OWNER_EMAIL, password: "x" }],
    memberships: [
      { id: "m-1", account_id: NEW_ACCOUNT, auth_user_id: OWNER_AUTH_USER, role: "owner", active: false },
    ],
  });
  await withState(state, async () => {
    for (const email of ["nobody@example.test", OWNER_EMAIL]) {
      const forgot = await requestReset(state, email);
      assert.equal(forgot.status, 200);
      assert.deepEqual(forgot.body, knownAnswer);
    }
    assert.equal(state.emails.length, 0);
    assert.equal(state.resets.length, 0);
  });
});

test("a link stops working if the membership is switched off before it is used", async () => {
  const state = emptyState(provisionedOwner());
  await withState(state, async () => {
    const { token } = await requestReset(state, OWNER_EMAIL);
    state.memberships[0].active = false;

    const reset = await post("/api/auth/reset-password", { token, password: NEW_PASSWORD });
    assert.equal(reset.status, 400);
    assert.equal(reset.body.error, "invalid_token");
    assert.notEqual(state.authUsers[0].password, NEW_PASSWORD);
  });
});

test("a password Supabase refuses changes nothing and leaves the link usable", async () => {
  const state = emptyState({
    authUsers: [{ id: ORIGINAL_AUTH_USER, email: ORIGINAL_EMAIL, password: "old-password" }],
    memberships: [
      { id: "m-0", account_id: ORIGINAL_ACCOUNT, auth_user_id: ORIGINAL_AUTH_USER, role: "owner", active: true },
    ],
    adminUsers: [originalAdminUser()],
  });
  await withState(state, async () => {
    const { token } = await requestReset(state, ORIGINAL_EMAIL);

    state.authRefusal = "Password is known to be weak and easy to guess.";
    const refused = await post("/api/auth/reset-password", { token, password: "password123" });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.message, state.authRefusal);
    assert.equal(state.adminUsers[0].password_hash, "00", "admin_users changed although Supabase refused");

    state.authRefusal = undefined;
    const retry = await post("/api/auth/reset-password", { token, password: NEW_PASSWORD });
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(state.authUsers[0].password, NEW_PASSWORD);
  });
});
