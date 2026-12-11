import assert from "node:assert/strict";
import test from "node:test";

import { ApiError } from "../public-api/http.mts";
import type { ApiPrincipal, ApiScope } from "../public-api/keys.mts";
import {
  CONNECTOR_SCOPES,
  OAuthError,
  cleanClientRegistration,
  cleanRedirectUri,
  looksLikeAccessToken,
  pkceChallenge,
  redirectUriAllowed,
  redirectWith,
} from "../public-api/oauth.mts";
import { handleMcpRequest, PROTOCOL_VERSIONS, type McpDeps } from "./mcp.mts";
import { instantToLocal, localToInstant } from "./time.mts";
import { ASSISTANT_TOOLS, toolsFor, type RouteCall } from "./tools.mts";

// ---------------------------------------------------------------------------
// Time: the part of a spoken booking that goes wrong
// ---------------------------------------------------------------------------

test("a plain local time is read on the business's clock, in summer and winter", () => {
  // Auckland is UTC+13 in December and UTC+12 in June.
  assert.equal(localToInstant("2026-12-17T10:00", "Pacific/Auckland"), "2026-12-16T21:00:00.000Z");
  assert.equal(localToInstant("2026-06-17T10:00", "Pacific/Auckland"), "2026-06-16T22:00:00.000Z");
  assert.equal(localToInstant("2026-12-17", "Pacific/Auckland"), "2026-12-16T11:00:00.000Z");
  assert.equal(localToInstant("2026-12-17 9:30", "America/New_York"), "2026-12-17T14:30:00.000Z");
});

test("a time that brings its own offset is taken at its word", () => {
  assert.equal(localToInstant("2026-12-17T10:00:00+13:00", "UTC"), "2026-12-16T21:00:00.000Z");
  assert.equal(localToInstant("2026-12-16T21:00:00Z", "Pacific/Auckland"), "2026-12-16T21:00:00.000Z");
});

test("nonsense is refused rather than guessed at", () => {
  for (const bad of ["", "Thursday at ten", "2026-02-30T10:00", "2026-13-01", "2026-12-17T25:00", "17/12/2026"]) {
    assert.throws(() => localToInstant(bad, "Pacific/Auckland"), undefined, bad);
  }
});

test("an instant comes back with its weekday spelled out", () => {
  assert.deepEqual(instantToLocal("2026-12-16T21:00:00.000Z", "Pacific/Auckland"), {
    date: "2026-12-17",
    time: "10:00",
    weekday: "Thursday",
    spoken: "Thursday 17 December 2026, 10:00 am",
  });
  assert.equal(instantToLocal("2026-12-16T11:00:00.000Z", "Pacific/Auckland").spoken, "Thursday 17 December 2026, 12:00 am");
  assert.equal(instantToLocal("2026-12-17T00:30:00.000Z", "Pacific/Auckland").spoken, "Thursday 17 December 2026, 1:30 pm");
});

// ---------------------------------------------------------------------------
// Connecting an app
// ---------------------------------------------------------------------------

test("an app may only be sent back to https, or to this computer", () => {
  assert.equal(cleanRedirectUri("https://claude.ai/api/mcp/auth_callback"), "https://claude.ai/api/mcp/auth_callback");
  assert.equal(cleanRedirectUri("http://localhost:3118/callback"), "http://localhost:3118/callback");
  assert.equal(cleanRedirectUri("http://127.0.0.1/callback"), "http://127.0.0.1/callback");
  for (const bad of ["http://evil.example/cb", "javascript:alert(1)", "myapp://cb", "https://a.example/cb#frag", "https://user:pw@a.example/cb", "", 42]) {
    assert.equal(cleanRedirectUri(bad), "", String(bad));
  }
});

test("the return address must be one the app registered; only a local port may differ", () => {
  const registered = ["https://claude.ai/api/mcp/auth_callback", "http://localhost/callback"];
  assert.equal(redirectUriAllowed(registered, "https://claude.ai/api/mcp/auth_callback"), true);
  assert.equal(redirectUriAllowed(registered, "http://localhost:51234/callback"), true);
  assert.equal(redirectUriAllowed(registered, "http://localhost:51234/other"), false);
  assert.equal(redirectUriAllowed(registered, "http://127.0.0.1:51234/callback"), false);
  assert.equal(redirectUriAllowed(registered, "https://claude.ai/api/mcp/auth_callback/x"), false);
  assert.equal(redirectUriAllowed(registered, "https://claude.ai.evil.example/api/mcp/auth_callback"), false);
  assert.equal(redirectUriAllowed(["https://a.example/cb"], "https://a.example:8443/cb"), false);
});

test("a registration is checked, and its name cannot dress itself up", () => {
  const clean = cleanClientRegistration({
    client_name: "  Claude <b>by</b>\nAnthropic https://x.test  ",
    redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback"],
  });
  assert.equal(clean.name, "Claude b by b Anthropic https x.test");
  assert.deepEqual(clean.redirectUris, ["https://claude.ai/api/mcp/auth_callback"]);
  assert.equal(cleanClientRegistration({ redirect_uris: ["https://a.example/cb"] }).name, "An app");
  assert.throws(() => cleanClientRegistration({ client_name: "x" }), OAuthError);
  assert.throws(() => cleanClientRegistration({ redirect_uris: ["http://evil.example/cb"] }), OAuthError);
  assert.throws(() => cleanClientRegistration({ redirect_uris: Array(11).fill("https://a.example/cb") }), OAuthError);
});

test("PKCE S256 matches the RFC 7636 example", () => {
  assert.equal(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("the answer is added to the return address without disturbing it", () => {
  assert.equal(
    redirectWith("https://a.example/cb?keep=1", { code: "abc", state: "s 1", empty: "" }),
    "https://a.example/cb?keep=1&code=abc&state=s+1",
  );
});

test("a connected assistant can book, and can never touch billing", () => {
  assert.ok(CONNECTOR_SCOPES.includes("bookings:coach"));
  for (const scope of CONNECTOR_SCOPES) assert.doesNotMatch(scope, /^(invoices|sales|passes|webhooks|events):/, scope);
  assert.equal(looksLikeAccessToken("cat_" + "a".repeat(43)), true);
  assert.equal(looksLikeAccessToken("ck_live_" + "a".repeat(32)), false);
});

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

const ZONE = "Pacific/Auckland";
const booking = (over: Record<string, unknown> = {}) => ({
  id: "appt-1",
  status: "booked",
  start: "2099-12-17T10:00:00+13:00",
  timezone: ZONE,
  duration_minutes: 60,
  client: { id: "p1", name: "Alex Smith", phone: "021", email: "" },
  service: { id: "lesson-60", name: "1 Hour Golf Lesson" },
  coach: { id: "c1", name: "Sam" },
  location: { id: "l1", name: "The Range" },
  notes: "",
  ...over,
});

/** A stand-in for the API's routes that records what a tool asked for. */
function fakeRoutes(answers: Record<string, (options: any) => unknown>) {
  const calls: Array<{ method: string; path: string; query?: any; body?: any }> = [];
  const call: RouteCall = async (method, path, options = {}) => {
    calls.push({ method, path, ...options });
    if (path === "/me") return { name: "Sam Hale Golf", timezone: ZONE, livemode: true };
    const answer = answers[`${method} ${path}`];
    if (!answer) throw new Error(`unexpected route ${method} ${path}`);
    return answer(options);
  };
  return { call, calls };
}

const tool = (name: string) => ASSISTANT_TOOLS.find((entry) => entry.name === name)!;

test("every tool describes itself and says what it needs", () => {
  const names = new Set<string>();
  for (const entry of ASSISTANT_TOOLS) {
    assert.match(entry.name, /^[a-z_]{3,40}$/);
    assert.ok(!names.has(entry.name), entry.name);
    names.add(entry.name);
    assert.ok(entry.description.length > 40, entry.name);
    assert.equal((entry.inputSchema as any).type, "object");
    assert.equal((entry.inputSchema as any).additionalProperties, false);
    for (const key of (entry.inputSchema as any).required) assert.ok((entry.inputSchema as any).properties[key], `${entry.name}.${key}`);
    assert.ok(entry.scopes.length, entry.name);
  }
  // Anything that changes the calendar says so, and tells the assistant to check first.
  for (const name of ["book_lesson", "move_booking", "cancel_booking"]) {
    assert.equal(tool(name).annotations.readOnlyHint, false);
    assert.match(tool(name).description, /say back/i);
    assert.match(tool(name).description, /wait for/i);
  }
  assert.equal(tool("cancel_booking").annotations.destructiveHint, true);
});

test("a connection is offered only the tools its permissions cover", () => {
  const names = (scopes: ApiScope[]) => toolsFor(new Set(scopes)).map((entry) => entry.name);
  assert.equal(toolsFor(new Set(CONNECTOR_SCOPES)).length, ASSISTANT_TOOLS.length);
  assert.deepEqual(names(["bookings:read", "catalog:read"]), ["business_info", "list_lesson_types", "list_bookings"]);
  assert.deepEqual(names(["bookings:write"]), ["cancel_booking"], "booking as the coach needs bookings:coach as well");
  assert.deepEqual(names([]), []);
});

test("book_lesson books as the coach, in the business's time", async () => {
  const { call, calls } = fakeRoutes({ "POST /bookings": () => booking() });
  const result: any = await tool("book_lesson").run(
    { lesson_type_id: "lesson-60", start: "2099-12-17T10:00", client_id: "p1", notes: "Driver" },
    { call },
  );
  const sent = calls.find((entry) => entry.path === "/bookings")!.body;
  assert.equal(sent.as_coach, true);
  assert.equal(sent.start, "2099-12-16T21:00:00.000Z");
  assert.equal(sent.client_id, "p1");
  assert.equal(sent.client, undefined);
  assert.equal(sent.notify_client, true);
  assert.equal(sent.allow_outside_hours, false);
  assert.equal(sent.handedness, undefined, "never guessed");
  assert.equal(result.booked, true);
  assert.equal(result.when, "Thursday 17 December 2099, 10:00 am");
  assert.equal(result.start, "2099-12-17T10:00");
});

test("book_lesson takes a new client by name alone", async () => {
  const { call, calls } = fakeRoutes({ "POST /bookings": () => booking() });
  await tool("book_lesson").run(
    { lesson_type_id: "lesson-60", start: "2099-12-17T10:00", client_name: "Priya de Silva", client_phone: "021 555", notify_client: false, handedness: "left" },
    { call },
  );
  const sent = calls.find((entry) => entry.path === "/bookings")!.body;
  assert.deepEqual(sent.client, { first_name: "Priya", last_name: "de Silva", phone: "021 555", email: "" });
  assert.equal(sent.notify_client, false);
  assert.equal(sent.handedness, "left");
});

test("book_lesson refuses what it cannot be sure of, before anything is sent", async () => {
  const { call, calls } = fakeRoutes({});
  const run = (args: Record<string, unknown>) => tool("book_lesson").run(args, { call });
  await assert.rejects(run({ start: "2099-12-17T10:00", client_id: "p1" }), /lesson_type_id/);
  await assert.rejects(run({ lesson_type_id: "lesson-60", start: "2099-12-17T10:00" }), /client_id.*client_name/);
  await assert.rejects(run({ lesson_type_id: "lesson-60", start: "next Thursday", client_id: "p1" }), /start/);
  await assert.rejects(run({ lesson_type_id: "lesson-60", start: "2020-01-06T10:00", client_id: "p1" }), /Monday 6 January 2020.*in the past/);
  assert.equal(calls.filter((entry) => entry.method !== "GET").length, 0);
});

test("a clash comes back as what to do next", async () => {
  const conflict = (code: string) => () => {
    throw new ApiError("conflict_error", code, "That time is no longer available.");
  };
  const args = { lesson_type_id: "lesson-60", start: "2099-12-17T10:00", client_id: "p1" };
  await assert.rejects(tool("book_lesson").run(args, { call: fakeRoutes({ "POST /bookings": conflict("outside_availability") }).call }), /outside the open hours.*allow_outside_hours/);
  await assert.rejects(tool("book_lesson").run(args, { call: fakeRoutes({ "POST /bookings": conflict("coach_busy") }).call }), /already taken.*find_free_times/);
  await assert.rejects(tool("book_lesson").run(args, { call: fakeRoutes({ "POST /bookings": conflict("resource_full") }).call }), /No bay or room/);
  await assert.rejects(
    tool("move_booking").run({ booking_id: "appt-1", start: "2099-12-17T10:00" }, { call: fakeRoutes({ "POST /bookings/appt-1/reschedule": conflict("outside_availability") }).call }),
    /outside the open hours/,
  );
});

test("find_free_times is a few lines a day, never a list of slots", async () => {
  const slot = (start: string) => ({ start, timezone: ZONE });
  const { call, calls } = fakeRoutes({
    "GET /availability": () => ({
      data: [slot("2099-12-17T09:00:00+13:00"), slot("2099-12-17T09:15:00+13:00"), slot("2099-12-17T09:15:00+13:00"), slot("2099-12-18T14:00:00+13:00")],
    }),
  });
  const result: any = await tool("find_free_times").run({ lesson_type_id: "lesson-60", from: "2099-12-17", days: 2 }, { call });
  assert.deepEqual(result.free, [
    { date: "2099-12-17", weekday: "Thursday", times: ["09:00", "09:15"] },
    { date: "2099-12-18", weekday: "Friday", times: ["14:00"] },
  ]);
  const query = calls.find((entry) => entry.path === "/availability")!.query;
  assert.equal(query.as_coach, "true");
  assert.equal(query.start, "2099-12-16T11:00:00.000Z");
  assert.equal(query.end, "2099-12-18T11:00:00.000Z");
});

test("find_clients falls back to parts of a misheard name", async () => {
  const people: Record<string, any[]> = { smith: [{ id: "p1", name: "Alex Smith", phone: "", email: "" }] };
  const { call, calls } = fakeRoutes({ "GET /clients": ({ query }: any) => ({ data: people[String(query.q || "").toLowerCase()] || [] }) });
  const result: any = await tool("find_clients").run({ name: "Alec Smith" }, { call });
  assert.equal(result.match, "partial");
  assert.equal(result.clients[0].client_id, "p1");
  assert.deepEqual(calls.filter((entry) => entry.path === "/clients").map((entry) => entry.query.q), ["Alec Smith", "Alec", "Smith"]);
  assert.equal(((await tool("find_clients").run({ name: "Zed" }, { call })) as any).match, "none");
  await assert.rejects(tool("find_clients").run({}, { call }), /name.*phone/);
});

test("save_client sends only what was said", async () => {
  const { call, calls } = fakeRoutes({ "PATCH /clients/p1": () => ({ id: "p1", name: "Alex Smith", phone: "021", email: "" }) });
  await tool("save_client").run({ client_id: "p1", phone: "021" }, { call });
  assert.deepEqual(calls[0].body, { phone: "021" });
  await assert.rejects(tool("save_client").run({ phone: "021" }, { call }), /needs a 'name'/);
  await assert.rejects(tool("save_client").run({ client_id: "p1" }, { call }), /at least one/);
});

// ---------------------------------------------------------------------------
// The envelope
// ---------------------------------------------------------------------------

const principal = (scopes: ApiScope[] = CONNECTOR_SCOPES): ApiPrincipal => ({ keyId: "key_1", accountId: "acct", mode: "live", scopes: new Set(scopes) });

function deps(over: Partial<McpDeps> = {}): McpDeps {
  return {
    authenticate: async (token) => (token === "good" ? principal() : null),
    rateLimit: async () => ({ allowed: true, retryAfter: 1 }),
    routeCaller: () => fakeRoutes({ "POST /bookings/appt-1/cancel": () => booking({ status: "cancelled" }) }).call,
    ...over,
  };
}

const post = (body: unknown, token = "good") =>
  new Request("https://clarity.test/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("no token, or a dead one, is a 401 that says where to sign in", async () => {
  for (const request of [post({}, ""), post({}, "revoked"), new Request("https://clarity.test/api/mcp")]) {
    const response = await handleMcpRequest(request, null, deps());
    assert.equal(response.status, 401);
    assert.match(
      response.headers.get("www-authenticate") || "",
      /^Bearer resource_metadata="https:\/\/clarity\.test\/\.well-known\/oauth-protected-resource"/,
    );
  }
});

test("initialize agrees a version and hands over the instructions", async () => {
  const init = (protocolVersion: string) => ({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion, capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  const known = await (await handleMcpRequest(post(init("2025-03-26")), null, deps())).json();
  assert.equal(known.result.protocolVersion, "2025-03-26");
  assert.deepEqual(known.result.capabilities, { tools: { listChanged: false } });
  assert.match(known.result.instructions, /say back/);
  const unknown = await (await handleMcpRequest(post(init("1999-01-01")), null, deps())).json();
  assert.equal(unknown.result.protocolVersion, PROTOCOL_VERSIONS[0]);
});

test("notifications are heard and not answered; a GET stream is refused", async () => {
  const heard = await handleMcpRequest(post({ jsonrpc: "2.0", method: "notifications/initialized" }), null, deps());
  assert.equal(heard.status, 202);
  assert.equal(await heard.text(), "");
  const stream = await handleMcpRequest(new Request("https://clarity.test/api/mcp", { headers: { authorization: "Bearer good" } }), null, deps());
  assert.equal(stream.status, 405);
  assert.equal(stream.headers.get("allow"), "POST, OPTIONS");
});

test("tools/list and tools/call follow the connection's permissions", async () => {
  const readOnly = deps({ authenticate: async () => principal(["bookings:read", "catalog:read"]) });
  const list = await (await handleMcpRequest(post({ jsonrpc: "2.0", id: 2, method: "tools/list" }), null, readOnly)).json();
  assert.deepEqual(list.result.tools.map((entry: any) => entry.name), ["business_info", "list_lesson_types", "list_bookings"]);
  assert.equal(list.result.tools[0].annotations.readOnlyHint, true);
  const refused = await (await handleMcpRequest(post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "cancel_booking", arguments: { booking_id: "appt-1" } } }), null, readOnly)).json();
  assert.equal(refused.error.code, -32602);

  const done = await (await handleMcpRequest(post({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "cancel_booking", arguments: { booking_id: "appt-1" } } }), null, deps())).json();
  assert.equal(done.result.isError, undefined);
  assert.equal(JSON.parse(done.result.content[0].text).cancelled, true);
});

test("a tool that fails answers in words, and never leaks a server error", async () => {
  const call = (args: unknown, routeCaller: McpDeps["routeCaller"]) =>
    handleMcpRequest(post({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "cancel_booking", arguments: args } }), null, deps({ routeCaller }))
      .then((response) => response.json());
  const missingArg = await call({}, () => fakeRoutes({}).call);
  assert.equal(missingArg.result.isError, true);
  assert.match(missingArg.result.content[0].text, /booking_id/);
  const notFound = await call({ booking_id: "x" }, () => async () => {
    throw new ApiError("not_found_error", "resource_missing", "No booking with id 'x'.");
  });
  assert.equal(notFound.result.content[0].text, "No booking with id 'x'.");
  const broken = await call({ booking_id: "x" }, () => async () => {
    throw new Error("connection string postgres://secret");
  });
  assert.equal(broken.result.isError, true);
  assert.doesNotMatch(broken.result.content[0].text, /secret/);
  assert.match(broken.result.content[0].text, /Nothing was changed/);
});

test("bad envelopes get JSON-RPC's own errors; too many requests get a 429", async () => {
  assert.equal((await (await handleMcpRequest(post("{nope"), null, deps())).json()).error.code, -32700);
  assert.equal((await (await handleMcpRequest(post({ id: 1, method: "ping" }), null, deps())).json()).error.code, -32600);
  assert.equal((await (await handleMcpRequest(post({ jsonrpc: "2.0", id: 1, method: "resources/list" }), null, deps())).json()).error.code, -32601);
  assert.deepEqual((await (await handleMcpRequest(post({ jsonrpc: "2.0", id: 9, method: "ping" }), null, deps())).json()).result, {});
  const limited = await handleMcpRequest(post({ jsonrpc: "2.0", id: 1, method: "ping" }), null, deps({ rateLimit: async () => ({ allowed: false, retryAfter: 7 }) }));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "7");
});
