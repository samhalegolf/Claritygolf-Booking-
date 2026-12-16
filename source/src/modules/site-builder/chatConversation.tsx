// One conversation with the chat assistant, as a browser tab holds it: what
// has been said, the server's token for it, and the message being typed.
//
// Shared by the bubble on a business's site (ChatWidget) and the coach's own
// preview of it (ChatAssistantPanel), which draw it differently and send it
// to different places. The server keeps the conversation itself; the tab
// keeps its token and the lines, so a reload does not lose the thread.

import { useEffect, useState } from "react";

import { t } from "../../lib/i18n";

export type ChatLine = { from: "visitor" | "assistant"; text: string };
type Kept = { session: string; lines: ChatLine[] };

export const MAX_CHAT_MESSAGE_LENGTH = 1000;

const EMPTY: Kept = { session: "", lines: [] };

function readKept(key: string): Kept {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(key) || "null") as Kept | null;
    if (kept && typeof kept.session === "string" && Array.isArray(kept.lines)) return kept;
  } catch {
    // A tab with storage switched off still chats; it just forgets on reload.
  }
  return EMPTY;
}

/** A page of the site a link in a reply leads to: its title, and how to bring it up over the chat. */
export type ChatSitePage = { title: string; open: () => void };

/**
 * A reply with its links made links. The assistant writes plain text, and an
 * address in it is written out in full. A link to a page of the site reads as
 * the page's title and opens over the chat; any other opens in a new tab, so
 * the conversation is never left behind.
 */
export function withLinks(text: string, sitePage?: (url: string) => ChatSitePage | null) {
  return text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, index) => {
    if (index % 2 === 0) return part;
    // A full stop or bracket after an address is the sentence's, not the address's.
    const url = part.replace(/[.,;:!?)\]]+$/, "");
    const page = sitePage?.(url);
    return (
      <span key={index}>
        {page ? (
          <a
            href={url}
            onClick={(event) => {
              event.preventDefault();
              page.open();
            }}
          >
            {page.title}
          </a>
        ) : (
          <a href={url} target="_blank" rel="noopener noreferrer">
            {url}
          </a>
        )}
        {part.slice(url.length)}
      </span>
    );
  });
}

export function useChatConversation(storageKey: string, deliver: (session: string, message: string) => Promise<{ session: string; reply: string }>) {
  const [kept, setKept] = useState<Kept>(() => readKept(storageKey));
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(kept));
    } catch {
      // See readKept.
    }
  }, [kept, storageKey]);

  async function send() {
    const message = draft.trim();
    if (!message || sending) return;
    setDraft("");
    setError("");
    setSending(true);
    setKept((current) => ({ ...current, lines: [...current.lines, { from: "visitor", text: message }] }));
    try {
      const answer = await deliver(kept.session, message);
      setKept((current) => ({ session: answer.session, lines: [...current.lines, { from: "assistant", text: answer.reply }] }));
    } catch (cause) {
      const code = (cause as { code?: string }).code;
      // A conversation the server has closed: the next message starts a new one.
      if (code === "chat_full") setKept((current) => ({ ...current, session: "" }));
      setError(cause instanceof Error ? cause.message : t("That did not work. Try again in a moment."));
    } finally {
      setSending(false);
    }
  }

  /** Forget this conversation: the next message starts a new one. */
  function reset() {
    setKept(EMPTY);
    setError("");
  }

  return { lines: kept.lines, draft, setDraft, sending, error, send, reset };
}
