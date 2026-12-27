// The chat assistant in the corner of a business's site.
//
// A bubble that opens a small conversation: questions about the business,
// free times, and a booking once the visitor has confirmed their email with a
// code. The conversation itself is chatConversation.tsx; this is how the
// site draws it.

import { MessageCircle, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { SiteTheme } from "../../../netlify/functions/_shared/site/document.mts";
import { t } from "../../lib/i18n";
import { MAX_CHAT_MESSAGE_LENGTH, useChatConversation, withLinks, type ChatSitePage } from "./chatConversation";
import { sendChatMessage } from "./siteApi";
import { siteThemeStyle } from "./siteTheme";

export function ChatWidget({
  greeting: ownGreeting,
  theme,
  business,
  site = "",
  name,
  host,
  sitePage,
}: {
  greeting: string;
  theme: SiteTheme;
  business: string;
  /** Which of the business's websites the chat is on: "" is its main one. */
  site?: string;
  /** The business's name: the chat is its own, and says so at the top. */
  name: string;
  host?: string;
  /** The page of this site an address leads to, if it is one. */
  sitePage: (url: string) => ChatSitePage | null;
}) {
  const [open, setOpen] = useState(false);
  const { lines, draft, setDraft, sending, error, send } = useChatConversation(`clarity-chat:${business || host || ""}${site ? `/${site}` : ""}`, (session, message) =>
    sendChatMessage({ business, site, host, session, message }),
  );
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // The newest line is the one to read.
  useEffect(() => {
    if (open) log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [open, lines.length, sending]);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const greeting = ownGreeting || t("Hi! Ask me anything, or I can make a booking for you.");

  return (
    <div className="site-chat" style={siteThemeStyle(theme)}>
      {open ? (
        <section className="site-chat-panel" role="dialog" aria-label={t("Chat with us")}>
          <header className="site-chat-head">
            <strong>{name || t("Chat with us")}</strong>
            <button type="button" className="site-chat-close" aria-label={t("Close chat")} onClick={() => setOpen(false)}>
              <X size={18} />
            </button>
          </header>
          <div className="site-chat-log" ref={log} role="log" aria-live="polite">
            <p className="site-chat-line is-assistant">{greeting}</p>
            {lines.map((line, index) => (
              <p key={index} className={`site-chat-line is-${line.from}`}>
                {line.from === "assistant" ? withLinks(line.text, sitePage) : line.text}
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
              maxLength={MAX_CHAT_MESSAGE_LENGTH}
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
