// The words of a file the coach gives the chat assistant to read: a plain
// text file, a Word document, or an EPUB.
//
// It is read here, in the browser, and only the words are sent on. The file
// itself never leaves the coach's computer, so a book with pictures in it is
// no bigger to send than its text, and nothing downloadable is ever stored.
//
// A .docx and an .epub are both zip files of XML, and the browser can unzip
// one itself (DecompressionStream), so there is no library behind this.

/** The files this can read, for the file picker. */
export const DOCUMENT_FILE_TYPES = ".txt,.md,.docx,.epub";

/** Why a file gave no words: damaged, a kind this cannot read, or nothing in it. */
export class DocumentReadError extends Error {
  constructor(public reason: "unreadable" | "unsupported" | "empty") {
    super(reason);
  }
}

type ZipEntry = { name: string; method: number; compressedSize: number; offset: number };

const UNREADABLE = "unreadable";

/** What is in a zip, from the list at its end. */
function zipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 66_000); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new DocumentReadError(UNREADABLE);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  for (let index = 0; index < count && at + 46 <= bytes.length; index += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) break;
    const nameLength = view.getUint16(at + 28, true);
    entries.push({
      name: decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      method: view.getUint16(at + 10, true),
      compressedSize: view.getUint32(at + 20, true),
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

async function zipText(bytes: Uint8Array, entry: ZipEntry): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) throw new DocumentReadError(UNREADABLE);
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method !== 8) throw new DocumentReadError(UNREADABLE);
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(stream).text();
  } catch {
    throw new DocumentReadError(UNREADABLE);
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return NAMED[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Lines trimmed, and no more than one blank line between paragraphs. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A Word document's words: one line a paragraph. */
function wordXmlText(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<\/w:p>/g, "\n\n")
      .replace(/<w:(br|cr)\b[^>]*\/>/g, "\n")
      .replace(/<w:tab\b[^>]*\/>/g, " ")
      .replace(/<[^>]+>/g, ""),
  );
}

/** A web page's words, as an EPUB chapter is one. */
function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(head|script|style)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\b[^>]*>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|blockquote|tr|section)>/gi, "\n\n")
      .replace(/<[^>]+>/g, ""),
  );
}

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] || "";

/** An EPUB's chapters in reading order: the order its own contents file gives, or by name without one. */
async function epubText(bytes: Uint8Array, entries: ZipEntry[]): Promise<string> {
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  let chapters: ZipEntry[] = [];
  const container = byName.get("META-INF/container.xml");
  const contentsPath = container ? attribute(/<rootfile\b[^>]*>/i.exec(await zipText(bytes, container))?.[0] || "", "full-path") : "";
  const contents = byName.get(contentsPath);
  if (contents) {
    const xml = await zipText(bytes, contents);
    const folder = contentsPath.includes("/") ? contentsPath.slice(0, contentsPath.lastIndexOf("/") + 1) : "";
    const files = new Map((xml.match(/<item\b[^>]*>/gi) || []).map((tag) => [attribute(tag, "id"), attribute(tag, "href")]));
    chapters = (xml.match(/<itemref\b[^>]*>/gi) || [])
      .map((tag) => files.get(attribute(tag, "idref")) || "")
      .map((href) => byName.get(folder + decodeURIComponent(href.split("#")[0])))
      .filter((entry): entry is ZipEntry => Boolean(entry));
  }
  if (!chapters.length) {
    chapters = entries.filter((entry) => /\.x?html?$/i.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
  }
  const parts: string[] = [];
  for (const chapter of chapters) parts.push(htmlText(await zipText(bytes, chapter)));
  return parts.join("\n\n");
}

/** The words of a file, by what its name says it is. */
export async function documentText(name: string, bytes: Uint8Array): Promise<string> {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() || "";
  let text = "";
  if (extension === "txt" || extension === "md") {
    text = new TextDecoder().decode(bytes);
  } else if (extension === "docx") {
    const entries = zipEntries(bytes);
    const body = entries.find((entry) => entry.name === "word/document.xml");
    if (!body) throw new DocumentReadError(UNREADABLE);
    text = wordXmlText(await zipText(bytes, body));
  } else if (extension === "epub") {
    text = await epubText(bytes, zipEntries(bytes));
  } else {
    throw new DocumentReadError("unsupported");
  }
  text = tidy(text);
  if (!text) throw new DocumentReadError("empty");
  return text;
}
