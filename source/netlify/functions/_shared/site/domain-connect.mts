/**
 * One-click DNS setup, through Domain Connect (domainconnect.org).
 *
 * The manual flow in domains.mts shows the coach two records to copy into
 * their domain provider. Where the provider speaks Domain Connect (GoDaddy,
 * IONOS, Cloudflare and others), this replaces the copying with a window the
 * coach approves in:
 *
 *   discover   a TXT record at _domainconnect.<domain> names the provider's
 *              API. Its settings say where the approval window lives, and it
 *              is asked whether it knows Clarity's template.
 *   apply      the coach is sent to the provider with the template's one
 *              variable (the verification token). They log in and approve;
 *              the provider writes the same two records the manual flow asks
 *              for, then sends the window back to Clarity.
 *
 * Nothing changes after that: "Check DNS" finds the records and attaches the
 * domain exactly as if they had been typed by hand. A provider that does not
 * know the template is simply not offered, and the coach sees the records.
 *
 * The templates themselves are in docs/domain-connect/. They name the public
 * key's home (syncPubKeyDomain), so every request must be signed: without the
 * private key in DOMAIN_CONNECT_PRIVATE_KEY this is switched off.
 */

import { createSign } from "node:crypto";

import { trimmedEnv } from "../values.mts";
import { isApexDomain, lookupDns, type DnsLookup } from "./domains.mts";

/** Clarity, as the templates name it. Must match the files in docs/domain-connect/. */
export const DOMAIN_CONNECT_PROVIDER_ID = "claritygolf.app";
/** A subdomain gets a CNAME, an apex an A record: one template each. */
export const DOMAIN_CONNECT_SUBDOMAIN_SERVICE = "website";
export const DOMAIN_CONNECT_APEX_SERVICE = "website-apex";
/** The page the provider sends the window back to. It tells the opener and closes. */
export const DOMAIN_CONNECT_RETURN_PATH = "/domain-connected.html";

function privateKey(): string {
  // An environment variable cannot hold real new lines everywhere; "\n" typed
  // out is accepted too.
  return trimmedEnv("DOMAIN_CONNECT_PRIVATE_KEY").replace(/\\n/g, "\n");
}

/** The DNS label, under syncPubKeyDomain, that the public key is published at. */
function keyHost(): string {
  return trimmedEnv("DOMAIN_CONNECT_KEY_HOST") || "_dck1";
}

/** True when this installation can offer one-click setup at all. */
export function domainConnectConfigured(): boolean {
  return Boolean(privateKey());
}

/**
 * A hostname as the provider wants it: the registered domain, and the part in
 * front of it ("" for the domain itself). www.yourclub.co.uk is
 * { domain: "yourclub.co.uk", host: "www" }.
 */
export function splitHostname(hostname: string): { domain: string; host: string } {
  const labels = hostname.split(".");
  for (let start = 0; start < labels.length - 1; start += 1) {
    const candidate = labels.slice(start).join(".");
    if (isApexDomain(candidate)) return { domain: candidate, host: labels.slice(0, start).join(".") };
  }
  return { domain: hostname, host: "" };
}

export type DomainConnectProvider = {
  /** The provider's name, as it wants to be shown: "GoDaddy". */
  name: string;
  /** Where the approval window lives. */
  syncUrl: string;
  /** The window size the provider asks for. */
  width: number;
  height: number;
};

type ConnectFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** An https address with a real domain name for a host, or "". What a DNS record says is not trusted to be one. */
function httpsUrl(value: unknown): string {
  try {
    const url = new URL(String(value ?? ""));
    if (url.protocol !== "https:" || !isDomainName(url.hostname)) return "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function isDomainName(host: string): boolean {
  if (!host.includes(".") || host.length > 253) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  return host.split(".").every((label) => /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?$/i.test(label));
}

function windowSize(value: unknown, fallback: number): number {
  const size = Math.round(Number(value));
  return Number.isFinite(size) && size >= 320 && size <= 1600 ? size : fallback;
}

function serviceFor(host: string): string {
  return host ? DOMAIN_CONNECT_SUBDOMAIN_SERVICE : DOMAIN_CONNECT_APEX_SERVICE;
}

/**
 * The provider that manages this hostname's DNS, if it speaks Domain Connect
 * and knows Clarity's template. Null for every other case, including a
 * provider that cannot be reached: the manual records are always there.
 */
export async function discoverDomainConnect(
  hostname: string,
  lookup: DnsLookup = lookupDns,
  doFetch: ConnectFetch = fetch,
): Promise<DomainConnectProvider | null> {
  const { domain, host } = splitHostname(hostname);
  try {
    const [apiHost] = await lookup(`_domainconnect.${domain}`, "TXT");
    if (!apiHost || !isDomainName(apiHost.trim())) return null;

    const settingsResponse = await doFetch(`https://${apiHost.trim()}/v2/${domain}/settings`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(6000),
    });
    if (!settingsResponse.ok) return null;
    const settings = (await settingsResponse.json()) as Record<string, unknown>;
    const syncUrl = httpsUrl(settings.urlSyncUX);
    const apiUrl = httpsUrl(settings.urlAPI);
    if (!syncUrl || !apiUrl) return null;

    // 200 means the provider has the template; anything else means it has not
    // taken it on (yet), and sending the coach there would show them an error.
    const templateResponse = await doFetch(
      `${apiUrl}/v2/domainTemplates/providers/${DOMAIN_CONNECT_PROVIDER_ID}/services/${serviceFor(host)}`,
      { signal: AbortSignal.timeout(6000) },
    );
    if (!templateResponse.ok) return null;

    return {
      name: String(settings.providerDisplayName || settings.providerName || "").trim().slice(0, 60) || domain,
      syncUrl,
      width: windowSize(settings.width, 750),
      height: windowSize(settings.height, 750),
    };
  } catch (error) {
    console.warn("domain_connect:discovery_failed", hostname, error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * The address of the provider's approval window for this hostname: the
 * template, its variable, where to come back to, and the signature over all
 * of it. `key` is injectable for the tests.
 */
export function domainConnectApplyUrl(
  provider: DomainConnectProvider,
  hostname: string,
  token: string,
  returnUrl: string,
  key: string = privateKey(),
): string {
  const { domain, host } = splitHostname(hostname);
  const params = new URLSearchParams({ domain });
  if (host) params.set("host", host);
  params.set("token", token);
  params.set("redirect_uri", returnUrl);
  // The signature covers the query string exactly as it is sent, before the
  // two parameters that carry the signature itself.
  const query = params.toString();
  const signature = createSign("RSA-SHA256").update(query).sign(key, "base64");
  return (
    `${provider.syncUrl}/v2/domainTemplates/providers/${DOMAIN_CONNECT_PROVIDER_ID}/services/${serviceFor(host)}/apply` +
    `?${query}&sig=${encodeURIComponent(signature)}&key=${encodeURIComponent(keyHost())}`
  );
}
