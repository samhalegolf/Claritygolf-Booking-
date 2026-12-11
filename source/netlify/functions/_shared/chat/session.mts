/**
 * A chat's memory: one conversation in one visitor's browser.
 *
 * The browser holds a random token and nothing else. The row it names holds
 * the conversation, the email the visitor has proved is theirs, and what the
 * chat has booked. Proof is a six-digit code sent to the address and typed
 * back: enough to stop a booking being made under someone else's email,
 * without asking a first-time customer to make an account.
 *
 * Also here: the ceilings that keep a public, free-to-type-into chat from
 * being a way to spend the business's money or send its email to strangers.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

import { getDatabase } from "../database.mts";
import type { ChatBooking, CodeCheckResult } from "./tools.mts";

const db = () => getDatabase();

/** A conversation is dropped this long after its last message. */
export const SESSION_IDLE_HOURS = 12;
/** Messages a visitor may send in one conversation before being asked to start again. */
export const MAX_MESSAGES_PER_CHAT = 40;
export const CODE_MINUTES = 10;
export const MAX_CODE_ATTEMPTS = 5;
/** Codes one conversation may ask for, and one address may be sent in an hour. */
export const MAX_CODES_PER_CHAT = 3;
export const MAX_CODES_PER_EMAIL_PER_HOUR = 3;

export type ChatSession = {
  id: string;
  accountId: string;
  messages: unknown[];
  messageCount: number;
  verifiedEmail: string;
  bookings: ChatBooking[];
  codesSent: number;
};

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function parse(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function fromRow(row: any): ChatSession {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    messages: parse(row.messages),
    messageCount: Number(row.message_count || 0),
    verifiedEmail: String(row.verified_email || ""),
    bookings: parse(row.bookings),
    codesSent: Number(row.codes_sent || 0),
  };
}

/** A new conversation, and the token the browser keeps for it. Old ones are swept as new ones start. */
export async function createSession(accountId: string): Promise<{ session: ChatSession; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const id = `chat_${randomBytes(12).toString("hex")}`;
  await db().sql`DELETE FROM chat_sessions WHERE updated_at < NOW() - INTERVAL '7 days'`;
  const rows = await db().sql`
    INSERT INTO chat_sessions (id, token_hash, account_id)
    VALUES (${id}, ${sha(token)}, ${accountId})
    RETURNING *
  `;
  return { session: fromRow(rows[0]), token };
}

/** The conversation a token names, if it belongs to this business and is still going. */
export async function readSession(token: string, accountId: string): Promise<ChatSession | null> {
  if (!token) return null;
  const rows = await db().sql`
    SELECT * FROM chat_sessions
    WHERE token_hash = ${sha(token)}
      AND account_id = ${accountId}
      AND updated_at > NOW() - make_interval(hours => ${SESSION_IDLE_HOURS})
    LIMIT 1
  `;
  return rows[0] ? fromRow(rows[0]) : null;
}

/**
 * Take the conversation for one message. False when a message is still being
 * answered: two at once would each write the conversation over the other's.
 */
export async function claimSession(id: string): Promise<boolean> {
  const rows = await db().sql`
    UPDATE chat_sessions
    SET busy_until = NOW() + INTERVAL '90 seconds'
    WHERE id = ${id} AND (busy_until IS NULL OR busy_until < NOW())
    RETURNING id
  `;
  return rows.length > 0;
}

export async function releaseSession(id: string) {
  await db().sql`UPDATE chat_sessions SET busy_until = NULL WHERE id = ${id}`;
}

/** The conversation after a message was answered. */
export async function saveConversation(id: string, messages: unknown[]) {
  await db().sql`
    UPDATE chat_sessions
    SET messages = ${JSON.stringify(messages)}::jsonb,
        message_count = message_count + 1,
        busy_until = NULL,
        updated_at = NOW()
    WHERE id = ${id}
  `;
}

export async function saveBookings(id: string, bookings: ChatBooking[]) {
  await db().sql`UPDATE chat_sessions SET bookings = ${JSON.stringify(bookings)}::jsonb, updated_at = NOW() WHERE id = ${id}`;
}

/** A signed-in player has nothing to prove: their account's email is theirs. */
export async function markVerified(id: string, email: string) {
  await db().sql`
    UPDATE chat_sessions
    SET verified_email = ${email}, verified_at = NOW(), code_hash = NULL, code_expires_at = NULL
    WHERE id = ${id}
  `;
}

// ---------------------------------------------------------------------------
// The emailed code
// ---------------------------------------------------------------------------

const codeHash = (sessionId: string, code: string) => sha(`${sessionId}:${code}`);

/**
 * A new code for this address, or null when no more may be sent: this
 * conversation has asked for its share, or the address has been sent its
 * share this hour by any conversation. The second is what stops the chat
 * being used to fill a stranger's inbox.
 */
export async function issueCode(session: ChatSession, email: string): Promise<string | null> {
  if (session.codesSent >= MAX_CODES_PER_CHAT) return null;
  const [recent] = await db().sql`
    SELECT COUNT(*)::int AS sent FROM chat_sessions
    WHERE lower(code_email) = ${email.toLowerCase()} AND code_sent_at > NOW() - INTERVAL '1 hour'
  `;
  if (Number(recent?.sent || 0) >= MAX_CODES_PER_EMAIL_PER_HOUR) return null;
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db().sql`
    UPDATE chat_sessions
    SET code_hash = ${codeHash(session.id, code)},
        code_email = ${email},
        code_expires_at = NOW() + make_interval(mins => ${CODE_MINUTES}),
        code_attempts = 0,
        codes_sent = codes_sent + 1,
        code_sent_at = NOW()
    WHERE id = ${session.id}
  `;
  session.codesSent += 1;
  return code;
}

/** Check a typed code. Right: the address is the visitor's for the rest of the conversation. */
export async function redeemCode(session: ChatSession, code: string): Promise<CodeCheckResult> {
  const [row] = await db().sql`
    SELECT code_hash, code_email, code_attempts, (code_expires_at > NOW()) AS live
    FROM chat_sessions WHERE id = ${session.id}
  `;
  if (!row?.code_hash) return { ok: false, reason: "no_code" };
  if (!row.live) return { ok: false, reason: "expired" };
  if (Number(row.code_attempts || 0) >= MAX_CODE_ATTEMPTS) return { ok: false, reason: "too_many" };
  const given = Buffer.from(codeHash(session.id, code));
  const wanted = Buffer.from(String(row.code_hash));
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    await db().sql`UPDATE chat_sessions SET code_attempts = code_attempts + 1 WHERE id = ${session.id}`;
    return { ok: false, reason: "wrong" };
  }
  const email = String(row.code_email || "");
  await markVerified(session.id, email);
  session.verifiedEmail = email;
  return { ok: true, email };
}

// ---------------------------------------------------------------------------
// What a business's chat has used today
// ---------------------------------------------------------------------------

/** Count one message against the business's day. False once the day's ceiling is passed. */
export async function countMessage(accountId: string, dailyLimit: number): Promise<boolean> {
  const rows = await db().sql`
    INSERT INTO chat_usage (account_id, day, messages)
    VALUES (${accountId}, CURRENT_DATE, 1)
    ON CONFLICT (account_id, day) DO UPDATE SET messages = chat_usage.messages + 1
    RETURNING messages
  `;
  return Number(rows[0]?.messages || 1) <= dailyLimit;
}

export async function recordTokens(accountId: string, inputTokens: number, outputTokens: number) {
  await db().sql`
    UPDATE chat_usage
    SET input_tokens = input_tokens + ${inputTokens}, output_tokens = output_tokens + ${outputTokens}
    WHERE account_id = ${accountId} AND day = CURRENT_DATE
  `;
}
