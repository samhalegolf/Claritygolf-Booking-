// The chat assistant's private reading: a book or a handout the coach wants
// it to answer from, without putting it on the site.
//
// Apart from the rest of the editor on purpose. It is not part of the site's
// draft and is never published: a document is the assistant's to read the
// moment it is added, and gone the moment it is removed.

import { useEffect, useState, type ChangeEvent } from "react";

import { t } from "../../lib/i18n";
import { DOCUMENT_FILE_TYPES, DocumentReadError, documentText } from "./documentText";
import { TextInput } from "./fields";
import { addAssistantDocument, fetchAssistantDocuments, removeAssistantDocument, type AssistantDocument } from "./siteApi";

type Picked = { title: string; link: string; text: string };

const words = (characters: number) => Math.max(1, Math.round(characters / 6 / 100) * 100).toLocaleString();

export function AssistantReading({ onError }: { onError: (message: string) => void }) {
  const [documents, setDocuments] = useState<AssistantDocument[] | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetchAssistantDocuments()
      .then((list) => live && setDocuments(list))
      .catch(() => live && setDocuments([]));
    return () => {
      live = false;
    };
  }, []);

  const fail = (error: unknown) => onError(error instanceof Error ? error.message : t("That did not work. Try again in a moment."));

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const text = await documentText(file.name, new Uint8Array(await file.arrayBuffer()));
      setPicked({ title: file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim(), link: "", text });
    } catch (error) {
      const reason = error instanceof DocumentReadError ? error.reason : "unreadable";
      onError(
        reason === "unsupported"
          ? t("That kind of file cannot be read. Use a Word document (.docx), an EPUB or a plain text file. A PDF can be saved as one of those first.")
          : reason === "empty"
            ? t("No words were found in that file.")
            : t("That file could not be read. Save it again as a Word document (.docx) or plain text and try once more."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    if (!picked) return;
    setBusy(true);
    try {
      const added = await addAssistantDocument(picked);
      setDocuments((current) => [...(current || []), added]);
      setPicked(null);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  async function remove(document: AssistantDocument) {
    if (!window.confirm(t("Remove this from what the assistant reads?"))) return;
    try {
      await removeAssistantDocument(document.id);
      setDocuments((current) => (current || []).filter((entry) => entry.id !== document.id));
    } catch (error) {
      fail(error);
    }
  }

  return (
    <div className="site-reading">
      <strong className="site-reading-title">{t("Private reading")}</strong>
      <p className="site-field-help">
        {t("A book or handout for the assistant to answer from. It is not shown on your site and cannot be downloaded. The assistant answers in its own words, a few sentences at a time, and says where the answer came from. Your published articles are read already.")}
      </p>
      {(documents || []).map((document) => (
        <div className="site-reading-row" key={document.id}>
          <span>
            <b>{document.title}</b>
            <em>{t("About {count} words", { count: words(document.characters) })}</em>
          </span>
          <button className="outline-button" type="button" onClick={() => void remove(document)}>
            {t("Remove")}
          </button>
        </div>
      ))}
      {picked ? (
        <div className="site-reading-add">
          <TextInput label={t("Title")} value={picked.title} maxLength={160} onChange={(title) => setPicked({ ...picked, title })} />
          <TextInput
            label={t("Where to get it")}
            value={picked.link}
            maxLength={400}
            placeholder="https://…"
            help={t("Leave empty if it is not for sale. With a link, the assistant points people to it.")}
            onChange={(link) => setPicked({ ...picked, link })}
          />
          <p className="site-field-help">{t("About {count} words", { count: words(picked.text.length) })}</p>
          <div className="site-reading-actions">
            <button className="primary-button" type="button" disabled={busy || !picked.title.trim()} onClick={() => void add()}>
              {busy ? t("Adding…") : t("Add")}
            </button>
            <button className="outline-button" type="button" disabled={busy} onClick={() => setPicked(null)}>
              {t("Cancel")}
            </button>
          </div>
        </div>
      ) : (
        <label className="outline-button logo-upload">
          {busy ? t("Reading…") : t("Add a document")}
          <input type="file" accept={DOCUMENT_FILE_TYPES} disabled={busy || documents === null} onChange={(event) => void pick(event)} />
        </label>
      )}
      <p className="site-field-help">{t("Word (.docx), EPUB or plain text. Only the words are kept, not the file.")}</p>
    </div>
  );
}
