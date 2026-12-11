import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/**
 * The UI rules that can be checked without a browser.
 *
 * These live as tests rather than as a script because a script has to be
 * remembered. Three of the four are absolute; one is still a ratchet — a count
 * that is allowed to fall and not to rise. The field-width check was the
 * second ratchet until it reached zero and was promoted. The ratchets matter more than they look:
 * the alternative to a ratchet is a big-bang cleanup nobody has time for, and
 * a rule with no enforcement, which is where the four token systems came from.
 *
 * When a number below goes down, lower it here in the same commit. That is the
 * whole ceremony.
 *
 * What is NOT here: the nesting law. "A bordered box inside a bordered box" is
 * a property of the rendered page, not of the stylesheet — a class is only
 * nested when the JSX puts it there, and the CSS cannot know. That one is
 * checked at runtime by src/lib/boxAudit.ts.
 */

const SRC = path.resolve(import.meta.dirname ?? __dirname);
const TOKENS = path.join(SRC, "tokens.css");

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (entry === "node_modules") return [];
    if (statSync(full).isDirectory()) return cssFiles(full);
    return full.endsWith(".css") ? [full] : [];
  });
}

const files = cssFiles(SRC);
const read = (file: string) => readFileSync(file, "utf8");
const rel = (file: string) => path.relative(SRC, file);

test("tokens.css is the only place a --c-* value is decided", () => {
  const offenders: string[] = [];
  for (const file of files) {
    if (file === TOKENS) continue;
    for (const match of read(file).matchAll(/^\s*(--c-[a-z0-9-]+)\s*:/gm)) {
      offenders.push(`${rel(file)} declares ${match[1]}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "A --c-* declared outside tokens.css is a second source of truth, which is " +
      "how four palettes happened. Alias onto the token instead:\n  " +
      offenders.join("\n  "),
  );
});

test("every token referenced is a token that exists", () => {
  const defined = new Set(
    [...read(TOKENS).matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((match) => match[1]),
  );
  const dangling: string[] = [];
  for (const file of files) {
    for (const match of read(file).matchAll(/var\(\s*(--(?:c|dark)-[a-z0-9-]+)/g)) {
      if (!defined.has(match[1])) dangling.push(`${rel(file)} → ${match[1]}`);
    }
  }
  // A typo in a var() name fails silently in CSS: the property is dropped and
  // the element inherits, which usually looks *almost* right. Worth a test.
  assert.deepEqual(dangling, [], `Undefined tokens:\n  ${dangling.join("\n  ")}`);
});

/**
 * Every custom property a stylesheet reads is one somebody sets.
 *
 * The test above only walks --c-* and --dark-* names, which is how two of
 * these have already shipped. The first was --success, missing from the alias
 * list until 2026-09-11, so the settings "Saved" badge had never once rendered
 * green. The second was --primary-text in dark: it inverted with the palette
 * while the primary button stayed dark in both themes, leaving "Save" as
 * near-black text on a near-black fill.
 *
 * Both are the same failure, and it is a silent one. An undefined custom
 * property makes its declaration invalid at computed-value time, so the
 * declaration is dropped and the element falls back to whatever cascaded
 * before it -- which usually looks *almost* right, which is why nobody files
 * it.
 *
 * Only references with NO fallback are failed. `var(--x, #fff)` where --x is
 * never set is not a bug: it renders the fallback, every time, by design.
 * There are a handful of those (--surface, --line, --surface-2,
 * --surface-muted, --accent) left over from older palettes -- dead intent, but
 * dead intent that renders correctly, and deleting them is a separate tidy-up
 * from catching the ones that break.
 */

/**
 * Set from JavaScript, not from a stylesheet.
 *
 * These are the legitimate exceptions: values that cannot live in CSS because
 * they come from the account's saved settings or from a live measurement. Each
 * is named with the file that sets it, and the test below checks that file
 * still does -- an allow-list nobody re-checks is how a genuine break gets
 * waved through.
 */
const SET_FROM_JS: Array<{ name: string; setBy: string }> = [
  // The coach's brand colours, applied inline to .app-shell (App.tsx
  // brandStyle) and re-applied pre-auth from localStorage (LoginScreen.tsx).
  { name: "--coach-primary", setBy: "App.tsx" },
  { name: "--coach-secondary", setBy: "App.tsx" },
  { name: "--coach-accent", setBy: "App.tsx" },
  { name: "--coach-neutral", setBy: "App.tsx" },
  // The hue of the location an availability band, key chip or window picker
  // stands for, set inline per element from LOCATION_BAND_HUES.
  { name: "--location-hue", setBy: "CalendarView.tsx" },
  // The video workspace's tokens, applied by its theme module. The chrome
  // aliases onto --c-*; the signal colours are its own -- see the module.
  { name: "--va-bg", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-panel", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-panel-soft", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-text", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-text-body", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-text-soft", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-muted", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-line-soft", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-border", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-border-strong", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-hover", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-active", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-scrim", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-scrim-soft", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-on-scrim", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-accent", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-accent-soft", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-accent-glow", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-accent-wash", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-accent-wash-strong", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-accent-text", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-accent-ink", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-marker", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-marker-wash", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-danger", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-danger-wash", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-danger-text", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-danger-ink", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-warn", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-warn-wash", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-warn-text", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-shadow", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-shadow-strong", setBy: "videoAnalysisTheme.ts" },
  { name: "--va-radius-md", setBy: "videoAnalysisTheme.ts" },
  // Live measurements: where a tile flew from, how far a band is scrolled.
  { name: "--dock-fly-x", setBy: "App.tsx" },
  { name: "--dock-fly-y", setBy: "App.tsx" },
  { name: "--band-offset", setBy: "useCalendarController.tsx" },
  { name: "--tile-dx", setBy: "PlayerVideoShelf.tsx" },
  { name: "--tile-dy", setBy: "PlayerVideoShelf.tsx" },
  // The site builder's free layout: the grid a section is drawn on and how
  // many rows one item spans, set inline per section and per item.
  { name: "--site-canvas-columns", setBy: "CanvasBlock.tsx" },
  { name: "--site-canvas-rows", setBy: "CanvasBlock.tsx" },
  { name: "--site-canvas-row", setBy: "CanvasBlock.tsx" },
  { name: "--site-canvas-h", setBy: "CanvasBlock.tsx" },
];
// Not here on purpose: --playhead-pos. It is read once, as
// `width: var(--playhead-pos, 0%)`, and set by nothing at all -- so the
// playhead sits permanently at 0%. That is dead code rather than a dropped
// declaration (the fallback renders), which is why the test below leaves it
// alone and this comment records it instead.

/**
 * The calendar colours a coach picks, published as `--<field>-set` names.
 *
 * Built by interpolation in calendarColorVariables() (workspaceModel.ts), so no source
 * file contains the literal name and the check below cannot look for one.
 * Matched by shape instead.
 */
const JS_SET_PATTERNS = [/^--[a-z0-9-]+-set$/];

// sourceFiles() is declared further down, beside the disclosure test that was
// the first to need it. Function declarations hoist, so it is usable here.

test("every custom property a stylesheet reads is one somebody sets", () => {
  const defined = new Set<string>();
  for (const file of files) {
    for (const match of read(file).matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(match[1]);
  }
  const allowed = new Set(SET_FROM_JS.map((entry) => entry.name));

  const dangling: string[] = [];
  for (const file of files) {
    // The character after the name decides the verdict: ")" is a bare read and
    // breaks when undefined, "," means a fallback follows and it does not.
    for (const match of read(file).matchAll(/var\(\s*(--[a-z0-9-]+)\s*([,)])/g)) {
      const [, name, next] = match;
      if (next === ",") continue;
      if (defined.has(name) || allowed.has(name)) continue;
      if (JS_SET_PATTERNS.some((pattern) => pattern.test(name))) continue;
      dangling.push(`${rel(file)} → var(${name}) is read but never set`);
    }
  }
  assert.deepEqual(
    [...new Set(dangling)].sort(),
    [],
    `These declarations are dropped at computed-value time:\n  ${[...new Set(dangling)].sort().join("\n  ")}\n` +
      "Define the property, give the var() a fallback, or add it to SET_FROM_JS " +
      "with the file that sets it.",
  );
});

test("every allow-listed property is still set from JavaScript", () => {
  const sources = sourceFiles(SRC).map((file) => ({ name: path.basename(file), text: read(file) }));
  const stale: string[] = [];
  for (const { name, setBy } of SET_FROM_JS) {
    const owner = sources.find((file) => file.name === setBy);
    if (!owner) {
      stale.push(`${name}: ${setBy} no longer exists`);
      continue;
    }
    if (!owner.text.includes(name)) stale.push(`${name}: ${setBy} no longer sets it`);
  }
  assert.deepEqual(
    stale,
    [],
    "An allow-list nobody re-checks is how a real break gets waved through. " +
      `Either restore the assignment or drop the entry:\n  ${stale.join("\n  ")}`,
  );
});

test("nothing transitions transform on a button", () => {
  const offenders: string[] = [];
  for (const file of files) {
    const text = read(file);
    // Walk back from the declaration to its own rule's "{", then take the
    // selector in front of that. Parsing whole blocks with one regex breaks on
    // @media, which swallows the rules inside it and reports a selector that
    // was never there — the first version of this test did exactly that.
    for (const match of text.matchAll(/transition:[^;{}]*transform[^;{}]*;/g)) {
      const brace = text.lastIndexOf("{", match.index);
      if (brace < 0) continue;
      const start = Math.max(
        text.lastIndexOf("}", brace),
        text.lastIndexOf("{", brace - 1),
        text.lastIndexOf("*/", brace),
      );
      const selector = text.slice(start + 1, brace);
      // Draggable things are allowed — a drag that does not follow the pointer
      // smoothly is worse than one that does, and Rule 11's objection is to
      // hover and press, not to drag.
      if (/\[draggable\]|\.calendar-item|\.dock-tile|\.drag/.test(selector)) continue;
      if (/button|\.pill|\.tab|a:hover|:active/.test(selector)) {
        offenders.push(`${rel(file)}: ${selector.trim().replace(/\s+/g, " ").slice(0, 90)}`);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "Rule 11: no transform on hover or press — it makes the control twitch " +
      `under the pointer.\n  ${offenders.join("\n  ")}`,
  );
});

test("every dark trigger maps the same set of tokens", () => {
  // There are three, deliberately: the coach's saved toggle, the player's OS
  // preference, and the player's own switch in the portal header. Three blocks
  // means they can drift, and a token missing from one of them keeps its light
  // value on that surface — invisible until somebody opens the portal at
  // night. Written once each, so check them against each other.
  const tokens = readFileSync(TOKENS, "utf8");
  const blocks = [...tokens.matchAll(/\{([^}]*--c-[a-z0-9-]+:\s*var\(--dark-[^}]*)\}/g)].map(
    (block) => new Set([...block[1].matchAll(/(--c-[a-z0-9-]+):\s*var\(/g)].map((m) => m[1])),
  );
  assert.ok(blocks.length >= 2, `expected at least two dark trigger blocks, found ${blocks.length}`);

  // Compared against the union rather than pairwise: with more than two, "which
  // one is wrong" is answered by "the one that is short", and naming the token
  // is more useful than naming a pair.
  const everyToken = new Set(blocks.flatMap((block) => [...block]));
  const missing: string[] = [];
  blocks.forEach((block, index) => {
    for (const name of everyToken) {
      if (!block.has(name)) missing.push(`dark block ${index + 1} is missing ${name}`);
    }
  });
  assert.deepEqual(missing, [], missing.join("\n  "));
});

/**
 * Every dedicated API function is excluded from the /api/* wildcard.
 *
 * booking-api.mts owns /api/* and lists the routes it must not swallow. A
 * function added without its exclusion still deploys, still typechecks, and
 * still 404s at runtime with "Route not found" from a completely different
 * file — which is exactly what happened to /api/integration-setup.
 */
test("every dedicated /api route is excluded from the wildcard", () => {
  const fnDir = path.join(SRC, "..", "netlify", "functions");
  const wildcard = readFileSync(path.join(fnDir, "booking-api.mts"), "utf8");
  // Only what is inside excludedPath[]. Reading every "/api/..." string in the
  // file also picks up the wildcard's own path: "/api/*", which collapses to
  // "/api" and then makes every route look covered by the prefix check below.
  // The first version of this test did that and passed while the bug was live.
  const block = wildcard.slice(wildcard.indexOf("excludedPath"), wildcard.indexOf("],", wildcard.indexOf("excludedPath")));
  // Exact entries. Netlify matches excludedPath literally unless the entry
  // ends in /*, so "/api/passes" does not cover "/api/passes/inbox" -- each
  // route a function owns has to be listed as the function spells it.
  const excluded = new Set([...block.matchAll(/"(\/api\/[^"]+)"/g)].map((m) => m[1]));
  assert.ok(excluded.size > 20, "excludedPath list not found — has booking-api.mts been restructured?");
  const missing: string[] = [];
  for (const entry of readdirSync(fnDir)) {
    if (!entry.endsWith(".mts") || entry === "booking-api.mts" || entry.endsWith(".test.mts")) continue;
    const text = readFileSync(path.join(fnDir, entry), "utf8");
    // `path` is a bare string on most functions and an array on the ones that
    // own more than one route. Reading only the string form let an array-path
    // function deploy with no exclusion and then 404 from booking-api at
    // runtime — the exact failure this test exists to catch.
    for (const declaration of text.matchAll(/path:\s*(\[[^\]]*\]|"\/api\/[^"]+")/g)) {
      for (const match of declaration[1].matchAll(/"(\/api\/[^"]+)"/g)) {
        const route = match[1];
        if (route === "/api/*" || excluded.has(route)) continue;
        missing.push(`${entry} owns ${route} but booking-api.mts does not exclude it`);
      }
    }
  }
  assert.deepEqual(missing, [], missing.join("\n  "));
});

/**
 * Everything Netlify will try to deploy has a name it will accept.
 *
 * netlify.toml points [functions] at netlify/functions, and Netlify bundles
 * every source file directly inside it as one function named after the file,
 * minus the final extension. That name may only contain letters, digits,
 * hyphens and underscores - so a second dot in the basename fails the deploy.
 *
 * This is written from a real one: two test files landed beside the functions
 * as billing-api.booking-links.test.mts, and the whole site build failed with
 * "change the function names to contain only alphanumeric characters, hyphens
 * or underscore". Nothing local caught it - the tests passed, both typechecks
 * passed, and the only signal was a red deploy.
 *
 * Function tests belong in _shared/, which Netlify skips for the underscore.
 */
test("every file Netlify deploys as a function has a legal name", () => {
  const fnDir = path.join(SRC, "..", "netlify", "functions");
  // What Netlify's bundler picks up. Anything else in the directory (.md, and
  // so on) it leaves alone.
  const BUNDLED = /\.(js|mjs|cjs|ts|mts|cts)$/;
  const LEGAL_NAME = /^[A-Za-z0-9_-]+$/;
  const offenders: string[] = [];

  for (const entry of readdirSync(fnDir)) {
    // A leading underscore is how this repo hides shared code and tests from
    // the bundler; those are never deployed and never need a legal name.
    if (entry.startsWith("_") || entry.startsWith(".")) continue;
    const full = path.join(fnDir, entry);

    if (statSync(full).isDirectory()) {
      // A directory is one function named after the directory itself.
      if (!LEGAL_NAME.test(entry)) offenders.push(`${entry}/ would deploy as "${entry}"`);
      continue;
    }
    if (!BUNDLED.test(entry)) continue;

    const name = entry.replace(BUNDLED, "");
    if (!LEGAL_NAME.test(name)) offenders.push(`${entry} would deploy as "${name}"`);
    // A test file here is a legal name away from being deployed as a live
    // endpoint, which is worse than failing the build.
    if (name.endsWith(".test") || name.endsWith("-test")) {
      offenders.push(`${entry} is a test - move it to netlify/functions/_shared/`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Netlify will refuse to deploy these:\n  ${offenders.join("\n  ")}\n` +
      "Function names may only contain letters, digits, hyphens and underscores. " +
      "Tests go in netlify/functions/_shared/.",
  );
});

/**
 * An archetype earns its name when a second integration needs it.
 *
 * Naming five shapes risks the usual failure: an abstraction fitted to what
 * exists, which then fights the seventh integration. This is the check that
 * keeps it honest — a kind with one member is either a genuinely different
 * mechanism or a premature abstraction, and it has to be named here as one.
 *
 * When a single-member kind gets a second member, delete it from SOLO. When it
 * never does, that is the argument for collapsing it into its neighbour.
 */
test("every connection archetype has two integrations, or a stated reason", () => {
  const SOLO: Record<string, string> = {
    // The only thing that arrives rather than being called. Stripe's events
    // now come through one Clarity-wide Connect webhook, set up once in
    // Netlify, so it no longer shows here per business.
    "webhook-in": "Optix — the only inbound feed a business sets up itself; a different direction, not a variation",
    // Two tokens with two jobs (the app, and the connected bank account).
    // Collapse into api-token if Akahu ever moves to a single token.
    "api-key-pair": "Akahu — two tokens with separate jobs; collapse into api-token if that ever changes",
    // On probation. The secret is shared rather than issued, which is a
    // different failure mode from a revocable token — but if nothing else ever
    // links to a peer service this should collapse into api-token.
    "service-link": "Caddy — on probation; collapse into api-token if nothing joins it",
  };
  const dir = path.join(SRC, "..", "netlify", "functions", "_shared", "integrations");
  const sources = [
    readFileSync(path.join(dir, "catalogue.mts"), "utf8"),
    readFileSync(path.join(dir, "providers", "optix.mts"), "utf8"),
  ].join("\n");

  const counts = new Map<string, number>();
  for (const match of sources.matchAll(/kind: "([a-z0-9-]+)"/g)) {
    counts.set(match[1], (counts.get(match[1]) ?? 0) + 1);
  }
  assert.ok(counts.size >= 4, `only found ${counts.size} archetypes — has the catalogue moved?`);

  const unjustified = [...counts].filter(([kind, n]) => n < 2 && !SOLO[kind]).map(([kind]) => kind);
  assert.deepEqual(
    unjustified,
    [],
    `Archetype(s) with a single member and no stated reason: ${unjustified.join(", ")}. ` +
      "Either a second integration needs it, or it should collapse into its neighbour — " +
      "or say why in SOLO above.",
  );

  const outgrown = Object.keys(SOLO).filter((kind) => (counts.get(kind) ?? 0) >= 2);
  assert.deepEqual(outgrown, [], `No longer solo, remove from SOLO: ${outgrown.join(", ")}`);
});

/* --- Ratchets ------------------------------------------------------------ */

/**
 * A field is as wide as its content (Rule 05).
 *
 * Only fields are counted. The first version of this counted every
 * `width: 100%` in the stylesheet and immediately flagged a full-width button
 * header, which is not what the rule is about — and a check that cries wolf
 * gets its baseline bumped instead of its finding fixed, which is worse than
 * not having it.
 *
 * Notes and search legitimately fill their row; --c-w-prose exists so that
 * exception is written down rather than remembered.
 *
 * This was a ratchet from 10 down to 0 and is now absolute — there is nothing
 * left for a baseline to permit, and a ratchet parked at zero is just a slower
 * way of saying none. A field that needs the whole row still gets it; it says
 * so with --c-w-prose, which is a declaration this check reads straight past.
 */
/**
 * Every settings tab lays out its section, and every laid-out section is a tab.
 *
 * Only the active section is mounted (SettingsGroup returns null for the
 * rest), so there is no show/hide rule to keep in step any more. What is left
 * is each section's own layout rule in styles.css, and a tab whose section
 * has none renders its panels in the page's default flow rather than the
 * settings grid. Both directions are checked here.
 */
test("every settings tab has a section layout rule, and vice versa", () => {
  const layout = readFileSync(path.join(SRC, "modules", "settings", "SettingsLayout.tsx"), "utf8");
  const block = layout.slice(layout.indexOf("const SETTINGS_SECTIONS"), layout.indexOf("type SettingsTab"));
  const tabs = [...block.matchAll(/key:\s*"([a-z-]+)"/g)].map((match) => match[1]);
  assert.ok(tabs.length >= 5, "SETTINGS_SECTIONS not found — has SettingsLayout.tsx been restructured?");

  const css = read(path.join(SRC, "styles.css"));
  const marker = css.indexOf("One panel per section.");
  assert.ok(marker > 0, "settings section layout rule not found in styles.css");
  const rule = css.slice(marker, css.indexOf("}", marker));
  const laidOut = new Set([...rule.matchAll(/\.settings-([a-z-]+)/g)].map((match) => match[1]));

  const missing = tabs.filter((tab) => !laidOut.has(tab));
  assert.deepEqual(missing, [], `Settings tab(s) with no section layout rule: ${missing.join(", ")}`);

  const orphaned = [...laidOut].filter((section) => !tabs.includes(section));
  assert.deepEqual(orphaned, [], `Layout rule(s) for a settings tab that no longer exists: ${orphaned.join(", ")}`);
});

test("no field is a bare width:100%", () => {
  const offenders: string[] = [];
  for (const file of files) {
    const text = read(file);
    for (const match of text.matchAll(/^\s*width:\s*100%\s*;/gm)) {
      const brace = text.lastIndexOf("{", match.index);
      if (brace < 0) continue;
      const start = Math.max(text.lastIndexOf("}", brace), text.lastIndexOf("{", brace - 1), text.lastIndexOf("*/", brace));
      const selector = text.slice(start + 1, brace);
      if (!/input|select|textarea|\bfield\b|\.w-/.test(selector)) continue;
      offenders.push(`${rel(file)}: ${selector.trim().replace(/\s+/g, " ").slice(0, 70)}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "Rule 05: a field is as wide as its content. Use a --c-w-* width, or " +
      `--c-w-prose if this really is notes or search.\n  ${offenders.join("\n  ")}`,
  );
});

/**
 * Literal colours outside the token layer.
 *
 * 800-odd today, so this is a direction of travel rather than a gate. Every
 * one of them is a colour that cannot follow the theme, which is why dark mode
 * has always had rough edges.
 */
test("literal hex colours are not spreading", () => {
  const BASELINE = 202;
  let count = 0;
  for (const file of files) {
    if (file === TOKENS) continue;
    count += [...read(file).matchAll(/#[0-9a-fA-F]{3,8}\b/g)].length;
  }
  assert.ok(
    count <= BASELINE,
    `Literal hex colours went from ${BASELINE} to ${count}. Reach for a --c-* ` +
      "token; if none fits, that is a gap in tokens.css worth filling.",
  );
  if (count < BASELINE) {
    console.log(`  ↓ literal hexes down to ${count} (baseline ${BASELINE}) — lower it.`);
  }
});

/**
 * Nothing arrives already open.
 *
 * A screen that unfolds one of its sections on arrival reads as though that
 * section is the screen; the others become things you might not notice are
 * there. So every disclosure — Settings accordion, subsection, product group,
 * event row — starts shut and opens because somebody asked for it.
 *
 * Two forms are caught here: a `<details>` carrying a bare `open`, and a state
 * flag named for a disclosure that starts true. A `<details open={someState}>`
 * is fine and common — that is a controlled disclosure, and its default is the
 * useState below, which this test also reads.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (entry === "node_modules") return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(full) && !full.endsWith(".test.ts") ? [full] : [];
  });
}

/**
 * The two that are meant to start open, and why.
 *
 * playerToolExpanded — the panel it controls only exists once a player has been
 * clicked, so the click IS the request to open it. False would mean clicking a
 * player and getting a shut box.
 *
 * openPublicBookingSection — the customer's booking flow, not an admin screen.
 * It opens on "Appointment" because a booking page showing three shut bars
 * looks like a page with nothing on it.
 */
const MEANT_TO_START_OPEN = new Set(["playerToolExpanded", "openPublicBookingSection"]);

test("expandable sections arrive closed", () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const source = read(file);
    // <details ... open> or <details ... open ...> — a bare attribute, which in
    // JSX means true. `open={...}` is a controlled disclosure and is allowed.
    for (const match of source.matchAll(/<details\b[^>]*?\bopen\s*(?![=\w])[^>]*>/g)) {
      offenders.push(`${rel(file)}: ${match[0].slice(0, 60).replace(/\s+/g, " ")}`);
    }
    // A disclosure flag that starts open. Two shapes: a boolean that starts
    // true, and the "which one is open" id that starts naming one.
    const CLOSED = ["", "false", '""', "''", "null", "undefined", "{}", "[]", "new Set()"];
    // The type argument is matched up to the paren rather than to the first `>`,
    // or a nested generic like Partial<Record<K, boolean>> slips through.
    const disclosure = /\[\s*(\w*(?:[Oo]pen|[Ee]xpand\w*|[Ss]how\w*|[Cc]ollaps\w*|[Dd]rawer|[Aa]ccordion)\w*)\s*,\s*set\w+\s*\]\s*=\s*useState\s*(?:<[^(]*>)?\s*\(([^)]*)\)/g;
    for (const match of source.matchAll(disclosure)) {
      const initial = match[2].trim();
      if (CLOSED.includes(initial)) continue;
      if (MEANT_TO_START_OPEN.has(match[1])) continue;
      offenders.push(`${rel(file)}: ${match[1]} starts as ${initial || "open"}`);
    }
    // A header that claims to be expanded before anything has been clicked.
    for (const match of source.matchAll(/aria-expanded=\{?\s*true/g)) {
      offenders.push(`${rel(file)}: ${match[0]}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `These arrive already open:\n  ${offenders.join("\n  ")}\n` +
      "Open on click, not on arrival.",
  );
});

/**
 * One speed for opening and closing.
 *
 * There were four: the Settings accordion at 200ms, its opacity at 160ms, the
 * details panel popping at 160ms and collapsing at 260ms, and a native
 * <details> at no speed at all. Same gesture, four answers. Everything that
 * opens or closes now reads --c-t-expand, so changing the feel of the whole app
 * is one line in tokens.css.
 *
 * A rule counts as a disclosure if it animates the row track (the 0fr → 1fr
 * trick), if it dresses ::details-content, or if it is one of the two panel
 * keyframes. Hover, drag and flight animations are a different question and are
 * left alone.
 */
test("everything opens and closes at the same speed", () => {
  const offenders: string[] = [];
  for (const file of files) {
    if (file === TOKENS) continue;
    for (const match of read(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = match[1].split("*/").pop()!.trim().replace(/\s+/g, " ");
      const body = match[2];
      const motion = [...body.matchAll(/(?:transition|animation)\s*:\s*([^;]+);/g)].map((entry) => entry[1]);
      if (!motion.length) continue;
      const isDisclosure =
        /details-content|disclosure/.test(selector) ||
        motion.some((value) => /grid-template-rows|detailsPop|panelCollapse/.test(value));
      if (!isDisclosure) continue;
      // Per property, not per declaration: a transition list can hold one
      // stray literal beside three correct tokens, and reading the whole
      // declaration would call that fine.
      for (const value of motion) {
        for (const part of value.split(",")) {
          if (!/\d+\s*m?s\b/.test(part)) continue;
          offenders.push(`${rel(file)}: ${selector.slice(0, 40)} — ${part.replace(/\s+/g, " ").trim()}`);
        }
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `These open or close at their own speed:\n  ${offenders.join("\n  ")}\n` +
      "Use var(--c-t-expand), and change tokens.css if the speed is wrong.",
  );
});

/**
 * Every notification setting the API accepts still has somewhere to be typed.
 *
 * These settings are spread across Settings cards that get rearranged — the
 * templates and the delivery config used to sit in one card called "Email
 * template", and are now Notifications › Templates and Settings › Email / SMS.
 * A field that loses its input during a move like that does not break: it keeps
 * its stored value, keeps being sent on every save, and keeps being read on
 * send. It is simply no longer editable, and nothing says so.
 *
 * So the list the write path accepts is checked against the bindings in
 * App.tsx. Four keys are deliberately not editable and are named here with the
 * reason; anything else that drifts off the screen fails.
 */
test("every notification setting the API accepts is editable somewhere", () => {
  const api = readFileSync(path.join(SRC, "..", "netlify", "functions", "admin-settings.mts"), "utf8");
  const write = api.slice(api.indexOf("async function writeAdminSettings"));
  const accepted = [...write.matchAll(/hasOwn\(settings,\s*"([A-Za-z]+)"\)/g)].map((match) => match[1]);
  assert.ok(accepted.length > 10, "writeAdminSettings not found — has admin-settings.mts been restructured?");

  // The fields live in the settings and notifications panels; App.tsx keeps the
  // handlers. Read all of them, so a field can move between panels freely.
  const app = [
    path.join(SRC, "App.tsx"),
    ...sourceFiles(path.join(SRC, "modules", "settings")),
    ...sourceFiles(path.join(SRC, "modules", "notifications")),
  ]
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  // Two binding shapes, because a setting reaches the server two ways.
  //
  //   updateNotificationBlockDraft(someEditor, "field", value)
  //     stages an edit in a block that has an Edit/Save header;
  //   commitSendingRule("field", { field: value })
  //     saves on the spot, for the switches in "What sends" that have no
  //     Save button to press.
  //
  // Both are "editable somewhere", which is what this test is about. Either is
  // often wrapped across lines by the formatter, hence the /s.
  const bound = new Set([
    ...[...app.matchAll(/updateNotificationBlockDraft\(\s*[A-Za-z]+,\s*"([A-Za-z]+)"/gs)].map((match) => match[1]),
    ...[...app.matchAll(/commitSendingRule\(\s*"([A-Za-z]+)"/gs)].map((match) => match[1]),
  ]);

  /** Stored and sent, but with no input on purpose. The reason is the value. */
  const notEditable: Record<string, string> = {
    emailNotificationsEnabled: "no UI; the send path and EMAIL_NOTIFICATIONS_ENABLED own it",
    clientEmailSubject: "legacy wording, superseded by the per-message templates",
    clientEmailIntro: "legacy wording, superseded by the per-message templates",
    clientEmailFooter: "legacy wording, superseded by the per-message templates",
  };

  const stranded = accepted.filter((key) => !bound.has(key) && !(key in notEditable));
  assert.deepEqual(
    stranded,
    [],
    `Setting(s) the API accepts with no input left in the settings panels: ${stranded.join(", ")}. ` +
      "Give each one a field, or add it to notEditable above with the reason.",
  );

  const stale = Object.keys(notEditable).filter((key) => !accepted.includes(key));
  assert.deepEqual(stale, [], `notEditable names setting(s) the API no longer accepts: ${stale.join(", ")}`);
});
