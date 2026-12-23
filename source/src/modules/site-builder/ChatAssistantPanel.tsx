// Settings › Chat assistant: the chat bubble on the business's website.
//
// On the left, what the coach decides: whether the site shows it, how it
// says hello, what it should know, and what it may read. On the right, the
// assistant itself, to try. The try-out answers from what is typed on the
// left whether or not it has been saved, and works with the bubble switched
// off, so a coach can get it right before a customer ever sees it.
//
// A tab of its own rather than a panel of the website editor: nothing here is
// designed or published with a page. Save is the whole of it.

import { RotateCcw, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { ChatAssistant } from "../../../netlify/functions/_shared/chat/settings.mts";
import { activeTerminology } from "../../lib/activeMarket";
import { t } from "../../lib/i18n";
import { Loading } from "../shared/Loading";
import { AssistantReading } from "./AssistantReading";
import { MAX_CHAT_MESSAGE_LENGTH, useChatConversation, withLinks } from "./chatConversation";
import { TextArea, TextInput, ToggleInput } from "./fields";
import { fetchAssistant, saveAssistant, sendChatPreview, type AssistantDocument } from "./siteApi";

import "./site-builder.css";
import "./chat-assistant.css";

const STOCK_GREETING = () => t("Hi! Ask me anything, or I can make a booking for you.");

function TryIt({ assistant }: { assistant: ChatAssistant }) {
  // The notes as they are on screen now, without restarting the conversation each time a letter is typed.
  const notes = useRef(assistant.notes);
  notes.current = assistant.notes;
  const { lines, draft, setDraft, sending, error, send, reset } = useChatConversation("clarity-chat-preview", (session, message) =>
    sendChatPreview({ session, message, notes: notes.current }),
  );
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [lines.length, sending]);

  return (
    <section className="chat-try" aria-label={t("Try it")}>
      <header className="chat-try-head">
        <strong>{t("Try it")}</strong>
        <button type="button" className="outline-button" onClick={reset} disabled={sending || !lines.length}>
          <RotateCcw size={14} />
          {t("Start again")}
        </button>
      </header>
      <div className="chat-try-log" ref={log} role="log" aria-live="polite">
        <p className="chat-try-line is-assistant">{assistant.greeting || STOCK_GREETING()}</p>
        {lines.map((line, index) => (
          <p key={index} className={`chat-try-line is-${line.from}`}>
            {line.from === "assistant" ? withLinks(line.text) : line.text}
          </p>
        ))}
        {sending ? <p className="chat-try-line is-assistant is-waiting">{t("Writing a reply…")}</p> : null}
        {error ? (
          <p className="chat-try-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <form
        className="chat-try-form"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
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
        <button type="submit" className="primary-button" aria-label={t("Send")} disabled={!draft.trim() || sending}>
          <Send size={16} />
        </button>
      </form>
      <p className="site-field-help">
        {t("This is the real assistant, answering from what is on the left, saved or not. A {serviceSingular} you book, move or cancel here is real, and so are its emails.", { serviceSingular: activeTerminology().serviceSingular.toLowerCase() })}
      </p>
    </section>
  );
}

export default function ChatAssistantPanel({ onToast }: { onToast: (message: string) => void }) {
  const [saved, setSaved] = useState<ChatAssistant | null>(null);
  const [draft, setDraft] = useState<ChatAssistant | null>(null);
  const [documents, setDocuments] = useState<AssistantDocument[]>([]);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    fetchAssistant()
      .then((state) => {
        if (!live) return;
        setSaved(state.assistant);
        setDraft(state.assistant);
        setDocuments(state.documents);
      })
      .catch((error) => live && setLoadError(error instanceof Error ? error.message : t("That did not work. Try again in a moment.")));
    return () => {
      live = false;
    };
  }, []);

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const assistant = await saveAssistant(draft);
      setSaved(assistant);
      setDraft(assistant);
      onToast(t("Saved"));
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("That did not work. Try again in a moment."));
    } finally {
      setSaving(false);
    }
  }

  const changed = Boolean(draft && saved && JSON.stringify(draft) !== JSON.stringify(saved));

  return (
    <article className="data-card settings-section settings-chat integration-panel chat-assistant">
      <header className="integration-header">
        <div>
          <span>{t("Website")}</span>
          <h2>{t("Chat assistant")}</h2>
          <p>
            {t("A chat bubble in the corner of every page. It answers questions about your {servicePlural} and prices, shows free times, and books, moves and cancels {servicePlural}. A visitor confirms their email with a code first.", { servicePlural: activeTerminology().servicePlural.toLowerCase() })}
          </p>
        </div>
      </header>
      <div className="integration-body">
        {loadError ? (
          <div className="integration-error">
            <strong>{t("Something went wrong")}</strong>
            {loadError}
          </div>
        ) : !draft ? (
          <Loading what={t("your chat assistant")} />
        ) : (
          <div className="chat-assistant-columns">
            <div className="chat-assistant-settings">
              <ToggleInput label={t("Show the chat assistant on the site")} checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} />
              <TextInput label={t("Greeting")} value={draft.greeting} maxLength={300} placeholder={STOCK_GREETING()} onChange={(greeting) => setDraft({ ...draft, greeting })} />
              <TextArea
                label={t("What it should know")}
                value={draft.notes}
                rows={14}
                maxLength={4000}
                help={t("Anything a customer might ask that is not in your {serviceSingular} types: parking, what to bring, your cancellation policy.", { serviceSingular: activeTerminology().serviceSingular.toLowerCase() })}
                onChange={(notes) => setDraft({ ...draft, notes })}
              />
              <div className="chat-assistant-save">
                <button type="button" className="primary-button" disabled={!changed || saving} onClick={() => void save()}>
                  {saving ? t("Saving...") : t("Save")}
                </button>
                {changed ? <span className="site-field-help">{t("Unsaved changes")}</span> : null}
              </div>
              <AssistantReading initial={documents} onError={onToast} />
              <p className="site-field-help">{t("Answers are written by AI and can be wrong. Bookings always follow your booking page's rules.")}</p>
            </div>
            <TryIt assistant={draft} />
          </div>
        )}
      </div>
    </article>
  );
}
