import { createElement, useCallback, useEffect, useMemo, useState } from "react";

import { AutoSaved, InlineEditProvider, InlineEditRow } from "../shared/InlineEdit";
import {
  ClarityAdmin,
  ClarityAssignManage,
  ClarityInsights,
  ClarityNotifications,
  ClaritySecurity,
  type IconComponent,
} from "../shared/ClarityIcons";
import { t, tn, readerLocale } from "../../lib/i18n";
import { activeTerminology, lowerTerminology } from "../../lib/activeMarket";

/**
 * The Developer tab's connection screen.
 *
 * Organised by direction rather than by feature, because direction is the thing
 * that is actually hard to keep straight when wiring two systems together:
 *
 *   Webhooks   what they send us      we publish a URL, they give us a secret
 *   API        what we send them      they give us an endpoint and tokens
 *   Mapping    their words → ours     workspace, resources, lesson types
 *   Activity   everything that moved  both directions, newest first
 *   Health     can I use this now
 *
 * Nothing here names a provider. The tabs, the credential fields, the event
 * list and even the word for a "bay" all come from the descriptor the server
 * sends, so a second provider needs a backend adapter and no UI change at all.
 */

type Tab = "webhooks" | "api" | "mapping" | "activity" | "health";
type ActivityFilter = "all" | "bookings" | "purchases" | "problems";

/** One field, resolved by the server into something a browser can draw. */
type Field = {
  key: string;
  type: "copy" | "text" | "secret" | "url" | "choice" | "oauth";
  label: string;
  help: string;
  required: boolean | "one-of";
  group: string;
  defaultValue: string;
  choices: Array<{ value: string; label: string }>;
  set: boolean;
  length: number;
  fingerprint: string;
  value: string;
  hasSurroundingWhitespace: boolean;
  /** This business may type a value in (an owner or admin, on its own connection). */
  editable?: boolean;
  /** Where the current value came from: saved by this business, or the site's environment. */
  source?: "saved" | "environment" | "";
};

type Connection = {
  kind: "webhook-in" | "api-token" | "api-key-pair" | "oauth2" | "service-link";
  title: string;
  summary: string;
  transport: string;
  events: Array<{ id: string; label: string; note?: string }>;
  operations: Array<{ id: string; label: string }>;
  signatureRecipe: string;
  /** oauth2: where Connect starts the sign-in. */
  connectPath: string;
  fields: Field[];
};
type Capabilities = {
  sourceType: string; label: string;
  createExternally: boolean; rescheduleExternally: boolean; cancelExternally: boolean;
  receiveCreatedEvents: boolean; receiveUpdatedEvents: boolean; receiveCancelledEvents: boolean;
  writeBlockedReason?: string;
};
type SetupState = {
  integration: {
    id: string; label: string; category: string; summary: string; docsUrl: string;
    vocabulary: { workspace: string; resource: string };
    /** Only a booking provider has these; the rest are outbound only. */
    capabilities: Capabilities | null;
    configured: boolean; missing: string[]; needsAuthorisation: boolean;
    /** True when this business saves its own credentials for it here. */
    editable?: boolean;
  };
  connections: Connection[];
};

type SaveCredentials = (values: Record<string, string | null>) => Promise<string | null>;

type ResourceProfile = { id: string; name: string; handedness: "standard" | "left"; resourceIds: string[]; serviceIds: string[] };
type PendingSummary = { count: number; oldest: string | null; newest: string | null };
type Workspace = { id: string; name: string; type: string; events: number; lastSeen: string | null; firstSeen: string | null };
type PassPurchase = {
  id: string; event_type: string; external_purchase_id: string | null; sale_number: string | null;
  member_email: string | null; member_name: string | null; person_id: string | null;
  item_name: string | null; quantity: number | string | null; amount_cents: number | null; currency: string | null;
  purchased_at: string; paid_at: string | null;
  is_pass: boolean; classification: "pass" | "not_pass" | "unknown"; rawPayload: unknown;
};
type IntegrationState = {
  mappings: any[]; catalog: { services: any[]; locations: any[]; coaches: any[] };
  events: any[]; workspaces?: Workspace[]; pending?: PendingSummary; purchases?: PassPurchase[];
};

/** Events that never reached a conclusion, so the panel can retry them. */
const UNPROCESSED = ["received", "stored", "failed"];

const newProfile = (number = 1, resourceIds: string[] = []): ResourceProfile => ({
  id: `resource-${Date.now()}-${number}`,
  name: number === 1 ? "Standard lessons" : `Resource profile ${number}`,
  handedness: "standard",
  resourceIds,
  serviceIds: [],
});

function formatAmount(row: { amount_cents: number | null; currency: string | null }) {
  if (row.amount_cents == null) return t("Amount unknown");
  const amount = (row.amount_cents / 100).toFixed(2);
  // A sale event may carry no currency, so a bare amount is normal rather than
  // missing.
  return row.currency ? `${row.currency} ${amount}` : amount;
}

/** "2 x" for a multi-quantity sale; nothing at all for a single one. */
function formatQuantity(quantity: number | string | null) {
  const value = Number(quantity);
  return Number.isFinite(value) && value > 1 ? `${value % 1 === 0 ? value : value.toFixed(2)} x ` : "";
}

/**
 * Why a purchase has no Clarity client against it.
 *
 * Some providers omit the buyer's email on a product sale and send only a
 * display name, so it can never auto-link, and saying "Not matched" would read
 * as a fault rather than a fact about the payload.
 */
function clientLabel(row: PassPurchase) {
  if (row.person_id) return t("Linked");
  if (row.member_email) return t("Not matched");
  return t("No email in payload");
}

function safeJson(value: unknown) {
  try { return JSON.stringify(value ?? {}, null, 2); } catch { return t("Unable to display payload."); }
}

function since(iso: string | null) {
  if (!iso) return t("never");
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days > 1) return t("{days} days ago", { days });
  const hours = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (hours >= 1) return hours === 1 ? t("1 hour ago") : t("{hours} hours ago", { hours });
  return t("just now");
}

/**
 * One thing to copy into the other system.
 *
 * Read-only by construction. These are facts about Clarity — you never type
 * them, so you can never type them wrong.
 */
function CopyField({ label, value, help }: { label: string; value: string; help?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <label className="integration-credential">
      <span className="credential-label">
        {label}
        <button
          className="credential-copy"
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            });
          }}
          type="button"
        >
          {copied ? t("Copied") : t("Copy")}
        </button>
      </span>
      <input readOnly value={value} />
      {help ? <small>{help}</small> : null}
    </label>
  );
}

/**
 * Sends the coach to the provider's sign-in.
 *
 * The connect endpoint hands back the sign-in URL rather than redirecting, so a
 * plain link would land on a page of JSON.
 */
function OAuthConnect({ label, help, path }: { label: string; help: string; path: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function connect() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      const data = (await response.json().catch(() => ({}))) as { authUrl?: string; message?: string };
      if (!response.ok || !data.authUrl) throw new Error(data.message || t("Sign-in is not available right now."));
      window.location.assign(data.authUrl);
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : t("Could not start the sign-in."));
    }
  }
  return (
    <div className="integration-oauth">
      <span className="credential-label">{label}</span>
      <button className="primary-button small" disabled={busy} onClick={() => void connect()} type="button">
        {busy ? t("Opening sign-in…") : t("Connect")}
      </button>
      {error ? <strong className="credential-warning">{error}</strong> : <small>{help}</small>}
    </div>
  );
}

/**
 * One credential's state, never its value when it is a secret.
 *
 * Length and fingerprint are shown for a specific reason: a secret pasted with
 * a trailing newline is invisible behind a row of dots and rejects every
 * delivery. A length one longer than expected gives it away immediately.
 */
function CredentialField({ credential, onSave }: { credential: Field; onSave?: SaveCredentials }) {
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const editable = Boolean(credential.editable && onSave);
  const status = credential.set
    ? credential.type === "secret"
      ? credential.source === "environment"
        ? t("Set · {length} chars · {fingerprint} · from the site's environment", { length: credential.length, fingerprint: credential.fingerprint })
        : t("Set · {length} chars · {fingerprint}", { length: credential.length, fingerprint: credential.fingerprint })
      : credential.value
    : credential.required === true
      ? t("Not set — required")
      : credential.required === "one-of"
        // Not "required", because a partner field may already satisfy it, and
        // marking both red when one is set is how a working setup reads broken.
        ? t("Not set — or use the field beside it")
        : t("Not set");
  return (
    <label className={`integration-credential${credential.set ? "" : credential.required === true ? " missing" : " optional"}`}>
      <span className="credential-label">
        {credential.label}
        <code>{credential.key}</code>
      </span>
      <input readOnly value={status} />
      {editable ? (
        <form
          className="credential-edit"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!draft.trim()) return;
            setSaving(true);
            const failure = await onSave!({ [credential.key]: draft });
            setSaving(false);
            setError(failure || "");
            if (!failure) setDraft("");
          }}
        >
          {credential.type === "choice" && credential.choices.length ? (
            <select value={draft} onChange={(event) => setDraft(event.target.value)} aria-label={credential.label}>
              <option value="">{t("Choose…")}</option>
              {credential.choices.map((choice) => (
                <option key={choice.value} value={choice.value}>{choice.label}</option>
              ))}
            </select>
          ) : (
            <input
              aria-label={credential.label}
              autoComplete="off"
              onChange={(event) => setDraft(event.target.value)}
              placeholder={credential.set ? t("Paste a new value to replace it") : t("Paste your {label}", { label: credential.label.toLowerCase() })}
              spellCheck={false}
              type={credential.type === "secret" ? "password" : "text"}
              value={draft}
            />
          )}
          <button className="credential-copy" disabled={saving || !draft.trim()} type="submit">
            {saving ? t("Saving…") : t("Save")}
          </button>
          {credential.set && credential.source === "saved" ? (
            <button
              className="credential-copy"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                const failure = await onSave!({ [credential.key]: null });
                setSaving(false);
                setError(failure || "");
              }}
              type="button"
            >{t("Clear")}</button>
          ) : null}
        </form>
      ) : null}
      {error ? <strong className="credential-warning">{error}</strong> : null}
      {credential.hasSurroundingWhitespace ? (
        <strong className="credential-warning">{t("This value has a space or newline around it. That is enough on its own to make every request fail — re-paste it.")}</strong>
      ) : null}
      <small>{credential.help}</small>
      {!credential.set && credential.defaultValue ? <small>{t("Default if left unset:")}{" "}<code>{credential.defaultValue}</code></small> : null}
    </label>
  );
}

/** Where these values live, which differs for a coach's own connection and Clarity's. */
function CredentialsNote({ editable }: { editable: boolean }) {
  return editable ? (
    <div className="integration-note">
      <strong>{t("Saved to this business")}</strong>
      <span>{t("What you paste here belongs to this business alone and is stored encrypted. No other business on Clarity can use it or see it, and a secret is never shown back — only its length and a short fingerprint, so you can tell two apart.")}</span>
    </div>
  ) : (
    <div className="integration-note">
      <strong>{t("Part of Clarity itself")}</strong>
      <span>{t("These are set where the site is deployed rather than here. This screen reports what is set and what is missing; it deliberately never shows a secret back to you.")}</span>
    </div>
  );
}

export default function IntegrationPanel({ integrationId }: { integrationId: string }) {
  const [tab, setTab] = useState<Tab>("webhooks");
  const [tabReady, setTabReady] = useState(false);
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [setupError, setSetupError] = useState("");
  const [integration, setIntegration] = useState<IntegrationState | null>(null);
  const [integrationError, setIntegrationError] = useState("");
  const [resourceError, setResourceError] = useState("");
  const [profiles, setProfiles] = useState<ResourceProfile[]>([]);
  const [resourceServices, setResourceServices] = useState<any[]>([]);
  const [resourceConfig, setResourceConfig] = useState<Record<string, any>>({});
  const [mappingDraft, setMappingDraft] = useState({ enabled: false, locationId: "", defaultCoachId: "", emailBehaviour: "none" });
  // Rule 06: every control on these two panels commits on its own, so what is
  // tracked is when it last landed and whether it failed — not whether a
  // button should be enabled.
  const [busy, setBusy] = useState<"" | "mapping" | "resources">("");
  const [savedAt, setSavedAt] = useState<{ mapping: number | null; resources: number | null }>({
    mapping: null,
    resources: null,
  });
  const [replayDays, setReplayDays] = useState(7);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  const [replaying, setReplaying] = useState(false);
  const [replayResult, setReplayResult] = useState("");

  const loadSetup = useCallback(async () => {
    try {
      const response = await fetch(`/api/integration-setup?id=${encodeURIComponent(integrationId)}`, { credentials: "same-origin", cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.message || payload?.error || t("Setup returned {status}.", { status: response.status }));
      setSetup(payload);
      setSetupError("");
    } catch (error) {
      setSetupError(error instanceof Error ? error.message : t("Connection details could not load."));
    }
  }, [integrationId]);

  /** Save this business's own values; returns an error message, or null. */
  const saveCredentials = useCallback<SaveCredentials>(async (values) => {
    try {
      const response = await fetch(`/api/integration-setup?id=${encodeURIComponent(integrationId)}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ values }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) return payload?.message || payload?.error || t("That could not be saved.");
      setSetup(payload);
      return null;
    } catch {
      return t("That could not be saved. Check your connection and try again.");
    }
  }, [integrationId]);

  const loadIntegration = useCallback(async () => {
    try {
      const response = await fetch("/api/external-bookings", { credentials: "same-origin", cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.message || payload?.error || t("Feed returned {status}.", { status: response.status }));
      setIntegration(payload);
      setIntegrationError("");
      const mapping = payload.mappings?.[0] || {};
      setMappingDraft({
        enabled: mapping.enabled === true,
        locationId: mapping.location_id || "",
        defaultCoachId: mapping.default_coach_id || "",
        emailBehaviour: mapping.email_behaviour || "none",
      });
    } catch (error) {
      setIntegrationError(error instanceof Error ? error.message : t("The event feed could not load."));
    }
  }, []);

  const loadResources = useCallback(async () => {
    try {
      const [response, servicesResponse] = await Promise.all([
        fetch("/api/optix-booking-type-settings", { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/services", { credentials: "same-origin", cache: "no-store" }),
      ]);
      const payload = await response.json().catch(() => ({}));
      const servicesPayload = await servicesResponse.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.message || payload?.error || t("Resource settings returned {status}.", { status: response.status }));
      if (servicesResponse.ok && Array.isArray(servicesPayload?.services)) setResourceServices(servicesPayload.services);
      setResourceConfig(payload.config || {});
      setProfiles(Array.isArray(payload.profiles) && payload.profiles.length ? payload.profiles : [newProfile()]);
      setResourceError("");
    } catch (error) {
      setResourceError(error instanceof Error ? error.message : t("Resource settings could not load."));
      setProfiles((current) => current.length ? current : [newProfile()]);
    }
  }, []);

  useEffect(() => { void Promise.all([loadSetup(), loadIntegration(), loadResources()]); }, [loadSetup, loadIntegration, loadResources]);

  // Land on a pane this integration has. Defaulting to "webhooks" for one that
  // does not receive anything opens on a blank screen.
  useEffect(() => {
    if (!setup || tabReady) return;
    const first = setup.connections.find((connection) => connection.kind === "webhook-in") ? "webhooks" : "api";
    setTab(first);
    setTabReady(true);
  }, [setup, tabReady]);

  // /api/services is normalized, so it always includes the reserved External
  // Booking lesson type; the raw settings catalog only has it after a save.
  const services = resourceServices.length ? resourceServices : integration?.catalog?.services || [];
  const mapping = integration?.mappings?.[0] || null;
  const events = integration?.events || [];
  const pending: PendingSummary = integration?.pending || { count: 0, oldest: null, newest: null };
  const purchases = integration?.purchases || [];
  const workspaces = integration?.workspaces || [];

  // Falls back to a noun that reads correctly inside a sentence. It used to be
  // "Integration", which turned the API tab's hint into "What we send
  // Integration" any time the descriptor had not loaded — which is exactly when
  // somebody is looking at this screen.
  const providerLabel = setup?.integration?.label || "this connection";
  const words = setup?.integration?.vocabulary || { workspace: "workspace", resource: "resource" };
  // A connection is a set of fields, and an integration has one or more. The
  // panes read whichever ones exist rather than assuming both — Resend has no
  // webhook, Akahu has no inbound anything.
  const inbound = setup?.connections.find((connection) => connection.kind === "webhook-in") || null;
  const outbound = setup?.connections.find((connection) => connection.kind !== "webhook-in") || null;
  // Mapping, Activity and Health are about events arriving. Only a booking
  // provider has any, so for the other five those panes would be three empty
  // screens claiming something is wrong.
  const receivesEvents = Boolean(setup?.integration?.capabilities);
  const resourceWord = words.resource;
  const terms = activeTerminology();
  const lc = lowerTerminology(terms);

  const mappedIds = useMemo(
    () => new Set((integration?.mappings || []).map((row: any) => String(row.workspace_id))),
    [integration],
  );
  // Anything not mapped as the lesson workspace is a bookable resource. Derived
  // rather than listed, so a new bay appears on its own the first time it is
  // booked instead of waiting for someone to edit a constant.
  const resourceWorkspaces = useMemo(
    () => workspaces.filter((workspace) => !mappedIds.has(workspace.id)),
    [workspaces, mappedIds],
  );
  const workspaceName = (id: string) => workspaces.find((workspace) => workspace.id === id)?.name || id;
  const workspaceLabel = (workspace: Workspace) => workspace.type ? `${workspace.name} · ${workspace.type}` : workspace.name;

  const failedCount = useMemo(() => events.filter((event) => event.processing_status === "failed").length, [events]);
  const lastDelivery = events[0]?.received_at || null;

  const purchaseRows = useMemo(
    () => purchases.filter((row) => activityFilter === "problems" ? row.classification === "unknown" : true),
    [purchases, activityFilter],
  );
  const eventRows = useMemo(
    () => events.filter((event) => activityFilter === "problems"
      ? event.processing_status === "failed" || UNPROCESSED.includes(event.processing_status)
      : true),
    [events, activityFilter],
  );
  const showEvents = activityFilter === "all" || activityFilter === "bookings" || activityFilter === "problems";
  const showPurchases = activityFilter === "all" || activityFilter === "purchases" || activityFilter === "problems";

  const missingRequired = useMemo(() => {
    return (setup?.connections || []).flatMap((connection) => connection.fields)
      .filter((field) => field.required === true && !field.set && field.type !== "copy" && field.type !== "oauth");
  }, [setup]);
  const whitespaceProblems = useMemo(() => {
    return (setup?.connections || []).flatMap((connection) => connection.fields)
      .filter((field) => field.hasSurroundingWhitespace);
  }, [setup]);

  // Age, not count. One event stuck for three days matters more than fifty that
  // arrived in the last hour, and only age tells you something is wrong.
  const pendingAgeDays = pending.oldest
    ? Math.floor((Date.now() - new Date(pending.oldest).getTime()) / 86_400_000)
    : 0;
  const queueStuck = pending.count > 0 && pendingAgeDays >= 1;

  const attention = Boolean(setupError || integrationError || resourceError || missingRequired.length || whitespaceProblems.length || failedCount || queueStuck);

  function patchProfile(id: string, patch: Partial<ResourceProfile>) {
    void commitResources(profiles.map((profile) => profile.id === id ? { ...profile, ...patch } : profile));
  }

  function moveResource(profile: ResourceProfile, index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= profile.resourceIds.length) return;
    const resourceIds = [...profile.resourceIds];
    [resourceIds[index], resourceIds[target]] = [resourceIds[target], resourceIds[index]];
    patchProfile(profile.id, { resourceIds });
  }

  /**
   * Commit one mapping change the moment it is made.
   *
   * Every control here is a toggle or a picker, and Rule 06 is explicit that
   * those never get a Save button: the change already happened when you made
   * it, so a Save would ask you to confirm something that is already true.
   * What they get instead is the line that says when it landed.
   */
  async function commitMapping(patch: Partial<typeof mappingDraft>) {
    const next = { ...mappingDraft, ...patch };
    setMappingDraft(next);
    setBusy("mapping");
    const response = await fetch("/api/external-bookings", {
      method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: mapping?.workspace_id || "", ...next }),
    });
    const payload = await response.json().catch(() => ({}));
    setBusy("");
    if (!response.ok) {
      return setIntegrationError(payload?.message || payload?.error || t("That change could not be saved."));
    }
    setIntegration(payload.state);
    setIntegrationError("");
    setSavedAt((current) => ({ ...current, mapping: Date.now() }));
  }

  /**
   * Commit the resource profiles as they are edited.
   *
   * Validation used to run when a Save button was pressed, which meant an
   * invalid arrangement could sit on screen indefinitely looking fine. It now
   * runs on every change: an invalid state is refused, said out loud on the
   * line under the panel, and — crucially — not written, so what is stored and
   * what is shown cannot drift apart while somebody thinks about it.
   */
  async function commitResources(nextProfiles: ResourceProfile[], nextConfig = resourceConfig) {
    setProfiles(nextProfiles);
    setResourceConfig(nextConfig);
    if (nextProfiles.some((profile) => !profile.resourceIds.length)) {
      return setResourceError(t("Every profile needs at least one {resourceWord}.", { resourceWord }));
    }
    const assigned = new Set<string>();
    for (const profile of nextProfiles) for (const serviceId of profile.serviceIds) {
      const key = `${profile.handedness}:${serviceId}`;
      if (assigned.has(key)) return setResourceError(t("A lesson type can only use one profile for each handedness."));
      assigned.add(key);
    }
    const config = Object.fromEntries(services.map((service) => {
      const standard = nextProfiles.find((profile) => profile.handedness === "standard" && profile.serviceIds.includes(service.id));
      const left = nextProfiles.find((profile) => profile.handedness === "left" && profile.serviceIds.includes(service.id));
      return [service.id, {
        enabled: Boolean(standard || left),
        autoBook: nextConfig[service.id]?.autoBook === true,
        leftHanded: false,
        preferredResourceIds: standard?.resourceIds || [],
        leftHandedResourceIds: left?.resourceIds || [],
      }];
    }));
    setBusy("resources");
    const response = await fetch("/api/optix-booking-type-settings", {
      method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profiles: nextProfiles, config: { ...nextConfig, ...config } }),
    });
    const payload = await response.json().catch(() => ({}));
    setBusy("");
    if (!response.ok) {
      return setResourceError(payload?.message || payload?.error || t("That change could not be saved."));
    }
    setProfiles(payload.profiles || nextProfiles);
    setResourceConfig(payload.config || config);
    setResourceError("");
    setSavedAt((current) => ({ ...current, resources: Date.now() }));
  }

  async function processPending() {
    setReplaying(true); setReplayResult("");
    const sinceIso = new Date(Date.now() - replayDays * 86_400_000).toISOString();
    const response = await fetch("/api/external-bookings", {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "process-pending", since: sinceIso }),
    });
    const payload = await response.json().catch(() => ({})); setReplaying(false);
    if (!response.ok) return setIntegrationError(payload?.message || payload?.error || t("Pending events could not be processed."));
    setIntegration(payload.state); setIntegrationError("");
    const summary = Object.entries(payload.summary || {}).map(([key, value]) => `${key} ${value}`).join(" · ");
    setReplayResult(tn(payload.attempted || 0, "Processed {count} event{summary}.", "Processed {count} events{summary}.", { summary: summary ? ` — ${summary}` : "" }));
  }

  async function retryEvent(eventKey: string) {
    const response = await fetch("/api/external-bookings", {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "retry", eventKey }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return setIntegrationError(payload?.message || payload?.error || t("Event retry failed."));
    setIntegration(payload.state); setIntegrationError("");
  }

  const TAB_LABELS: Record<Tab, string> = {
    webhooks: t("Webhooks"),
    api: "API",
    mapping: t("Mapping"),
    activity: t("Activity"),
    health: t("Health"),
  };
  const TAB_ICONS: Record<Tab, IconComponent> = {
    webhooks: ClarityNotifications,
    api: ClarityAdmin,
    mapping: ClarityAssignManage,
    activity: ClarityInsights,
    health: ClaritySecurity,
  };
  const TAB_HINTS: Record<Tab, string> = {
    webhooks: t("What {providerLabel} sends us", { providerLabel }),
    api: t("What we send {providerLabel}", { providerLabel }),
    mapping: t("Their words, in yours"),
    activity: t("Everything that moved"),
    health: t("Can I use this right now"),
  };
  // Only the panes this integration actually has. Resend has no webhook and
  // Akahu receives nothing, so showing them five tabs would be three empty
  // screens implying something is missing.
  const tabs: Tab[] = [
    ...(inbound ? (["webhooks"] as Tab[]) : []),
    ...(outbound ? (["api"] as Tab[]) : []),
    ...(receivesEvents ? (["mapping", "activity", "health"] as Tab[]) : []),
  ];

  return (
    <InlineEditProvider>
    <article className="data-card settings-section settings-developer integration-panel">
      <header className="integration-header">
        <div>
          <span>{t("Connection")}</span>
          <h2>{setup?.integration?.label || t("Not connected")}</h2>
          <p>{TAB_HINTS[tab]}</p>
        </div>
        <strong className={attention ? "needs-attention" : ""}>{attention ? t("Needs attention") : t("Ready")}</strong>
      </header>

      <div className="integration-tabs" role="tablist" aria-label={`${providerLabel} connection`}>
        {tabs.map((value) => (
          <button
            key={value}
            className={tab === value ? "active" : ""}
            onClick={() => setTab(value)}
            role="tab"
            aria-selected={tab === value}
            type="button"
          >
            {createElement(TAB_ICONS[value], { size: 16 })}
            {TAB_LABELS[value]}
            {value === "activity" && events.length ? <b>{events.length}</b> : null}
            {value === "health" && attention ? <b>!</b> : null}
          </button>
        ))}
      </div>

      <div className="integration-body">
        {setupError ? <div className="integration-error"><strong>{t("Connection details are unavailable")}</strong>{setupError}</div> : null}

        {/* ---------------- Webhooks: what they send us ------------------- */}
        {tab === "webhooks" ? (
          inbound ? (
            <>
              <div className="integration-note">
                <strong>{t("Inbound")}</strong>
                <span>{t("{providerLabel} posts to Clarity. Copy the two things on the left into {providerLabel2}; paste the two on the right back here. Nothing works until both directions are done.", { providerLabel, providerLabel2: providerLabel })}</span>
              </div>
              <div className="integration-directions">
                <section>
                  <h3>{t("Give these to {providerLabel}", { providerLabel })}</h3>
                  <CopyField
                    label={t("Webhook URL")}
                    value={inbound.fields.find((field) => field.type === "copy" && field.label.includes("URL"))?.value || ""}
                    help={t("Paste into {providerLabel}'s webhook settings. This is the only address Clarity listens on.", { providerLabel })}
                  />
                  <CopyField
                    label={t("Events to subscribe to")}
                    value={inbound.events.map((event) => event.id).join("\n")}
                    help={t("Nothing else is read. Anything not on this list is stored and ignored.")}
                  />
                  <ul className="integration-events">
                    {inbound.events.map((event) => (
                      <li key={event.id}>
                        <code>{event.id}</code>
                        <span>{event.label}</span>
                        {event.note ? <em>{event.note}</em> : null}
                      </li>
                    ))}
                  </ul>
                </section>
                <section>
                  <h3>{t("Paste these from {providerLabel}", { providerLabel })}</h3>
                  {inbound.fields.filter((field) => field.type !== "copy").map((field) => <CredentialField credential={field} key={field.key} onSave={saveCredentials} />)}
                  {inbound.signatureRecipe ? (
                    <label className="integration-credential">
                      <span className="credential-label">{t("Signature recipe")}</span>
                      <input readOnly value={inbound.signatureRecipe} />
                      <small>{t("How every delivery is signed. Shown because this is what silently fails when a secret is pasted with a stray space — a 401 should be readable from here rather than from the source.")}</small>
                    </label>
                  ) : null}
                </section>
              </div>
              <CredentialsNote editable={Boolean(setup?.integration.editable)} />
            </>
          ) : <div className="integration-empty">{t("{providerLabel} does not send Clarity anything.", { providerLabel })}</div>
        ) : null}

        {/* ---------------- API: what we send them ------------------------ */}
        {tab === "api" ? (
          outbound ? (
            <>
              <div className="integration-note">
                <strong>{t("Outbound")}</strong>
                <span>
                  {outbound.summary} {outbound.transport ? `Over ${outbound.transport === "graphql" ? "GraphQL" : "REST"}.` : ""}
                </span>
              </div>
              <div className="integration-directions single">
                <section>
                  <h3>{outbound.kind === "oauth2" ? t("Sign in to {providerLabel}", { providerLabel }) : t("Paste these from {providerLabel}", { providerLabel })}</h3>
                  {outbound.fields.filter((field) => field.type === "copy").map((field) => (
                    <CopyField help={field.help} key={field.key} label={field.label} value={field.value} />
                  ))}
                  {outbound.fields.filter((field) => field.type !== "copy" && field.type !== "oauth").map((field) => (
                    <CredentialField credential={field} key={field.key} onSave={saveCredentials} />
                  ))}
                  {outbound.fields.filter((field) => field.type === "oauth").map((field) => (
                    <OAuthConnect help={field.help} key={field.key} label={field.label} path={outbound.connectPath} />
                  ))}
                </section>
              </div>
              <div className="integration-note">
                <strong>{t("What Clarity asks for")}</strong>
                <ul className="integration-events">
                  {outbound.operations.map((operation) => (
                    <li key={operation.id}><code>{operation.id}</code><span>{operation.label}</span></li>
                  ))}
                </ul>
              </div>
              {setup?.integration.capabilities?.writeBlockedReason ? (
                <div className="integration-note">
                  <strong>{t("What Clarity cannot do")}</strong>
                  <span>{setup.integration.capabilities?.writeBlockedReason}</span>
                </div>
              ) : null}
            </>
          ) : <div className="integration-empty">{t("Clarity only receives from {providerLabel}; it never calls out.", { providerLabel })}</div>
        ) : null}

        {/* ---------------- Mapping: their words, in ours ----------------- */}
        {tab === "mapping" ? (
          <>
            {integrationError ? <div className="integration-error"><strong>{t("Mapping data is unavailable")}</strong>{integrationError}</div> : null}
            <div className="integration-note">
              <strong>{t("Inbound {servicePlural}", lc)}</strong>
              <span>
                {mapping
                  ? workspaceName(String(mapping.workspace_id)) !== String(mapping.workspace_id)
                    ? t("{Workspace} {id} ({name}) is recognised; every other {workspace} is ignored.", { Workspace: capitalise(words.workspace), id: String(mapping.workspace_id), name: workspaceName(String(mapping.workspace_id)), workspace: words.workspace })
                    : t("{Workspace} {id} is recognised; every other {workspace} is ignored.", { Workspace: capitalise(words.workspace), id: String(mapping.workspace_id), workspace: words.workspace })
                  : t("No {workspace} is mapped yet, so nothing is imported.", { workspace: words.workspace })}{" "}{t("Every booking files under the reserved External Booking {serviceSingular} type — its time comes from {providerLabel}, their label goes in the {serviceSingular} note, and the customer lands in the external booking clients list unless their email matches an existing client.", { providerLabel, serviceSingular: lc.serviceSingular })}</span>
            </div>
            <div className="integration-grid">
              <label className="toggle">
                <input checked={mappingDraft.enabled} onChange={(event) => void commitMapping({ enabled: event.target.checked })} type="checkbox" />{" "}{t("Enable appointment creation")}</label>
              <label>
                {capitalise(words.workspace)}
                <input readOnly value={mapping ? `${mapping.workspace_id}${workspaceName(String(mapping.workspace_id)) !== String(mapping.workspace_id) ? ` · ${workspaceName(String(mapping.workspace_id))}` : ""}` : "Not mapped"} />
              </label>
              <label>{t("{serviceSingular} type", { serviceSingular: terms.serviceSingular })}<input readOnly value="External Booking (automatic)" /></label>
              <label>{t("Clarity location")}<select disabled={!integration} value={mappingDraft.locationId} onChange={(event) => void commitMapping({ locationId: event.target.value })}>
                  <option value="">{t("Select location")}</option>
                  {(integration?.catalog?.locations || []).map((location) => <option key={location.id} value={location.id}>{location.name || location.id}</option>)}
                </select>
              </label>
              <label>{t("{staffSingular} for these {servicePlural}", { staffSingular: terms.staffSingular, servicePlural: lc.servicePlural })}<select disabled={!integration} value={mappingDraft.defaultCoachId} onChange={(event) => void commitMapping({ defaultCoachId: event.target.value })}>
                  <option value="">{t("Choose {staffSingular}", lc)}</option>
                  {(integration?.catalog?.coaches || []).map((coach) => <option key={coach.id} value={coach.id}>{coach.displayName || coach.name || coach.id}</option>)}
                </select>
              </label>
              <label>{t("Customer email")}<select value={mappingDraft.emailBehaviour} onChange={(event) => void commitMapping({ emailBehaviour: event.target.value })}>
                  <option value="none">{t("No Clarity email")}</option>
                  <option value="immediate">{t("Send immediately")}</option>
                  <option value="after_bay">{t("Send after {resourceWord} booking", { resourceWord })}</option>
                </select>
              </label>
            </div>
            {/* No Save. Every control above is a toggle or a picker and has
                already committed; what is left to say is when. */}
            <div className="integration-actions">
              <AutoSaved savedAt={savedAt.mapping} busy={busy === "mapping"} />
            </div>

            {resourceError ? <div className="integration-error"><strong>{t("Resource settings need attention")}</strong>{resourceError}</div> : null}
            <div className="integration-resource-heading">
              <div>
                <h3>{t("{resourceWord} profiles", { resourceWord: capitalise(resourceWord) })}</h3>
                <p>{t("Which {resourceWord}s a {serviceSingular} type may use, in the order Clarity should try them. The list comes from {workspace}s {providerLabel} has actually sent — {length} so far.", { serviceSingular: lc.serviceSingular, resourceWord, workspace: words.workspace, providerLabel, length: resourceWorkspaces.length })}</p>
              </div>
              <button onClick={() => void commitResources([...profiles, newProfile(profiles.length + 1, resourceWorkspaces.map((workspace) => workspace.id))])} type="button">{t("+ New profile")}</button>
            </div>
            {profiles.map((profile) => (
              <section className="integration-resource-profile" key={profile.id}>
                <div className="profile-title">
                  <InlineEditRow
                    label={t("Profile name")}
                    value={profile.name}
                    width="name"
                    onSave={(name) => patchProfile(profile.id, { name: String(name) })}
                  />
                  <select aria-label={t("Player handedness")} value={profile.handedness} onChange={(event) => patchProfile(profile.id, { handedness: event.target.value === "left" ? "left" : "standard" })}>
                    <option value="standard">{t("Standard / any player")}</option>
                    <option value="left">{t("Left-handed players")}</option>
                  </select>
                  <button className="text-button danger" disabled={profiles.length === 1} onClick={() => void commitResources(profiles.filter((candidate) => candidate.id !== profile.id))} type="button">{t("Delete")}</button>
                </div>
                <div className="profile-columns">
                  <div>
                    <h4>{t("Priority")}</h4>
                    <div className="resource-list">
                    {profile.resourceIds.map((id, index) => (
                      <div className="resource-row" key={id}>
                        <span>{index + 1}</span>
                        <strong>{workspaceName(id)}</strong>
                        <button aria-label={t("Move {id} up", { id: workspaceName(id) })} disabled={index === 0} onClick={() => moveResource(profile, index, -1)} type="button">↑</button>
                        <button aria-label={t("Move {id} down", { id: workspaceName(id) })} disabled={index === profile.resourceIds.length - 1} onClick={() => moveResource(profile, index, 1)} type="button">↓</button>
                        <button onClick={() => patchProfile(profile.id, { resourceIds: profile.resourceIds.filter((candidate) => candidate !== id) })} type="button">{t("Remove")}</button>
                      </div>
                    ))}
                    </div>
                    <div className="removed-resources">
                      {resourceWorkspaces.filter((workspace) => !profile.resourceIds.includes(workspace.id)).map((workspace) => (
                        <button key={workspace.id} onClick={() => patchProfile(profile.id, { resourceIds: [...profile.resourceIds, workspace.id] })} title={workspaceLabel(workspace)} type="button">
                          + {workspace.name}
                        </button>
                      ))}
                      {resourceWorkspaces.length ? null : (
                        <em>{t("Nothing seen yet. A {resourceWord} appears here the first time {providerLabel} sends a booking for it.", { resourceWord, providerLabel })}</em>
                      )}
                    </div>
                  </div>
                  <div>
                    <h4>{t("{serviceSingular} types", { serviceSingular: terms.serviceSingular })}</h4>
                    <div className="resource-services">
                      {services.length ? services.map((service) => (
                        <label key={service.id}>
                          <input
                            checked={profile.serviceIds.includes(service.id)}
                            onChange={(event) => patchProfile(profile.id, { serviceIds: event.target.checked ? [...profile.serviceIds, service.id] : profile.serviceIds.filter((id) => id !== service.id) })}
                            type="checkbox"
                          />
                          {service.name || service.id}
                        </label>
                      )) : <p>{t("{serviceSingular} types will appear when the settings endpoint is available.", { serviceSingular: terms.serviceSingular })}</p>}
                    </div>
                  </div>
                </div>
              </section>
            ))}
            <section className="integration-resource-profile">
              <div className="integration-resource-heading">
                <div>
                  <h3>{t("Auto-book {resourceWord}s", { resourceWord })}</h3>
                  <p>{t("Ticked {serviceSingular} types get a {resourceWord} booked automatically once the booking lands on the calendar — whether a client booked it themselves or you added it to the calendar. Needs a profile above; if none is free the booking still goes ahead and the card shows no {resourceWord2}.", { serviceSingular: lc.serviceSingular, resourceWord, resourceWord2: resourceWord })}</p>
                  <p>{t("Rescheduling moves the {resourceWord} too: the booking is moved in Optix where it can be, and only released and rebooked in another {resourceWord2} when that one is taken at the new time.", { resourceWord, resourceWord2: resourceWord })}</p>
                </div>
              </div>
              <div className="resource-services">
                {services.map((service) => (
                  <label key={service.id}>
                    <input
                      checked={resourceConfig[service.id]?.autoBook === true}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        void commitResources(profiles, {
                          ...resourceConfig,
                          [service.id]: { ...(resourceConfig[service.id] || {}), autoBook: checked },
                        });
                      }}
                      type="checkbox"
                    />
                    {service.name || service.id}
                  </label>
                ))}
              </div>
            </section>
            {/* Same again: every control in this section commits itself, and
                validation now runs on the change rather than on a button, so an
                invalid arrangement is refused instead of sitting on screen
                looking saved. */}
            <div className="integration-actions">
              <AutoSaved savedAt={savedAt.resources} busy={busy === "resources"} />
            </div>
          </>
        ) : null}

        {/* ---------------- Activity: one log, both shapes ---------------- */}
        {tab === "activity" ? (
          <>
            {integrationError ? <div className="integration-error"><strong>{t("The feed is unavailable")}</strong>{integrationError}</div> : null}
            <div className="integration-feed-toolbar">
              <div>
                <h3>{t("Received from {providerLabel}", { providerLabel })}</h3>
                <p>{t("Raw deliveries, newest first.")}</p>
              </div>
              <label>{t("Show")}<select value={activityFilter} onChange={(event) => setActivityFilter(event.target.value as ActivityFilter)}>
                  <option value="all">{t("Everything")}</option>
                  <option value="bookings">{t("Bookings")}</option>
                  <option value="purchases">{t("Purchases")}</option>
                  <option value="problems">{t("Problems only")}</option>
                </select>
              </label>
              <button onClick={() => void loadIntegration()} type="button">{t("Refresh")}</button>
            </div>

            {pending.count ? (
              <div className={`integration-pending-bar${queueStuck ? " stuck" : ""}`}>
                <div>
                  <strong>{tn(pending.count, "{count} event waiting", "{count} events waiting")}</strong>
                  <span>{t("Oldest")}{" "}{pending.oldest ? since(pending.oldest) : "—"}{t(". Bookings do not reach the calendar until these are processed.")}</span>
                </div>
                <label>{t("Replay the last")}<select value={replayDays} onChange={(event) => setReplayDays(Number(event.target.value))}>
                    <option value={1}>{t("24 hours")}</option>
                    <option value={7}>{t("7 days")}</option>
                    <option value={30}>{t("30 days")}</option>
                    <option value={365}>{t("everything")}</option>
                  </select>
                </label>
                <button disabled={replaying} onClick={() => void processPending()} type="button">{replaying ? t("Processing…") : t("Process pending")}</button>
              </div>
            ) : null}
            {replayResult ? <div className="integration-note"><strong>{t("Replay finished")}</strong><span>{replayResult}</span></div> : null}

            {showPurchases && purchaseRows.length ? (
              <>
                <h4 className="integration-feed-group">{t("Purchases")}</h4>
                {purchaseRows.map((row) => (
                  <details className="integration-event" key={row.id}>
                    <summary>
                      <strong>{formatQuantity(row.quantity)}{row.item_name || t("Purchase")}</strong>
                      <span>{row.member_name || row.member_email || t("No customer")}</span>
                      <time>{new Date(row.purchased_at).toLocaleString(readerLocale())}</time>
                      <em>{formatAmount(row)}</em>
                    </summary>
                    <div className="event-facts">
                      <span>{t("Event")}{" "}<b>{row.event_type}</b></span>
                      <span>{t("Classified")}{" "}<b>{row.classification}</b></span>
                      <span>{t("Purchase ID")}{" "}<b>{row.external_purchase_id || "—"}</b></span>
                      <span>{t("Sale #")}{" "}<b>{row.sale_number || "—"}</b></span>
                      <span>{t("Paid")}{" "}<b>{row.paid_at ? new Date(row.paid_at).toLocaleString(readerLocale()) : "—"}</b></span>
                      <span>{t("Client")}{" "}<b>{clientLabel(row)}</b></span>
                    </div>
                    <pre>{safeJson(row.rawPayload)}</pre>
                  </details>
                ))}
              </>
            ) : null}

            {showEvents ? (
              <>
                {showPurchases && purchaseRows.length ? <h4 className="integration-feed-group">{t("Bookings")}</h4> : null}
                {/* Every row closed, failed ones included. A failure says so on
                    its summary line, which is enough to find it — a list that
                    unfolds three payloads on arrival is harder to scan, not
                    easier. */}
                {eventRows.length ? eventRows.map((event) => (
                  <details className="integration-event" key={event.event_key}>
                    <summary>
                      <strong>{event.event_type || t("Unknown event")}</strong>
                      <span>{event.customer || t("No customer")}</span>
                      <time>{event.received_at ? new Date(event.received_at).toLocaleString(readerLocale()) : ""}</time>
                      <em>{event.processing_status}</em>
                    </summary>
                    <div className="event-facts">
                      <span>{capitalise(words.workspace)} <b>{event.workspaceId || "—"}</b></span>
                      <span>{t("Booking ID")}{" "}<b>{event.external_booking_id || "—"}</b></span>
                      <span>{t("Appointment")}{" "}<b>{event.clarity_item_id || t("Not created")}</b></span>
                      <span>{capitalise(resourceWord)} <b>{event.outboundBayBookingId || t("Not booked")}</b></span>
                    </div>
                    {event.error_message ? <div className="integration-error"><strong>{event.failure_code || t("Processing error")}</strong>{event.error_message}</div> : null}
                    <pre>{safeJson(event.rawPayload)}</pre>
                    {UNPROCESSED.includes(event.processing_status) ? (
                      <button onClick={() => void retryEvent(event.event_key)} type="button">
                        {event.processing_status === "failed" ? t("Retry this event") : t("Process this event")}
                      </button>
                    ) : null}
                  </details>
                )) : <div className="integration-empty">{t("Nothing to show for this filter.")}</div>}
              </>
            ) : null}
          </>
        ) : null}

        {/* ---------------- Health: can I use this right now -------------- */}
        {tab === "health" ? (
          <>
            <div className="integration-stat-grid">
              <div><span>{t("Received")}</span><strong>{events.length}</strong></div>
              <div><span>{t("Processed")}</span><strong>{events.filter((event) => event.processing_status === "processed").length}</strong></div>
              <div><span>{t("Ignored")}</span><strong>{events.filter((event) => event.processing_status === "ignored").length}</strong></div>
              <div><span>{t("Failed")}</span><strong>{failedCount}</strong></div>
            </div>
            <div className="integration-checks">
              <Check
                ok={Boolean(lastDelivery)}
                label={t("Deliveries arriving")}
                detail={lastDelivery ? t("Last one {lastDelivery}.", { lastDelivery: since(lastDelivery) }) : t("Nothing has ever arrived. Check the webhook URL is saved in {providerLabel}.", { providerLabel })}
              />
              <Check
                ok={!missingRequired.length && !whitespaceProblems.length}
                label={t("Credentials")}
                detail={
                  whitespaceProblems.length
                    ? t("{value} has whitespace around it. That alone rejects every request.", { value: whitespaceProblems.map((credential) => credential.key).join(", ") })
                    : missingRequired.length
                      ? t("Missing: {value}.", { value: missingRequired.map((credential) => credential.key).join(", ") })
                      : t("Everything required is set.")
                }
              />
              <Check
                ok={Boolean(mapping?.enabled && mapping?.location_id)}
                label={`${capitalise(words.workspace)} mapping`}
                detail={
                  !mapping ? t("No {workspace} mapped.", { workspace: words.workspace })
                    : !mapping.enabled ? t("Mapped but disabled — nothing will be imported.")
                      : !mapping.location_id ? t("Mapped but no Clarity location chosen.")
                        : `${mapping.workspace_id} → ${mapping.account_id}, enabled.`
                }
              />
              <Check
                ok={resourceWorkspaces.length > 0}
                label={`${capitalise(resourceWord)} list`}
                detail={
                  resourceWorkspaces.length
                    ? t("{length} discovered from traffic. A new one appears the first time it is booked.", { length: resourceWorkspaces.length })
                    : t("None seen yet. They appear as {providerLabel} sends bookings for them.", { providerLabel })
                }
              />
              <Check
                ok={!queueStuck}
                label={t("Unprocessed queue")}
                detail={
                  !pending.count ? t("Nothing waiting.")
                    : queueStuck
                      ? t("{count} waiting, oldest {oldest}. Bookings do not reach the calendar until processed.", { count: pending.count, oldest: since(pending.oldest) })
                      : t("{count} waiting, all from the last day.", { count: pending.count })
                }
                action={pending.count ? { label: t("Go to Activity"), run: () => setTab("activity") } : undefined}
              />
              <Check
                ok={failedCount === 0}
                label={t("Processing failures")}
                detail={failedCount ? tn(failedCount, "{count} event failed and can be retried from Activity.", "{count} events failed and can be retried from Activity.") : t("None.")}
              />
            </div>
            {setup?.integration?.docsUrl ? (
              <div className="integration-note">
                <strong>{t("{providerLabel} documentation", { providerLabel })}</strong>
                <span><a href={setup.integration.docsUrl} rel="noreferrer" target="_blank">{setup.integration.docsUrl}</a></span>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </article>
    </InlineEditProvider>
  );
}

/**
 * One health row: a fact with a verdict, not a label.
 *
 * "Connected" tells you the browser reached Clarity, which is never the
 * question. Every row here answers something you would otherwise have to go
 * and check.
 */
function Check({ ok, label, detail, action }: { ok: boolean; label: string; detail: string; action?: { label: string; run: () => void } }) {
  return (
    <p className={ok ? "check ok" : "check bad"}>
      <span aria-hidden="true">{ok ? "✓" : "✗"}</span>
      <b>{label}</b>
      <span>{detail}</span>
      {action ? <button onClick={action.run} type="button">{action.label}</button> : null}
    </p>
  );
}

function capitalise(value: string) {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}
