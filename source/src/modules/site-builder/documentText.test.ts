import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";

import { documentText } from "./documentText";

/** A zip file, the way Word and an EPUB maker write one. */
function zip(files: Record<string, string>, deflate = true): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content);
    const data = deflate ? deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(deflate ? 8 : 0, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + Buffer.byteLength(name) + data.length;
  }
  const list = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, list, end]));
}

test("a plain text file is read as it is, tidied", async () => {
  const text = await documentText("notes.txt", new TextEncoder().encode("  Grip first.  \r\n\r\n\r\n\r\nThen posture.\n"));
  assert.equal(text, "Grip first.\n\nThen posture.");
});

test("a Word document gives its paragraphs", async () => {
  const xml =
    '<w:document><w:body><w:p><w:r><w:t>Chapter 1</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Tom &amp; the </w:t></w:r><w:r><w:t>slice</w:t><w:br/><w:t>next line</w:t></w:r></w:p></w:body></w:document>';
  const text = await documentText("My Book.DOCX", zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": xml }));
  assert.equal(text, "Chapter 1\n\nTom & the slice\nnext line");
});

test("an EPUB gives its chapters in reading order, not file order", async () => {
  const text = await documentText(
    "book.epub",
    zip({
      "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
      "OEBPS/content.opf":
        '<package><manifest><item id="a" href="z-first.xhtml"/><item id="b" href="a-second.xhtml"/></manifest>' +
        '<spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
      "OEBPS/a-second.xhtml": "<html><head><title>x</title><style>p{}</style></head><body><p>Second &#8212; chapter.</p></body></html>",
      "OEBPS/z-first.xhtml": "<html><body><h1>First</h1><p>Opening&nbsp;words.</p></body></html>",
    }),
  );
  assert.equal(text, "First\n\nOpening words.\n\nSecond — chapter.");
});

test("a file stored without squeezing is read too", async () => {
  const text = await documentText("a.docx", zip({ "word/document.xml": "<w:p><w:t>Plain</w:t></w:p>" }, false));
  assert.equal(text, "Plain");
});

test("what cannot be read says so", async () => {
  await assert.rejects(() => documentText("book.pdf", new Uint8Array([1, 2, 3])), { reason: "unsupported" });
  await assert.rejects(() => documentText("book.docx", new Uint8Array(40)), { reason: "unreadable" });
  await assert.rejects(() => documentText("empty.txt", new TextEncoder().encode("  \n ")), { reason: "empty" });
});
