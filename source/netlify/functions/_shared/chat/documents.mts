/**
 * A business's private reading for its website chat: the words of a book or
 * a handout its coach has uploaded (Settings › Website › Chat assistant).
 *
 * Only the words are kept. Nothing here is ever sent to a browser except the
 * list of titles, to the coach who uploaded them; the chat reads the words on
 * the server and answers in its own (reading.mts, tools.mts).
 */
import { randomBytes } from "node:crypto";

import { getDatabase } from "../database.mts";
import { cleanSiteHref } from "../site/document.mts";

const db = () => getDatabase();

export const MAX_CHAT_DOCUMENTS = 5;
/** About a 250,000 word book. */
export const MAX_CHAT_DOCUMENT_CHARACTERS = 1_500_000;

export type ChatDocument = { id: string; title: string; link: string; characters: number; createdAt: string };

export class ChatDocumentError extends Error {}

const fromRow = (row: any): ChatDocument => ({
  id: String(row.id),
  title: String(row.title || ""),
  link: String(row.link || ""),
  characters: Number(row.characters || 0),
  createdAt: new Date(row.created_at).toISOString(),
});

/** What the coach sees: the titles, never the words. */
export async function listChatDocuments(accountId: string): Promise<ChatDocument[]> {
  const rows = await db().sql`
    SELECT id, title, link, characters, created_at FROM chat_documents
    WHERE account_id = ${accountId}
    ORDER BY created_at, id
  `;
  return rows.map(fromRow);
}

/** What the chat reads. */
export async function readChatDocuments(accountId: string): Promise<Array<{ title: string; link: string; body: string }>> {
  const rows = await db().sql`
    SELECT title, link, body FROM chat_documents
    WHERE account_id = ${accountId}
    ORDER BY created_at, id
  `;
  return rows.map((row: any) => ({ title: String(row.title || ""), link: String(row.link || ""), body: String(row.body || "") }));
}

export async function addChatDocument(accountId: string, input: { title: unknown; link: unknown; text: unknown }): Promise<ChatDocument> {
  const title = typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim().slice(0, 160) : "";
  // Control characters out (a NUL is refused by the database), line ends kept.
  const body = typeof input.text === "string" ? input.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim() : "";
  if (!title) throw new ChatDocumentError("Give it a title, so the assistant can say where an answer came from.");
  if (!body) throw new ChatDocumentError("No words were found in that file.");
  if (body.length > MAX_CHAT_DOCUMENT_CHARACTERS) throw new ChatDocumentError("That is too long to add. Split it into parts and add them one at a time.");
  const link = /^page:|^#/.test(String(input.link || "")) ? "" : cleanSiteHref(input.link);
  if ((await listChatDocuments(accountId)).length >= MAX_CHAT_DOCUMENTS) {
    throw new ChatDocumentError(`The assistant can hold ${MAX_CHAT_DOCUMENTS} documents. Remove one to add another.`);
  }
  const id = `cdoc_${randomBytes(12).toString("hex")}`;
  const rows = await db().sql`
    INSERT INTO chat_documents (id, account_id, title, link, body, characters)
    VALUES (${id}, ${accountId}, ${title}, ${link}, ${body}, ${body.length})
    RETURNING id, title, link, characters, created_at
  `;
  return fromRow(rows[0]);
}

export async function deleteChatDocument(accountId: string, id: string): Promise<boolean> {
  const rows = await db().sql`DELETE FROM chat_documents WHERE account_id = ${accountId} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}
