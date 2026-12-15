/**
 * What the website chat can read to answer a question about playing better:
 * the business's published articles, and the private reading its coach has
 * uploaded (a book, a handout).
 *
 * Nothing here touches the database. A source is cut into passages, and a
 * question is answered with the few passages that share its rarer words. It
 * is a plain word match, not a language model: it works the same in every
 * language the site is written in, costs nothing, and can be tested.
 */
import type { SitePage } from "../site/document.mts";

export type ReadingSource = {
  /** An article anyone can open, or private reading only the assistant sees. */
  kind: "article" | "private";
  title: string;
  /** The article's address, or where the private reading can be got. May be "". */
  link: string;
  text: string;
};

export type ReadingHit = Pick<ReadingSource, "kind" | "title" | "link"> & { passage: string };

/** About a long paragraph: enough to answer from, too little to be a chapter. */
const PASSAGE_CHARACTERS = 900;
export const MAX_HITS = 3;

/** The block fields that hold words a visitor reads, as opposed to addresses, colours and ids. */
const WORD_FIELDS = new Set(["heading", "text", "body", "intro", "quote", "question", "answer", "caption", "title", "name", "detail", "features", "eyebrow"]);

function collectWords(value: unknown, out: string[]) {
  if (Array.isArray(value)) {
    for (const entry of value) collectWords(entry, out);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") {
      if (WORD_FIELDS.has(key) && entry.trim()) out.push(entry.trim());
    } else {
      collectWords(entry, out);
    }
  }
}

/** The words of a page, top to bottom. */
export function pageText(page: Pick<SitePage, "content">): string {
  const words: string[] = [];
  if (page.content.summary.trim()) words.push(page.content.summary.trim());
  collectWords(page.content.blocks, words);
  return words.join("\n\n");
}

/** Paragraphs packed into passages of about one size. A paragraph longer than that is cut at a sentence. */
export function passagesOf(text: string): string[] {
  const paragraphs = text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n|\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .flatMap((paragraph) => {
      if (paragraph.length <= PASSAGE_CHARACTERS) return [paragraph];
      const pieces: string[] = [];
      let piece = "";
      for (const sentence of paragraph.split(/(?<=[.!?])\s+/)) {
        if (piece && piece.length + sentence.length + 1 > PASSAGE_CHARACTERS) {
          pieces.push(piece);
          piece = "";
        }
        // A sentence with no end in sight is cut where it stands.
        for (let rest = sentence; rest; rest = rest.slice(PASSAGE_CHARACTERS)) {
          const part = rest.slice(0, PASSAGE_CHARACTERS);
          if (rest.length > PASSAGE_CHARACTERS) pieces.push(part);
          else piece = piece ? `${piece} ${part}` : part;
        }
      }
      if (piece) pieces.push(piece);
      return pieces;
    });
  const passages: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length + 1 > PASSAGE_CHARACTERS) {
      passages.push(current);
      current = "";
    }
    current = current ? `${current}\n${paragraph}` : paragraph;
  }
  if (current) passages.push(current);
  return passages;
}

/**
 * A word as it is matched: lower case, with the common English endings off,
 * so "putting" finds "putt" and "slices" finds "slice". Words of other
 * languages pass through as they are.
 */
function stem(word: string): string {
  if (word.length > 5 && word.endsWith("ing")) word = word.slice(0, -3);
  else if (word.length > 4 && word.endsWith("ed")) word = word.slice(0, -2);
  else if (word.length > 4 && word.endsWith("es")) word = word.slice(0, -2);
  else if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) word = word.slice(0, -1);
  // "slice" and "slic(ing)" are one word.
  if (word.length > 4 && word.endsWith("e")) word = word.slice(0, -1);
  // "putting" -> "putt" -> "put": a doubled last letter is one.
  if (word.length > 3 && word.at(-1) === word.at(-2)) word = word.slice(0, -1);
  return word;
}

/** Words that are in every question and every passage, and so say nothing about either. */
const COMMON = new Set(
  "about after all also and any are because been before being better but can could did does for from get good had has have her him his how into its just more most much not now only one other our out over she should some than that the their them then there these they this those too very was were what when where which while who why will with would you your best way help make need want".split(
    " ",
  ),
);

function wordsOf(text: string): string[] {
  const found: string[] = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return found.filter((word) => word.length > 2 && !COMMON.has(word)).map(stem);
}

/**
 * The passages that best answer a question, best first. A word counts for
 * more the fewer passages it is in, so "the" and "golf" decide nothing and
 * "shank" decides a lot; a passage has to share at least one such word.
 * In a text long enough to tell, a word in nearly half its passages (a
 * golf book's "golf", "ball", "swing") is as common as "the" and is left out.
 * A word in a source's title counts for every passage of that source.
 */
export function searchReading(sources: ReadingSource[], query: string, limit = MAX_HITS): ReadingHit[] {
  const asked = [...new Set(wordsOf(query))];
  if (!asked.length) return [];
  const passages = sources.flatMap((source) => {
    const title = new Set(wordsOf(source.title));
    return passagesOf(source.text).map((passage) => {
      const counts = new Map<string, number>();
      for (const word of wordsOf(passage)) counts.set(word, (counts.get(word) || 0) + 1);
      return { source, passage, counts, title };
    });
  });
  if (!passages.length) return [];
  const weight = new Map(
    asked.map((word) => {
      const holding = passages.filter((entry) => entry.counts.has(word) || entry.title.has(word)).length;
      const everywhere = passages.length >= 20 && holding > passages.length * 0.4;
      return [word, holding && !everywhere ? Math.log(1 + passages.length / holding) : 0] as const;
    }),
  );
  return passages
    .map((entry) => {
      let score = 0;
      let matched = 0;
      for (const word of asked) {
        const count = entry.counts.get(word) || 0;
        if (count && weight.get(word)) matched += 1;
        score += weight.get(word)! * ((count ? 1 + Math.log(count) : 0) + (entry.title.has(word) ? 0.5 : 0));
      }
      // Sharing more of the question's words beats repeating one of them.
      return { entry, matched, score: score * (1 + matched / asked.length) };
    })
    .filter((scored) => scored.matched > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ entry }) => ({ kind: entry.source.kind, title: entry.source.title, link: entry.source.link, passage: entry.passage }));
}
