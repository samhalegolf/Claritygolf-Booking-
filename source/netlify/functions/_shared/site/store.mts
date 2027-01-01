/**
 * The site tables: a business's websites, each with its settings, its pages
 * and the domains that serve it.
 *
 * A business has a main website (its id is the account's id, see
 * mainSiteId) and may have more. Every read and write takes an account id
 * and a site id, and matches both, so naming someone else's site reads
 * nothing. The public read resolves a hostname or an address to a business
 * and one of its sites before it reads anything.
 */

import { randomBytes } from "node:crypto";

import { GIFT_CARD_SETTING, cleanOwnGiftCardDesign, parseGiftCardDesign } from "../gift-card.mts";
import { cleanImageUrls } from "../online-shop.mts";
import { db } from "../settings-store.mts";
import {
  HOME_PAGE_SLUG,
  cleanSitePageContent,
  cleanSitePageMeta,
  cleanSiteSettings,
  sitePageCard,
  sitePageImageUrls,
  type SitePage,
  type SitePageCard,
  type SitePageContent,
  type SitePageMeta,
  type SiteSettings,
} from "./document.mts";

export { HOME_PAGE_SLUG };

/** The id of the website every business has: the account's own id. */
export const mainSiteId = (accountId: string) => accountId;

/** How many websites one business may have. */
export const MAX_SITES = 10;

/** One of a business's websites, as the list of them shows it. */
export type SiteSummary = {
  id: string;
  /** "" for a main website nobody has named. */
  name: string;
  /** The address part after /sites/; "" for the main website. */
  slug: string;
  isMain: boolean;
  /** False until it has its first page. */
  started: boolean;
  isPublished: boolean;
  publishedAt: string | null;
  updatedAt: string | null;
  /** The hostnames it answers on. */
  domains: string[];
};

export type SiteRecord = {
  settings: SiteSettings;
  publishedSettings: SiteSettings | null;
  publishedAt: string | null;
  updatedAt: string;
};

export type SitePageRecord = SitePage & {
  publishedContent: SitePageContent | null;
  publishedAt: string | null;
  updatedAt: string;
};

export type SiteDomainStatus = "pending" | "verified" | "active" | "failed";

export type SiteDomainRecord = {
  id: string;
  accountId: string;
  siteId: string;
  hostname: string;
  verificationToken: string;
  status: SiteDomainStatus;
  lastCheckedAt: string | null;
  lastError: string;
  attachedAt: string | null;
  createdAt: string;
};

type SiteRow = {
  document: unknown;
  published_document: unknown;
  published_at: string | Date | null;
  updated_at: string | Date;
};

type PageRow = {
  id: string;
  slug: string;
  title: string;
  kind: string;
  in_nav: boolean;
  sort_order: number;
  document: unknown;
  published_document: unknown;
  published_at: string | Date | null;
  updated_at: string | Date;
};

type DomainRow = {
  id: string;
  account_id: string;
  site_id: string;
  hostname: string;
  verification_token: string;
  status: string;
  last_checked_at: string | Date | null;
  last_error: string | null;
  attached_at: string | Date | null;
  created_at: string | Date;
};

const iso = (value: string | Date | null | undefined) => (value ? new Date(value).toISOString() : null);

function parseJson(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value ?? {};
}

function siteFromRow(row: SiteRow): SiteRecord {
  return {
    settings: cleanSiteSettings(parseJson(row.document)),
    publishedSettings: row.published_document ? cleanSiteSettings(parseJson(row.published_document)) : null,
    publishedAt: iso(row.published_at),
    updatedAt: iso(row.updated_at) || "",
  };
}

function metaFromRow(row: Pick<PageRow, "id" | "slug" | "title" | "kind" | "in_nav" | "sort_order">): SitePageMeta {
  return cleanSitePageMeta({ id: row.id, slug: row.slug, title: row.title, kind: row.kind, inNav: row.in_nav, sortOrder: row.sort_order });
}

function pageFromRow(row: PageRow): SitePageRecord {
  return {
    ...metaFromRow(row),
    content: cleanSitePageContent(parseJson(row.document)),
    publishedContent: row.published_document ? cleanSitePageContent(parseJson(row.published_document)) : null,
    publishedAt: iso(row.published_at),
    updatedAt: iso(row.updated_at) || "",
  };
}

function domainFromRow(row: DomainRow): SiteDomainRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    siteId: row.site_id,
    hostname: row.hostname,
    verificationToken: row.verification_token,
    status: (["pending", "verified", "active", "failed"].includes(row.status) ? row.status : "pending") as SiteDomainStatus,
    lastCheckedAt: iso(row.last_checked_at),
    lastError: row.last_error || "",
    attachedAt: iso(row.attached_at),
    createdAt: iso(row.created_at) || "",
  };
}

const token = (bytes: number) => randomBytes(bytes).toString("base64url");

export class SiteInputError extends Error {
  status = 400;
  code = "invalid_site";
}

export class SiteNotFoundError extends Error {
  status = 404;
  code = "site_not_found";
  constructor() {
    super("That website is no longer here. Go back to your websites and try again.");
  }
}

export class PageSlugTakenError extends Error {
  status = 409;
  code = "slug_taken";
}

/** A save or publish from a copy of the site older than the one saved, say from another tab. */
export class SiteChangedError extends Error {
  status = 409;
  code = "site_changed";
  constructor() {
    super("This site changed since you opened it, maybe in another tab. Reload the page to see the latest, then make your change again.");
  }
}

// --- The site and its pages -------------------------------------------------

/**
 * The address part of a website that is not the main one: lower-case
 * letters, digits and hyphens. "" for anything that leaves nothing.
 */
export function cleanSiteSlug(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

const cleanSiteName = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 80);

type SummaryRow = {
  id: string;
  name: string;
  slug: string;
  published_at: string | Date | null;
  updated_at: string | Date;
  is_published: boolean;
  started: boolean;
};

/**
 * Every website the business has, the main one first. The main one is
 * always listed, started or not: it is the one a business begins with.
 */
export async function listSites(accountId: string): Promise<SiteSummary[]> {
  if (!accountId) return [];
  const [rows, domains] = await Promise.all([
    db().sql`
      SELECT id, name, slug, published_at, updated_at,
             published_document IS NOT NULL AS is_published,
             EXISTS (SELECT 1 FROM site_pages WHERE site_pages.site_id = sites.id AND site_pages.document IS NOT NULL) AS started
      FROM sites
      WHERE account_id = ${accountId}
      ORDER BY created_at ASC
    ` as Promise<SummaryRow[]>,
    db().sql`
      SELECT site_id, hostname
      FROM site_domains
      WHERE account_id = ${accountId} AND status = 'active'
      ORDER BY created_at ASC
    ` as Promise<Array<{ site_id: string; hostname: string }>>,
  ]);
  const main = mainSiteId(accountId);
  const summaries = rows.map((row): SiteSummary => ({
    id: row.id,
    name: row.name || "",
    slug: row.slug || "",
    isMain: row.id === main,
    started: Boolean(row.started),
    isPublished: Boolean(row.is_published),
    publishedAt: iso(row.published_at),
    updatedAt: iso(row.updated_at),
    domains: domains.filter((domain) => domain.site_id === row.id).map((domain) => domain.hostname),
  }));
  const first = summaries.find((site) => site.isMain) || { id: main, name: "", slug: "", isMain: true, started: false, isPublished: false, publishedAt: null, updatedAt: null, domains: [] };
  return [first, ...summaries.filter((site) => !site.isMain)];
}

/** One of the business's websites by id, or null: the check that a site named in a request is the asker's own. */
export async function findSite(accountId: string, siteId: string): Promise<SiteSummary | null> {
  return (await listSites(accountId)).find((site) => site.id === siteId) || null;
}

/** The site at /<business>/sites/<slug>, or the main one for "". Null for an address no site has. */
export async function siteIdForSlug(accountId: string, slug: string): Promise<string | null> {
  if (!accountId) return null;
  if (!slug) return mainSiteId(accountId);
  const rows = (await db().sql`
    SELECT id FROM sites WHERE account_id = ${accountId} AND slug = ${slug} LIMIT 1
  `) as Array<{ id: string }>;
  return rows[0]?.id || null;
}

/** An address for a new site that no other site of the business has: the name's, then -2, -3… */
async function freeSiteSlug(accountId: string, wanted: string, exceptId = ""): Promise<string> {
  const base = cleanSiteSlug(wanted) || "website";
  const taken = new Set(
    ((await db().sql`SELECT slug FROM sites WHERE account_id = ${accountId} AND id <> ${exceptId}`) as Array<{ slug: string }>).map((row) => row.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base.slice(0, 36)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** A new, empty website beside the main one. It gets its first pages when a template is picked. */
export async function createSite(accountId: string, name: unknown): Promise<SiteSummary> {
  if (!accountId) throw new Error("createSite: accountId is required");
  const clean = cleanSiteName(name);
  if (!clean) throw new SiteInputError("Give the website a name.");
  const existing = await listSites(accountId);
  if (existing.length >= MAX_SITES) throw new SiteInputError(`A business can have up to ${MAX_SITES} websites. Delete one to add another.`);
  const id = `site-${token(9)}`;
  await db().sql`
    INSERT INTO sites (id, account_id, name, slug)
    VALUES (${id}, ${accountId}, ${clean}, ${await freeSiteSlug(accountId, clean)})
  `;
  return (await findSite(accountId, id))!;
}

/**
 * Rename a website, and for one that is not the main site, change its
 * address. The main site's address is the business's and is not set here.
 */
export async function updateSite(accountId: string, siteId: string, input: { name?: unknown; slug?: unknown }): Promise<SiteSummary> {
  const site = await findSite(accountId, siteId);
  if (!site) throw new SiteNotFoundError();
  const name = input.name === undefined ? site.name : cleanSiteName(input.name);
  if (!name && !site.isMain) throw new SiteInputError("Give the website a name.");
  let slug = site.slug;
  if (!site.isMain && input.slug !== undefined) {
    slug = cleanSiteSlug(input.slug);
    if (!slug) throw new SiteInputError("Give the website an address: letters, numbers and hyphens.");
    if (slug !== site.slug && (await freeSiteSlug(accountId, slug, siteId)) !== slug) {
      throw new SiteInputError(`Another of your websites already has the address "${slug}".`);
    }
  }
  // The main site may not have a row yet: naming it makes one.
  await db().sql`
    INSERT INTO sites (id, account_id, name, slug)
    VALUES (${siteId}, ${accountId}, ${name}, ${slug})
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, slug = EXCLUDED.slug
    WHERE sites.account_id = ${accountId}
  `;
  return (await findSite(accountId, siteId))!;
}

/** Delete a website that is not the main one, with its pages and its claimed domains. */
export async function deleteSite(accountId: string, siteId: string): Promise<boolean> {
  if (!accountId || !siteId || siteId === mainSiteId(accountId)) return false;
  await db().sql`DELETE FROM site_domains WHERE account_id = ${accountId} AND site_id = ${siteId}`;
  const rows = (await db().sql`
    DELETE FROM sites WHERE account_id = ${accountId} AND id = ${siteId} RETURNING id
  `) as Array<{ id: string }>;
  return rows.length > 0;
}

export async function readSite(accountId: string, siteId: string): Promise<SiteRecord | null> {
  if (!accountId || !siteId) return null;
  const rows = (await db().sql`
    SELECT document, published_document, published_at, updated_at
    FROM sites
    WHERE account_id = ${accountId} AND id = ${siteId}
    LIMIT 1
  `) as SiteRow[];
  return rows[0] ? siteFromRow(rows[0]) : null;
}

export async function listSitePages(accountId: string, siteId: string): Promise<SitePageRecord[]> {
  if (!accountId || !siteId) return [];
  const rows = (await db().sql`
    SELECT id, slug, title, kind, in_nav, sort_order, document, published_document, published_at, updated_at
    FROM site_pages
    WHERE account_id = ${accountId} AND site_id = ${siteId} AND document IS NOT NULL
    ORDER BY sort_order ASC, created_at ASC
  `) as PageRow[];
  return rows.map(pageFromRow);
}

/**
 * Every picture in the business's site-media folder that something still shows:
 * a page of any of its websites, in its draft or its published copy (including pages the draft has
 * dropped), a product in the shop, something to hire, or the gift card artwork.
 *
 * The bucket is shared. Billing's product pictures, the photos of what is
 * hired out and the gift card are uploaded to it too, so the sweep after a site save has to know about them,
 * or it deletes a shop's pictures an hour after they were added.
 */
export async function siteImageUrlsInUse(accountId: string): Promise<string[]> {
  if (!accountId) return [];
  const [pages, products, hireItems, giftCard] = await Promise.all([
    db().sql`
      SELECT document, published_document
      FROM site_pages
      WHERE account_id = ${accountId}
    ` as Promise<Array<Pick<PageRow, "document" | "published_document">>>,
    db().sql`
      SELECT image_urls, gift_card_design
      FROM billing_products_services
      WHERE account_id = ${accountId}
        AND (image_urls <> '[]'::jsonb OR gift_card_design IS NOT NULL)
    ` as Promise<Array<{ image_urls: unknown; gift_card_design: unknown }>>,
    db().sql`
      SELECT image_urls
      FROM hire_items
      WHERE account_id = ${accountId} AND image_urls <> '[]'::jsonb
    ` as Promise<Array<{ image_urls: unknown }>>,
    db().sql`
      SELECT value
      FROM settings
      WHERE account_id = ${accountId} AND key = ${GIFT_CARD_SETTING}
    ` as Promise<Array<{ value: string }>>,
  ]);
  const urlsOf = (document: unknown) => (document ? sitePageImageUrls(cleanSitePageContent(parseJson(document))) : []);
  return [
    ...pages.flatMap((row) => [...urlsOf(row.document), ...urlsOf(row.published_document)]),
    ...products.flatMap((row) => [...cleanImageUrls(row.image_urls), cleanOwnGiftCardDesign(row.gift_card_design)?.imageUrl || ""]).filter(Boolean),
    ...hireItems.flatMap((row) => cleanImageUrls(row.image_urls)),
    ...giftCard.map((row) => parseGiftCardDesign(row.value).imageUrl).filter(Boolean),
  ];
}

/**
 * Save the whole draft: the settings and every page, in one transaction.
 *
 * The list sent is the list that remains: a page the coach removed in the
 * editor leaves the draft here, a page without an id is new. The home page
 * must be among them, and no two pages may share an address. The published
 * copies are untouched: a removed page's row stays, without a draft, for as
 * long as the public site still shows it.
 *
 * With `expectedUpdatedAt`, the save goes through only if the site has not
 * been saved since the caller read it, so a stale copy in another tab never
 * writes over newer work.
 */
export async function saveSite(
  accountId: string,
  siteId: string,
  input: { settings: unknown; pages: unknown },
  expectedUpdatedAt: string | null = null,
): Promise<{ site: SiteRecord; pages: SitePageRecord[] }> {
  if (!accountId || !siteId) throw new Error("saveSite: accountId and siteId are required");
  const settings = cleanSiteSettings(input.settings);
  const rawPages = Array.isArray(input.pages) ? input.pages.slice(0, 60) : [];
  const pages = rawPages.map((entry, index) => {
    const raw = (entry || {}) as Record<string, unknown>;
    return { ...cleanSitePageMeta(raw, index), sortOrder: index, content: cleanSitePageContent(raw.content) };
  });
  if (!pages.some((page) => page.slug === HOME_PAGE_SLUG)) throw new SiteInputError("The home page cannot be removed.");
  const slugs = new Set<string>();
  for (const page of pages) {
    if (slugs.has(page.slug)) throw new SiteInputError(`Two pages have the address "${page.slug}". Give one of them another address.`);
    slugs.add(page.slug);
  }

  const client = await db().pool.connect();
  try {
    await client.query("BEGIN");
    if (expectedUpdatedAt) {
      const current = (await client.query(`SELECT updated_at FROM sites WHERE account_id = $1 AND id = $2 FOR UPDATE`, [accountId, siteId])).rows[0] as Pick<SiteRow, "updated_at"> | undefined;
      if (current && iso(current.updated_at) !== expectedUpdatedAt) throw new SiteChangedError();
    }
    // Only the main site is made by its first save; any other was made when it was added.
    const written = await client.query(
      siteId === mainSiteId(accountId)
        ? `INSERT INTO sites (id, account_id, document, updated_at)
           VALUES ($2, $1, $3::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET document = EXCLUDED.document, updated_at = NOW()
           WHERE sites.account_id = $1
           RETURNING id`
        : `UPDATE sites SET document = $3::jsonb, updated_at = NOW() WHERE account_id = $1 AND id = $2 RETURNING id`,
      [accountId, siteId, JSON.stringify(settings)],
    );
    if (!written.rows.length) throw new SiteNotFoundError();
    const existing = new Set(
      ((await client.query(`SELECT id FROM site_pages WHERE account_id = $1 AND site_id = $2`, [accountId, siteId])).rows as Array<{ id: string }>).map((row) => row.id),
    );
    const ids = pages.map((page) => (page.id && existing.has(page.id) ? page.id : `page-${token(9)}`));
    // The address index is unique per site, so rows that are going must
    // go (or step off their address, when a published copy keeps them) before
    // the new ones take their addresses, and rows that stay step aside first,
    // in case two of them swap addresses.
    await client.query(`DELETE FROM site_pages WHERE account_id = $1 AND site_id = $3 AND NOT (id = ANY($2::text[])) AND published_document IS NULL`, [accountId, ids, siteId]);
    await client.query(`UPDATE site_pages SET document = NULL, slug = '~' || id, updated_at = NOW() WHERE account_id = $1 AND site_id = $3 AND NOT (id = ANY($2::text[]))`, [accountId, ids, siteId]);
    const staying = ids.filter((id) => existing.has(id));
    if (staying.length) {
      await client.query(`UPDATE site_pages SET slug = '~' || id WHERE account_id = $1 AND id = ANY($2::text[])`, [accountId, staying]);
    }
    for (const [index, page] of pages.entries()) {
      const id = ids[index];
      await client.query(
        `INSERT INTO site_pages (id, account_id, slug, title, kind, in_nav, sort_order, document, site_id, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, NOW())
         ON CONFLICT (id) DO UPDATE
           SET slug = EXCLUDED.slug,
               title = EXCLUDED.title,
               kind = EXCLUDED.kind,
               in_nav = EXCLUDED.in_nav,
               sort_order = EXCLUDED.sort_order,
               document = EXCLUDED.document,
               updated_at = NOW()
         WHERE site_pages.account_id = $2 AND site_pages.site_id = $9`,
        [id, accountId, page.slug, page.title, page.kind, page.inNav, page.sortOrder, JSON.stringify(page.content), siteId],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string })?.code === "23505") {
      throw new PageSlugTakenError("Two pages have the same address. Give one of them another address.");
    }
    throw error;
  } finally {
    client.release();
  }
  const [site, saved] = await Promise.all([readSite(accountId, siteId), listSitePages(accountId, siteId)]);
  return { site: site!, pages: saved };
}

/**
 * Make the draft the site strangers see: the settings and every page at
 * once. Each page's meta rides along in its published copy, so a title or
 * address changed afterwards stays private until the next publish. A page
 * the draft dropped goes now. With `expectedUpdatedAt`, the publish goes
 * through only if the draft is the one the caller last saw.
 */
export async function publishSite(accountId: string, siteId: string, expectedUpdatedAt: string | null = null): Promise<boolean> {
  if (!accountId || !siteId) return false;
  if (expectedUpdatedAt) {
    const current = await readSite(accountId, siteId);
    if (current && current.updatedAt !== expectedUpdatedAt) throw new SiteChangedError();
  }
  // A site with no pages yet has nothing to publish.
  if (!(await listSitePages(accountId, siteId)).length) return false;
  await db().sql`DELETE FROM site_pages WHERE account_id = ${accountId} AND site_id = ${siteId} AND document IS NULL`;
  const rows = (await db().sql`
    UPDATE sites
    SET published_document = document, published_at = NOW(), updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${siteId}
    RETURNING id
  `) as Array<{ id: string }>;
  if (!rows.length) return false;
  await db().sql`
    UPDATE site_pages
    SET published_document = document || jsonb_build_object('slug', slug, 'title', title, 'kind', kind, 'inNav', in_nav, 'sortOrder', sort_order),
        published_at = NOW(),
        updated_at = NOW()
    WHERE account_id = ${accountId} AND site_id = ${siteId}
  `;
  return true;
}

/** Take the site down. The drafts stay, so publishing again is one click. */
export async function unpublishSite(accountId: string, siteId: string): Promise<boolean> {
  if (!accountId || !siteId) return false;
  const rows = (await db().sql`
    UPDATE sites
    SET published_document = NULL, published_at = NULL, updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${siteId}
    RETURNING id
  `) as Array<{ id: string }>;
  if (!rows.length) return false;
  await db().sql`
    UPDATE site_pages
    SET published_document = NULL, published_at = NULL, updated_at = NOW()
    WHERE account_id = ${accountId} AND site_id = ${siteId}
  `;
  // A page that was only still around for its published copy has nothing left.
  await db().sql`DELETE FROM site_pages WHERE account_id = ${accountId} AND site_id = ${siteId} AND document IS NULL`;
  return true;
}

export type PublishedSite = {
  settings: SiteSettings;
  /** Every published page's card, in menu order. */
  pages: SitePageCard[];
  /** The page asked for, or null when there is none at that address. */
  page: SitePage | null;
};

/**
 * The published site, and one of its pages. The drafts never leave the
 * account's own session. A page's meta comes from its published copy (see
 * publishSite); a copy from before that carried it falls back to the columns.
 */
export async function readPublishedSite(accountId: string, siteId: string, slug: string): Promise<PublishedSite | null> {
  if (!accountId || !siteId) return null;
  const site = await readSite(accountId, siteId);
  if (!site?.publishedSettings) return null;
  const pages = await listPublishedPages(accountId, siteId);
  const wanted = slug || HOME_PAGE_SLUG;
  const page = pages.find((candidate) => candidate.slug === wanted) || null;
  return {
    settings: site.publishedSettings,
    pages: pages.map(sitePageCard),
    page,
  };
}

/** Every published page with its content, in menu order. Empty for a site that is not public. */
export async function listPublishedPages(accountId: string, siteId: string): Promise<SitePage[]> {
  if (!accountId || !siteId) return [];
  const rows = (await db().sql`
    SELECT id, slug, title, kind, in_nav, sort_order, published_document
    FROM site_pages
    WHERE account_id = ${accountId} AND site_id = ${siteId} AND published_document IS NOT NULL
    ORDER BY sort_order ASC, created_at ASC
  `) as Array<Pick<PageRow, "id" | "slug" | "title" | "kind" | "in_nav" | "sort_order" | "published_document">>;
  return rows.map((row) => {
    const published = parseJson(row.published_document) as Record<string, unknown>;
    const meta = cleanSitePageMeta({
      id: row.id,
      slug: published.slug ?? row.slug,
      title: published.title ?? row.title,
      kind: published.kind ?? row.kind,
      inNav: published.inNav ?? row.in_nav,
      sortOrder: published.sortOrder ?? row.sort_order,
    });
    return { ...meta, content: cleanSitePageContent(published) };
  });
}

// --- Messages from the contact form -----------------------------------------

export type SiteFormMessage = { name: string; email: string; phone: string; message: string; pageSlug: string };

/** Keep a stranger's message. Returns its id, which the email carries as its idempotency key. */
export async function saveSiteFormMessage(accountId: string, input: SiteFormMessage): Promise<string> {
  if (!accountId) throw new Error("saveSiteFormMessage: accountId is required");
  const id = `msg-${token(9)}`;
  await db().sql`
    INSERT INTO site_form_messages (id, account_id, page_slug, name, email, phone, message)
    VALUES (${id}, ${accountId}, ${input.pageSlug}, ${input.name}, ${input.email}, ${input.phone}, ${input.message})
  `;
  return id;
}

export async function markSiteFormMessageEmailed(accountId: string, id: string): Promise<void> {
  if (!accountId || !id) return;
  await db().sql`UPDATE site_form_messages SET emailed = true WHERE account_id = ${accountId} AND id = ${id}`;
}

// --- Domains ----------------------------------------------------------------

export async function listSiteDomains(accountId: string, siteId: string): Promise<SiteDomainRecord[]> {
  if (!accountId || !siteId) return [];
  const rows = (await db().sql`
    SELECT id, account_id, site_id, hostname, verification_token, status, last_checked_at, last_error, attached_at, created_at
    FROM site_domains
    WHERE account_id = ${accountId} AND site_id = ${siteId}
    ORDER BY created_at ASC
  `) as DomainRow[];
  return rows.map(domainFromRow);
}

export async function readSiteDomain(accountId: string, id: string): Promise<SiteDomainRecord | null> {
  if (!accountId || !id) return null;
  const rows = (await db().sql`
    SELECT id, account_id, site_id, hostname, verification_token, status, last_checked_at, last_error, attached_at, created_at
    FROM site_domains
    WHERE account_id = ${accountId} AND id = ${id}
    LIMIT 1
  `) as DomainRow[];
  return rows[0] ? domainFromRow(rows[0]) : null;
}

/**
 * The business and the website a hostname belongs to, if the hostname is live. Pending and
 * verified domains answer nothing: until the alias is attached, the CDN
 * would not route the hostname here anyway, and a page must not appear on a
 * domain the business has only claimed.
 */
export async function siteForHostname(hostname: string): Promise<{ accountId: string; siteId: string } | null> {
  const clean = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
  if (!clean) return null;
  const rows = (await db().sql`
    SELECT account_id, site_id
    FROM site_domains
    WHERE hostname = ${clean} AND status = 'active'
    LIMIT 1
  `) as Array<{ account_id: string; site_id: string }>;
  return rows[0] ? { accountId: rows[0].account_id, siteId: rows[0].site_id } : null;
}

export class DomainTakenError extends Error {
  status = 409;
  code = "domain_taken";
}

/** Claim a hostname for one of a business's websites. Taken by another business, or another of its websites, is a 409. */
export async function claimSiteDomain(accountId: string, siteId: string, hostname: string): Promise<SiteDomainRecord> {
  if (!accountId || !siteId) throw new Error("claimSiteDomain: accountId and siteId are required");
  const existing = (await db().sql`
    SELECT id, account_id, site_id, hostname, verification_token, status, last_checked_at, last_error, attached_at, created_at
    FROM site_domains
    WHERE hostname = ${hostname}
    LIMIT 1
  `) as DomainRow[];
  if (existing[0]) {
    if (existing[0].account_id === accountId && existing[0].site_id === siteId) return domainFromRow(existing[0]);
    if (existing[0].account_id === accountId) throw new DomainTakenError("That domain is already on another of your websites. Remove it there first.");
    throw new DomainTakenError("That domain is already in use by another business on Clarity.");
  }
  const rows = (await db().sql`
    INSERT INTO site_domains (id, account_id, site_id, hostname, verification_token, status)
    VALUES (${`domain-${token(9)}`}, ${accountId}, ${siteId}, ${hostname}, ${token(18)}, 'pending')
    RETURNING id, account_id, site_id, hostname, verification_token, status, last_checked_at, last_error, attached_at, created_at
  `) as DomainRow[];
  return domainFromRow(rows[0]);
}

export async function updateSiteDomainStatus(
  accountId: string,
  id: string,
  next: { status: SiteDomainStatus; error?: string; attached?: boolean },
): Promise<SiteDomainRecord | null> {
  if (!accountId || !id) return null;
  const rows = (await db().sql`
    UPDATE site_domains
    SET status = ${next.status},
        last_checked_at = NOW(),
        last_error = ${next.error || ""},
        attached_at = CASE WHEN ${next.attached === true} THEN NOW() ELSE attached_at END,
        updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id}
    RETURNING id, account_id, site_id, hostname, verification_token, status, last_checked_at, last_error, attached_at, created_at
  `) as DomainRow[];
  return rows[0] ? domainFromRow(rows[0]) : null;
}

export async function deleteSiteDomain(accountId: string, id: string): Promise<boolean> {
  if (!accountId || !id) return false;
  const rows = (await db().sql`
    DELETE FROM site_domains
    WHERE account_id = ${accountId} AND id = ${id}
    RETURNING id
  `) as Array<{ id: string }>;
  return rows.length > 0;
}
