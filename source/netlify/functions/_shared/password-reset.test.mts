/**
 * Forgot password, for a business owner.
 *
 * A coach's password lives in Supabase Auth. Only the original workspace's
 * login also has an admin_users row, and the reset used to be keyed on that
 * row alone: every other owner who asked for a reset was told "a link has been
 * sent" and sent nothing, and there was no way to give a new owner a link to
 * set their own password.
 *
 * These drive the real routes with the database, the auth server and the mail
 * provider stubbed, so the assertions are about what the owner receives and
 * where the new password lands.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { setDatabaseForTests } from "./database.mts";
import { handleBookingApiRoute } from "../booking-core.mts";

const ACCOUNT = "active-trades";
const OWNER_AUTH_USER = "3fd2e85f-eb24-4fba-a3ac-d0905a047650";
const OWNER_EMAIL = "owner@trades.example.test";
const LEGACY_ADMIN_ID = "admin-original";

type Fixture = {
  /** email -> auth user id, as auth.users holds them. */
  authUsers: Record<string, string>;
  /** account_memberships rows. */
  memberships: Record<string, unknown>[];
  /** admin_users rows: the original workspace's login, when it has one. */
  adminUsers?: { id: string; email: string }[];
  /** portal_players rows. */
  portalPlayers?: Record<string, unknown>[];
};

type World = {
  resets: { id: string; token_hash: string; user_id: string; auth_user_id: string | null; used: boolean }[];
  /** Statements that ran on the transaction client, in order. */
  writes: { text: string; values: unknown[] }[];
  /** Mail handed to the provider. */
  emails: { to: string; text: string }[];
  /** Passwords set through the auth server: auth user id -> password. */
  authPasswords: Record<string, string>;
};

function install(fixture: Fixture): { world: World; restore: () => void } {
  const world: World = { resets: [], writes: [], emails: [], authPasswords: {} };
  const emailOf = (authUserId: string) =>
    Object.entries(fixture.authUsers).find(([, id]) => id === authUserId)?.[0] || "";

  const answer = (raw: string, values: unknown[]): unknown[] => {
    const text = raw.replace(/\s+/g, " ").trim();
    if (/^INSERT INTO admin_password_resets/i.test(text)) {
      const [id, tokenHash, userId, authUserId] = values as string[];
      world.resets.push({ id, token_hash: tokenHash, user_id: userId, auth_user_id: authUserId || null, used: false });
      return [];
    }
    if (/FROM admin_password_resets/i.test(text) && /^SELECT/i.test(text)) {
      return world.resets
        .filter((reset) => reset.token_hash === values[0] && !reset.used)
        .map((reset) => {
          const legacy = (fixture.adminUsers || []).find((user) => user.id === reset.user_id);
          return {
            reset_id: reset.id,
            auth_user_id: reset.auth_user_id,
            legacy_user_id: legacy?.id ?? null,
            legacy_email: legacy?.email ?? null,
          };
        });
    }
    if (/^UPDATE admin_password_resets SET used_at/i.test(text)) {
      for (const reset of world.resets) if (reset.id === values[0]) reset.used = true;
      return [];
    }
    if (/FROM auth\.users WHERE lower\(email\)/i.test(text)) {
      const id = fixture.authUsers[String(values[0])];
      return id ? [{ id }] : [];
    }
    if (/SELECT email FROM auth\.users/i.test(text)) {
      const email = emailOf(String(values[0]));
      return email ? [{ email }] : [];
    }
    if (/FROM admin_users/i.test(text) && /^SELECT/i.test(text)) {
      const wanted = String(values[0] ?? "").toLowerCase();
      return (fixture.adminUsers || []).filter((user) => user.email.toLowerCase() === wanted);
    }
    if (/FROM account_memberships/i.test(text)) {
      return fixture.memberships.filter((row) => values.includes(row.auth_user_id));
    }
    if (/FROM portal_players/i.test(text)) return fixture.portalPlayers || [];
    if (/FROM accounts/i.test(text)) return [{ id: ACCOUNT, status: "active", kind: "live" }];
    return [];
  };

  const tagged = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = "";
    strings.forEach((part, index) => {
      text += part;
      if (index < values.length) text += `$${index + 1}`;
    });
    return answer(text, values);
  };
  const clientQuery = async (text: string, values: unknown[] = []) => {
    world.writes.push({ text: text.replace(/\s+/g, " ").trim(), values });
    return { rows: answer(text, values) };
  };
  setDatabaseForTests({
    sql: tagged,
    pool: {
      query: async (text: string, values: unknown[] = []) => ({ rows: answer(text, values) }),
      connect: async () => ({ query: clientQuery, release() {} }),
    },
  } as never);

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    if (url.includes("api.resend.com")) {
      world.emails.push({ to: [body.to].flat().join(","), text: String(body.text || "") });
      return new Response(JSON.stringify({ id: "email-1" }), { status: 200 });
    }
    const adminUser = /\/auth\/v1\/admin\/users\/([^/?]+)$/.exec(url);
    if (adminUser && init?.method === "PUT") {
      world.authPasswords[decodeURIComponent(adminUser[1])] = body.password;
      return new Response(JSON.stringify({ id: adminUser[1] }), { status: 200 });
    }
    throw new Error(`unexpected outbound call in test: ${url}`);
  }) as typeof fetch;

  return {
    world,
    restore() {
      globalThis.fetch = realFetch;
      setDatabaseForTests(null);
    },
  };
}

async function post(path: string, body: unknown) {
  const request = new Request(`https://book.example.test${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await handleBookingApiRoute(request, path, {} as never);
  return { status: response.status, body: await response.json().catch(() => ({})), cookie: response.headers.get("set-cookie") };
}

async function withFixture(fixture: Fixture, run: (world: World) => Promise<void>) {
  process.env.SUPABASE_URL ||= "https://stub.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= "service-key";
  process.env.SUPABASE_ANON_KEY ||= "anon-key";
  process.env.DATABASE_URL ||= "postgres://stub/stub";
  process.env.RESEND_API_KEY ||= "re_stub";
  const { world, restore } = install(fixture);
  try {
    await run(world);
  } finally {
    restore();
  }
}

function ownerMembership() {
  return { id: "m-1", account_id: ACCOUNT, auth_user_id: OWNER_AUTH_USER, role: "owner", active: true };
}

/** The token in the link the reset email carries. */
function tokenFrom(world: World): string {
  const link = /\?reset=([A-Za-z0-9_-]+)/.exec(world.emails.at(-1)?.text || "");
  assert.ok(link, "the reset email carried no link");
  return link[1];
}

test("an owner with no admin_users row is sent a reset link", async () => {
  await withFixture({ authUsers: { [OWNER_EMAIL]: OWNER_AUTH_USER }, memberships: [ownerMembership()] }, async (world) => {
    const { status, body } = await post("/api/auth/forgot-password", { email: OWNER_EMAIL });

    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(world.emails.length, 1, "the owner was told a link was sent and none was");
    assert.equal(world.emails[0].to, OWNER_EMAIL);
    assert.equal(world.resets[0].auth_user_id, OWNER_AUTH_USER);
  });
});

test("the link sets the owner's Supabase password and signs them in", async () => {
  await withFixture({ authUsers: { [OWNER_EMAIL]: OWNER_AUTH_USER }, memberships: [ownerMembership()] }, async (world) => {
    await post("/api/auth/forgot-password", { email: OWNER_EMAIL });
    const { status, body, cookie } = await post("/api/auth/reset-password", {
      token: tokenFrom(world),
      password: "a-brand-new-password",
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.authenticated, true);
    assert.equal(body.accountId, ACCOUNT);
    assert.ok(cookie, "the reset did not sign the owner in");
    assert.equal(world.authPasswords[OWNER_AUTH_USER], "a-brand-new-password");
    assert.ok(
      !world.writes.some((write) => /UPDATE admin_users/i.test(write.text)),
      "there is no admin_users row for this owner to update",
    );
  });
});

test("a reset link works once", async () => {
  await withFixture({ authUsers: { [OWNER_EMAIL]: OWNER_AUTH_USER }, memberships: [ownerMembership()] }, async (world) => {
    await post("/api/auth/forgot-password", { email: OWNER_EMAIL });
    const token = tokenFrom(world);
    await post("/api/auth/reset-password", { token, password: "a-brand-new-password" });
    const second = await post("/api/auth/reset-password", { token, password: "another-password" });

    assert.equal(second.status, 400);
    assert.equal(second.body.error, "invalid_token");
    assert.equal(world.authPasswords[OWNER_AUTH_USER], "a-brand-new-password");
  });
});

test("the original login's reset lands in both password stores", async () => {
  // Login checks Supabase first and admin_users second, so a reset that
  // reached only admin_users left the old Supabase password still working.
  await withFixture(
    {
      authUsers: { [OWNER_EMAIL]: OWNER_AUTH_USER },
      memberships: [ownerMembership()],
      adminUsers: [{ id: LEGACY_ADMIN_ID, email: OWNER_EMAIL }],
    },
    async (world) => {
      await post("/api/auth/forgot-password", { email: OWNER_EMAIL });
      const { status } = await post("/api/auth/reset-password", {
        token: tokenFrom(world),
        password: "a-brand-new-password",
      });

      assert.equal(status, 200);
      const legacyUpdate = world.writes.find((write) => /UPDATE admin_users/i.test(write.text));
      assert.equal(legacyUpdate?.values[2], LEGACY_ADMIN_ID);
      assert.equal(world.authPasswords[OWNER_AUTH_USER], "a-brand-new-password");
    },
  );
});

test("an address that is nobody's gets the same answer and no coach reset", async () => {
  await withFixture({ authUsers: {}, memberships: [] }, async (world) => {
    const { status, body } = await post("/api/auth/forgot-password", { email: "stranger@example.test" });

    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(world.resets.length, 0);
    assert.equal(world.emails.length, 0);
  });
});

test("a portal player's address never starts a coach reset", async () => {
  // Players share the auth store with coaches. The membership is what tells
  // them apart, and a player has none.
  await withFixture({ authUsers: { "player@example.test": "5cdec1ad-9bb6-49fb-bce0-b68ea51b6d2c" }, memberships: [] }, async (world) => {
    const { status } = await post("/api/auth/forgot-password", { email: "player@example.test" });

    assert.equal(status, 200);
    assert.equal(world.resets.length, 0);
  });
});

test("a password that is too short is refused before anything changes", async () => {
  await withFixture({ authUsers: { [OWNER_EMAIL]: OWNER_AUTH_USER }, memberships: [ownerMembership()] }, async (world) => {
    await post("/api/auth/forgot-password", { email: OWNER_EMAIL });
    const { status, body } = await post("/api/auth/reset-password", { token: tokenFrom(world), password: "short" });

    assert.equal(status, 400);
    assert.equal(body.error, "weak_password");
    assert.deepEqual(world.authPasswords, {});
  });
});
