// The chat assistant in the corner of a business's site.
//
// A bubble that opens a small conversation: questions about the business,
// free times, and a booking once the visitor has confirmed their email with a
// code. The server (netlify/functions/_shared/chat/) keeps the conversation;
// the tab keeps only its token and what has been said, so moving between
// pages or reloading does not lose the thread.

import { MessageCircle, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { SiteAssistant, SiteTheme } from "../../../netlify/functions/_shared/site/document.mts";
import { t } from "../../lib/i18n";
import { sendChatMessage } from "./siteApi";
import { siteThemeStyle } from "./siteTheme";

type Line = { from: "visitor" | "assistant"; text: string };
type Kept = { session: string; lines: Line[] };

const MAX_LENGTH = 1000;

/** A reply with its links made links. The assistant writes plain text, and an address in it is written out in full. */
function withLinks(text: string) {
  return text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, index) => {
    if (index % 2 === 0) return part;
    // A full stop or bracket after an address is the sentence's, not the address's.
    const url = part.replace(/[.,;:!?)\]]+$/, "");
    const here = url.startsWith(`${window.location.origin}/`);
    return (
      <span key={index}>
        <a href={url} {...(here ? {} : { target: "_blank", rel: "noopener noreferrer" })}>
          {url}
        </a>
        {part.slice(url.length)}
      </span>
    );
  });
}

function readKept(key: string): Kept {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(key) || "null") as Kept | null;
    if (kept && typeof kept.session === "string" && Array.isArray(kept.lines)) return kept;
  } catch {
    // A tab with storage switched off still chats; it just forgets on reload.
  }
  return { session: "", lines: [] };
}

export function ChatWidget({ assistant, theme, business, host }: { assistant: SiteAssistant; theme: SiteTheme; business: string; host?: string }) {
  const storageKey = `clarity-chat:${business || host || ""}`;
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState<Kept>(() => readKept(storageKey));
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(kept));
    } catch {
      // See readKept.
    }
  }, [kept, storageKey]);

  // The newest line is the one to read.
  useEffect(() => {
    if (open) log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [open, kept.lines.length, sending]);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  async function send() {
    const message = draft.trim();
    if (!message || sending) return;
    setDraft("");
    setError("");
    setSending(true);
    setKept((current) => ({ ...current, lines: [...current.lines, { from: "visitor", text: message }] }));
    try {
      const answer = await sendChatMessage({ business, host, session: kept.session, message });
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

  const greeting = assistant.greeting || t("Hi! Ask me anything about lessons, or I can book one for you.");

  return (
    <div className="site-chat" style={siteThemeStyle(theme)}>
      {open ? (
        <section className="site-chat-panel" role="dialog" aria-label={t("Chat with us")}>
          <header className="site-chat-head">
            <strong>{t("Chat with us")}</strong>
            <button type="button" className="site-chat-close" aria-label={t("Close chat")} onClick={() => setOpen(false)}>
              <X size={18} />
            </button>
          </header>
          <div className="site-chat-log" ref={log} role="log" aria-live="polite">
            <p className="site-chat-line is-assistant">{greeting}</p>
            {kept.lines.map((line, index) => (
              <p key={index} className={`site-chat-line is-${line.from}`}>
                {line.from === "assistant" ? withLinks(line.text) : line.text}
              </p>
            ))}
            {sending ? <p className="site-chat-line is-assistant is-waiting">{t("Writing a reply…")}</p> : null}
            {error ? (
              <p className="site-chat-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <form
            className="site-chat-form"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={input}
              value={draft}
              rows={1}
              maxLength={MAX_LENGTH}
              placeholder={t("Type a message")}
              aria-label={t("Type a message")}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <button type="submit" className="site-chat-send" aria-label={t("Send")} disabled={!draft.trim() || sending}>
              <Send size={18} />
            </button>
          </form>
          <p className="site-chat-note">{t("Answers are written by AI and can be wrong.")}</p>
        </section>
      ) : (
        <button type="button" className="site-chat-bubble" aria-label={t("Chat with us")} onClick={() => setOpen(true)}>
          <MessageCircle size={26} />
        </button>
      )}
    </div>
  );
}
