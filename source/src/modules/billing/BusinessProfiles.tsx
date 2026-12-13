// Billing › Expenses › Business Profiles.
//
// A business profile is one business the coach buys from or is paid by: its
// name, logo, whether it charges GST, and the wordings (aliases) it shows up
// as on a bank statement. A bank transaction or expense that matches an alias
// belongs to the business, and shows it:
//
//   BusinessTag          the logo, the name and a GST mark on a row. A row
//                        with a tag is from a known business; a row with only
//                        the bank's wording is not in one yet.
//   AddToBusinessModal   "Add to business" on a row that has no tag: adds the
//                        row's wording to a profile's aliases, or starts a
//                        new profile from it.
//   BusinessProfiles     the list: edit a profile, its aliases and its auto
//                        approval, and merge two that are the same business.
//
// Which business a row belongs to is worked out on the server each time it is
// read (_shared/business-profiles.mts), so a change here re-labels everything.
import { useEffect, useMemo, useState } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import { Loading } from "../shared/Loading";
import { t, tn } from "../../lib/i18n";
import { formatMoney } from "../../lib/money";
import { parseExcludeTerms, ruleWords } from "../../../netlify/functions/_shared/bank-expense-rules.mts";
import { suggestAliasText } from "../../../netlify/functions/_shared/business-profiles.mts";
import type { BillingBusinessProfile, BillingBusinessTag, BillingIncomeCategory } from "./types";

type ApproveMode = BillingBusinessProfile["approveOut"];
type GstChoice = "" | "paid" | "none";
type UnallocatedGroup = { label: string; count: number; total: number };
type ProfilesData = { profiles: BillingBusinessProfile[]; unallocated: UnallocatedGroup[] };
type Category = { id: string; name: string; active: boolean };

const GST_BASIS_LABEL: Record<string, string> = {
  manual: t("you set this"),
  receipt: t("from a receipt"),
  nz_registered: t("NZ business, GST registered"),
  overseas: t("overseas, no NZ GST"),
  exempt: t("no GST on this kind of payment"),
};

async function profilesApi<T>(path: string, method: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`/api/billing/business-profiles${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(data.message || t("Could not save the business profile."));
  return data;
}

async function bankApi<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/akahu-expenses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(data.message || t("Could not reach the bank feed."));
  return data;
}

/** Approve what business profiles and keywords now approve, both ways. Returns how many. */
async function applyAutoApprovals() {
  const results = await Promise.all(
    (["out", "in"] as const).map((direction) => bankApi<{ approved?: number }>({ action: "applyRules", direction })),
  );
  return results.reduce((sum, result) => sum + (result.approved || 0), 0);
}

function titleCase(text: string) {
  return text.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
}

/** A picked image as a small square PNG data URL, so a logo is a few KB however large the file. */
function readLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const size = 96;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const scale = Math.min(size / image.width, size / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      canvas.getContext("2d")?.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/png"));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(t("That file is not an image.")));
    };
    image.src = url;
  });
}

// --- On a row ------------------------------------------------------------------

/** The business's logo, or its initials on a colour of its own when it has none. */
export function BusinessLogo({ name, logoUrl, size = 22 }: { name: string; logoUrl: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size };
  if (logoUrl && !broken) {
    return <img className="business-logo" src={logoUrl} alt="" style={style} loading="lazy" onError={() => setBroken(true)} />;
  }
  const initials = ruleWords(name)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
  let hue = 0;
  for (const char of name) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return (
    <span
      className="business-logo business-logo-initials"
      aria-hidden="true"
      style={{ ...style, fontSize: size * 0.42, background: `hsl(${hue} 45% 88%)`, color: `hsl(${hue} 45% 28%)` }}
    >
      {initials || "?"}
    </span>
  );
}

/** How a row says "this is from a known business": logo, name, and a GST mark
 *  when the business is GST registered. `detail` is the bank's own wording. */
export function BusinessTag({ business, detail }: { business: BillingBusinessTag; detail?: string | null }) {
  return (
    <span className="business-tag">
      <BusinessLogo name={business.name} logoUrl={business.logoUrl} />
      <span>
        <strong>{business.name}</strong>
        {business.gstStatus === "paid" && (
          <span className="business-gst-mark" title={t("GST registered")}>
            {t("GST")}
          </span>
        )}
        {detail ? <em className="expense-vendor">{detail}</em> : null}
      </span>
    </span>
  );
}

// --- Add to business -------------------------------------------------------------

const NEW_BUSINESS = "__new__";

export function AddToBusinessModal({
  text,
  direction,
  onClose,
  onDone,
  onToast,
}: {
  /** The wording of the row "Add to business" was pressed on. */
  text: string;
  /** Which way the row's money went: what the "matches" count looks at. */
  direction: "in" | "out";
  onClose: () => void;
  /** Saved: reload whatever list the row was in. */
  onDone: () => void;
  onToast: (message: string) => void;
}) {
  const suggestion = useMemo(() => suggestAliasText(text), [text]);
  const [profiles, setProfiles] = useState<BillingBusinessProfile[] | null>(null);
  const [matchText, setMatchText] = useState(suggestion);
  const [profileId, setProfileId] = useState(NEW_BUSINESS);
  const [name, setName] = useState(titleCase(suggestion));
  const [gstStatus, setGstStatus] = useState<GstChoice>("");
  const [waiting, setWaiting] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    profilesApi<ProfilesData>("", "GET")
      .then((data) => setProfiles(data.profiles))
      .catch((error) => {
        onToast(error instanceof Error ? error.message : t("Could not load the business profiles."));
        setProfiles([]);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // How many waiting transactions the wording covers, a moment after typing stops.
  const hasWording = ruleWords(matchText).length > 0;
  useEffect(() => {
    setWaiting(null);
    if (!hasWording) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      bankApi<{ count: number }>({ action: "previewRule", direction, matchText, excludeTerms: [] })
        .then((data) => {
          if (!stale) setWaiting(data.count);
        })
        .catch((error) => console.error("alias preview failed", error));
    }, 350);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [matchText, hasWording, direction]);

  async function save() {
    setSaving(true);
    try {
      const { profile } =
        profileId === NEW_BUSINESS
          ? await profilesApi<{ profile: BillingBusinessProfile }>("", "POST", { name, gstStatus, aliases: [{ matchText }] })
          : await profilesApi<{ profile: BillingBusinessProfile }>(`/${encodeURIComponent(profileId)}/aliases`, "POST", { matchText });
      const approved = profile.approveOut !== "off" || profile.approveIn !== "off" ? await applyAutoApprovals() : 0;
      onToast(
        approved
          ? tn(approved, "Added to {name}. Approved {count} transaction.", "Added to {name}. Approved {count} transactions.", { name: profile.name })
          : t("Added to {name}.", { name: profile.name }),
      );
      onDone();
      onClose();
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not save the business profile."));
    } finally {
      setSaving(false);
    }
  }

  const isNew = profileId === NEW_BUSINESS;
  return (
    <div className="details-overlay" role="presentation" onPointerDown={onClose}>
      <aside
        className="details-panel details-modal receipt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-to-business-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="panel-header">
          <span id="add-to-business-title">{t("Add to business")}</span>
          <button className="icon-button small" onClick={onClose} aria-label={t("Close")} type="button">
            <X size={17} />
          </button>
        </div>
        {!profiles ? (
          <Loading what={t("business profiles")} />
        ) : (
          <div className="auto-expense-form">
            <p className="field-help">{text}</p>
            <label className="settings-field">
              <span>{t("Shows up on the bank statement as")}</span>
              <input value={matchText} onChange={(event) => setMatchText(event.target.value)} />
            </label>
            <p className="field-help">
              {t("Keep only the words that are there every time. Every word has to be in a transaction for it to belong to this business.")}
              {waiting !== null && ` ${tn(waiting, "Matches {count} transaction waiting for review.", "Matches {count} transactions waiting for review.")}`}
            </p>
            <label className="settings-field">
              <span>{t("Business")}</span>
              <select value={profileId} onChange={(event) => setProfileId(event.target.value)}>
                <option value={NEW_BUSINESS}>{t("New business…")}</option>
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                  </option>
                ))}
              </select>
            </label>
            {isNew && (
              <div className="auto-expense-fields">
                <label className="settings-field">
                  <span>{t("Name")}</span>
                  <input value={name} onChange={(event) => setName(event.target.value)} placeholder={t("e.g. Bunnings")} />
                </label>
                <label className="settings-field">
                  <span>{t("GST")}</span>
                  <select value={gstStatus} onChange={(event) => setGstStatus(event.target.value as GstChoice)}>
                    <option value="">{t("Not known yet")}</option>
                    <option value="paid">{t("Charges GST")}</option>
                    <option value="none">{t("No GST")}</option>
                  </select>
                </label>
              </div>
            )}
            <div className="service-delete-actions">
              <button className="outline-button" onClick={onClose} type="button">{t("Cancel")}</button>
              <button className="primary-button" disabled={saving || !hasWording || (isNew && !name.trim())} onClick={() => void save()} type="button">
                {saving ? t("Saving...") : t("Add to business")}
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

// --- The list ----------------------------------------------------------------------

type AliasDraft = { matchText: string; exclude: string; autoApprove: boolean; expenseCategoryId: string };
const NEW_ALIAS: AliasDraft = { matchText: "", exclude: "", autoApprove: false, expenseCategoryId: "" };
type ProfileDraft = {
  id: string;
  name: string;
  /** undefined: leave the logo as it is. "": remove it. Otherwise the new one. */
  logoUrl: string | undefined;
  gstStatus: GstChoice;
  gstNumber: string;
  note: string;
  expenseCategoryId: string;
  incomeCategoryId: string;
  approveOut: ApproveMode;
  approveIn: ApproveMode;
  aliases: AliasDraft[];
};

const NEW_DRAFT: ProfileDraft = {
  id: "",
  name: "",
  logoUrl: undefined,
  gstStatus: "",
  gstNumber: "",
  note: "",
  expenseCategoryId: "",
  incomeCategoryId: "",
  approveOut: "off",
  approveIn: "off",
  aliases: [NEW_ALIAS],
};

function draftOf(profile: BillingBusinessProfile): ProfileDraft {
  return {
    id: profile.id,
    name: profile.name,
    logoUrl: undefined,
    gstStatus: profile.gstStatus === "unknown" ? "" : profile.gstStatus,
    gstNumber: profile.gstNumber,
    note: profile.note,
    expenseCategoryId: profile.expenseCategoryId,
    incomeCategoryId: profile.incomeCategoryId,
    approveOut: profile.approveOut,
    approveIn: profile.approveIn,
    aliases: profile.aliases.map((alias) => ({
      matchText: alias.matchText,
      exclude: alias.excludeTerms.join(", "),
      autoApprove: alias.autoApprove,
      expenseCategoryId: alias.expenseCategoryId,
    })),
  };
}

/** Every expense category a business files under: the profile's own, then its aliases'. */
function expenseCategoryNames(profile: BillingBusinessProfile) {
  return [...new Set([profile.expenseCategoryName, ...profile.aliases.map((alias) => alias.expenseCategoryName)].filter(Boolean))];
}

function ApproveModeSelect({ label, value, onChange }: { label: string; value: ApproveMode; onChange: (mode: ApproveMode) => void }) {
  return (
    <label className="settings-field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value as ApproveMode)}>
        <option value="off">{t("Review each one")}</option>
        <option value="all">{t("Approve all")}</option>
        <option value="alias">{t("Approve chosen aliases")}</option>
      </select>
    </label>
  );
}

export function BusinessProfiles({
  expenseCategories,
  currency,
  onChanged,
  onToast,
}: {
  expenseCategories: Category[];
  currency: string;
  /** Profiles changed, or approved some transactions: reload the expenses and the bank feed. */
  onChanged: () => void;
  onToast: (message: string) => void;
}) {
  const [data, setData] = useState<ProfilesData | null>(null);
  const [incomeCategories, setIncomeCategories] = useState<BillingIncomeCategory[]>([]);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [mergeInto, setMergeInto] = useState("");
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [addText, setAddText] = useState<string | null>(null);

  async function load() {
    try {
      setData(await profilesApi<ProfilesData>("", "GET"));
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not load the business profiles."));
      setData((current) => current || { profiles: [], unallocated: [] });
    }
  }

  useEffect(() => {
    void load();
    fetch("/api/billing/income-categories", { credentials: "same-origin", cache: "no-store" })
      .then((response) => response.json())
      .then((body: { categories?: BillingIncomeCategory[] }) => setIncomeCategories(Array.isArray(body.categories) ? body.categories : []))
      .catch((error) => console.error("income categories failed to load", error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const profiles = data?.profiles || [];
  const editing = draft?.id ? profiles.find((profile) => profile.id === draft.id) : undefined;
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return profiles;
    return profiles.filter((profile) =>
      [profile.name, ...profile.aliases.map((alias) => alias.matchText)].some((value) => value.toLowerCase().includes(needle)),
    );
  }, [profiles, search]);

  function closeEditor() {
    setDraft(null);
    setMergeInto("");
  }

  /** Run a change, then reload. Returns false when it failed (and said so). */
  async function change(work: () => Promise<string>) {
    setSaving(true);
    try {
      const message = await work();
      closeEditor();
      await load();
      onChanged();
      onToast(message);
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not save the business profile."));
    } finally {
      setSaving(false);
    }
  }

  function save(current: ProfileDraft) {
    void change(async () => {
      const body = {
        ...current,
        aliases: current.aliases.map((alias) => ({
          matchText: alias.matchText,
          excludeTerms: parseExcludeTerms(alias.exclude),
          autoApprove: alias.autoApprove,
          expenseCategoryId: alias.expenseCategoryId,
        })),
      };
      await profilesApi(current.id ? `/${encodeURIComponent(current.id)}` : "", current.id ? "PUT" : "POST", body);
      const approved = current.approveOut !== "off" || current.approveIn !== "off" ? await applyAutoApprovals() : 0;
      return approved
        ? tn(approved, "Saved. Approved {count} transaction.", "Saved. Approved {count} transactions.")
        : t("Business profile saved.");
    });
  }

  /** A switch or the category picker on the list: save that one thing, and show it at once. */
  async function quickSet(profile: BillingBusinessProfile, patch: Partial<Pick<BillingBusinessProfile, "approveOut" | "approveIn" | "expenseCategoryId">>) {
    try {
      const { profile: saved } = await profilesApi<{ profile: BillingBusinessProfile }>(`/${encodeURIComponent(profile.id)}`, "PATCH", patch);
      setData((current) =>
        current ? { ...current, profiles: current.profiles.map((item) => (item.id === saved.id ? { ...item, ...saved } : item)) } : current,
      );
      // Switching approval on approves what is already waiting.
      const turnedOn = (patch.approveOut && patch.approveOut !== "off") || (patch.approveIn && patch.approveIn !== "off");
      const approved = turnedOn ? await applyAutoApprovals() : 0;
      if (approved) onToast(tn(approved, "Saved. Approved {count} transaction.", "Saved. Approved {count} transactions."));
      onChanged();
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not save the business profile."));
    }
  }

  /** The list's approve switch for one direction. On is "all", or "chosen
   *  aliases" when some of the business's aliases are ticked to approve. */
  function approveSwitch(profile: BillingBusinessProfile, field: "approveOut" | "approveIn") {
    const mode = profile[field];
    const label = field === "approveOut" ? t("Money out") : t("Money in");
    return (
      <label className="business-approve-switch">
        <input
          type="checkbox"
          checked={mode !== "off"}
          onChange={(event) =>
            void quickSet(profile, {
              [field]: !event.target.checked ? "off" : profile.aliases.some((alias) => alias.autoApprove) ? "alias" : "all",
            })
          }
        />
        <span>{mode !== "alias" ? label : field === "approveOut" ? t("Money out, chosen aliases") : t("Money in, chosen aliases")}</span>
      </label>
    );
  }

  function merge(current: ProfileDraft) {
    const target = profiles.find((profile) => profile.id === mergeInto);
    if (!target) return;
    void change(async () => {
      await profilesApi(`/${encodeURIComponent(current.id)}/merge`, "POST", { intoId: target.id });
      return t("Merged into {name}.", { name: target.name });
    });
  }

  function remove(current: ProfileDraft) {
    void change(async () => {
      await profilesApi(`/${encodeURIComponent(current.id)}`, "DELETE");
      return t("Business profile removed.");
    });
  }

  async function pickLogo(file: File | undefined) {
    if (!file || !draft) return;
    try {
      setDraft({ ...draft, logoUrl: await readLogoFile(file) });
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("That file is not an image."));
    }
  }

  const setAlias = (index: number, patch: Partial<AliasDraft>) =>
    setDraft((current) =>
      current ? { ...current, aliases: current.aliases.map((alias, at) => (at === index ? { ...alias, ...patch } : alias)) } : current,
    );
  const perAlias = draft ? draft.approveOut === "alias" || draft.approveIn === "alias" : false;
  const draftLogo = draft ? (draft.logoUrl === undefined ? editing?.logoUrl || "" : draft.logoUrl) : "";
  const canSave = draft ? Boolean(draft.name.trim()) && (!draft.id || draft.aliases.some((alias) => ruleWords(alias.matchText).length)) : false;

  return (
    <>
      {draft && (
        <article className="data-card">
          <div className="data-card-header">
            <div>
              <span>{t("Business Profiles")}</span>
              <h2>{draft.id ? t("Edit business") : t("New business")}</h2>
            </div>
          </div>
          <div className="auto-expense-form">
            <div className="business-logo-row">
              <BusinessLogo name={draft.name} logoUrl={draftLogo} size={48} />
              <label className="outline-button">
                {t("Upload logo")}
                <input type="file" accept="image/*" hidden onChange={(event) => void pickLogo(event.target.files?.[0])} />
              </label>
              {(draft.logoUrl || (draft.logoUrl === undefined && editing?.hasOwnLogo)) && (
                <button className="text-button" type="button" onClick={() => setDraft({ ...draft, logoUrl: "" })}>
                  {t("Remove logo")}
                </button>
              )}
              <span className="field-help">{t("With no logo of your own, the one your bank shows for this business is used.")}</span>
            </div>
            <div className="auto-expense-fields">
              <label className="settings-field">
                <span>{t("Name")}</span>
                <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder={t("e.g. Bunnings")} />
              </label>
              <label className="settings-field">
                <span>{t("GST")}</span>
                <select value={draft.gstStatus} onChange={(event) => setDraft({ ...draft, gstStatus: event.target.value as GstChoice })}>
                  <option value="">{t("Not known yet")}</option>
                  <option value="paid">{t("Charges GST")}</option>
                  <option value="none">{t("No GST")}</option>
                </select>
              </label>
              <label className="settings-field">
                <span>{t("GST number")}</span>
                <input value={draft.gstNumber} onChange={(event) => setDraft({ ...draft, gstNumber: event.target.value })} placeholder={t("Optional")} />
              </label>
              <label className="settings-field">
                <span>{t("Note")}</span>
                <input value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} placeholder={t("Optional")} />
              </label>
            </div>

            <h3 className="business-section-title">{t("Auto approve")}</h3>
            <p className="field-help">
              {t("Approve this business's bank transactions without reviewing them: money out as an expense, money in as income. Approve all, or tick the aliases that should.")}
            </p>
            <div className="auto-expense-fields">
              <ApproveModeSelect label={t("Money out")} value={draft.approveOut} onChange={(approveOut) => setDraft({ ...draft, approveOut })} />
              <label className="settings-field">
                <span>{t("Expense category")}</span>
                <select value={draft.expenseCategoryId} onChange={(event) => setDraft({ ...draft, expenseCategoryId: event.target.value })}>
                  <option value="">{t("Uncategorised")}</option>
                  {expenseCategories
                    .filter((category) => category.active || category.id === draft.expenseCategoryId)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </select>
              </label>
              <ApproveModeSelect label={t("Money in")} value={draft.approveIn} onChange={(approveIn) => setDraft({ ...draft, approveIn })} />
              <label className="settings-field">
                <span>{t("Income category")}</span>
                <select value={draft.incomeCategoryId} onChange={(event) => setDraft({ ...draft, incomeCategoryId: event.target.value })}>
                  <option value="">{t("Uncategorised")}</option>
                  {incomeCategories
                    .filter((category) => category.active || category.id === draft.incomeCategoryId)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            <h3 className="business-section-title">{t("Aliases")}</h3>
            <p className="field-help">
              {t("Each way this business shows up on a bank statement. Every word of an alias has to be in a transaction for it to belong here.")}
            </p>
            <table className="recent-invoices-table">
              <thead>
                <tr>
                  <th>{t("Shows up as")}</th>
                  <th>{t("Skip if it includes")}</th>
                  <th>{t("Expense category")}</th>
                  {perAlias && <th>{t("Auto approve")}</th>}
                  <th aria-label={t("Actions")} />
                </tr>
              </thead>
              <tbody>
                {draft.aliases.map((alias, index) => (
                  <tr key={index}>
                    <td>
                      <input
                        aria-label={t("Shows up as")}
                        value={alias.matchText}
                        onChange={(event) => setAlias(index, { matchText: event.target.value })}
                        placeholder={draft.name.trim() || t("As it shows on the bank statement")}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={t("Skip if it includes")}
                        value={alias.exclude}
                        onChange={(event) => setAlias(index, { exclude: event.target.value })}
                        placeholder={t("e.g. refund, personal")}
                      />
                    </td>
                    <td>
                      <select
                        aria-label={t("Expense category")}
                        value={alias.expenseCategoryId}
                        onChange={(event) => setAlias(index, { expenseCategoryId: event.target.value })}
                      >
                        <option value="">{t("Same as the business")}</option>
                        {expenseCategories
                          .filter((category) => category.active || category.id === alias.expenseCategoryId)
                          .map((category) => (
                            <option key={category.id} value={category.id}>
                              {category.name}
                            </option>
                          ))}
                      </select>
                    </td>
                    {perAlias && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={t("Auto approve {name}", { name: alias.matchText })}
                          checked={alias.autoApprove}
                          onChange={(event) => setAlias(index, { autoApprove: event.target.checked })}
                        />
                      </td>
                    )}
                    <td style={{ textAlign: "right" }}>
                      <button
                        className="icon-button small"
                        type="button"
                        aria-label={t("Remove {name}", { name: alias.matchText || t("alias") })}
                        onClick={() => setDraft({ ...draft, aliases: draft.aliases.filter((_, at) => at !== index) })}
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div>
              <button
                className="outline-button"
                type="button"
                onClick={() => setDraft({ ...draft, aliases: [...draft.aliases, NEW_ALIAS] })}
              >
                <Plus size={15} /> {t("Add alias")}
              </button>
            </div>

            <div className="service-delete-actions">
              <button className="outline-button" onClick={closeEditor} type="button">{t("Cancel")}</button>
              <button className="primary-button" disabled={saving || !canSave} onClick={() => save(draft)} type="button">
                {saving ? t("Saving...") : t("Save")}
              </button>
            </div>

            {draft.id && (
              <>
                <h3 className="business-section-title">{t("Merge or remove")}</h3>
                <p className="field-help">
                  {t("The same business twice? Merge this one into the other: its aliases and receipts move across, and this profile goes. Removing a profile leaves its transactions as they are, just without a business.")}
                </p>
                <div className="business-logo-row">
                  <select aria-label={t("Merge into")} value={mergeInto} onChange={(event) => setMergeInto(event.target.value)}>
                    <option value="">{t("Merge into…")}</option>
                    {profiles
                      .filter((profile) => profile.id !== draft.id)
                      .map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name}
                        </option>
                      ))}
                  </select>
                  <button className="outline-button" disabled={saving || !mergeInto} onClick={() => merge(draft)} type="button">{t("Merge")}</button>
                  <button className="outline-button" disabled={saving} onClick={() => remove(draft)} type="button">{t("Remove profile")}</button>
                </div>
              </>
            )}
          </div>
        </article>
      )}

      <article className="data-card">
        <div className="data-card-header">
          <div>
            <span>{t("Expenses and income")}</span>
            <h2>{t("Business Profiles")}</h2>
          </div>
          <button className="outline-button" type="button" onClick={() => setDraft(NEW_DRAFT)}>
            <Plus size={15} /> {t("New business")}
          </button>
        </div>
        <p className="field-help">
          {t("One profile per business you buy from or are paid by. Its transactions show its logo and name wherever they appear, and follow its GST answer unless a receipt says otherwise.")}
        </p>
        {!data ? (
          <Loading what={t("business profiles")} />
        ) : profiles.length ? (
          <>
            <label className="auto-expense-search">
              <Search size={18} aria-hidden="true" />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("Search businesses and aliases")} aria-label={t("Search businesses and aliases")} />
            </label>
            <table className="recent-invoices-table">
              <thead>
                <tr>
                  <th>{t("Business")}</th>
                  <th>{t("GST")}</th>
                  <th>{t("Category")}</th>
                  <th>{t("Auto approve")}</th>
                  <th>{t("Expenses")}</th>
                  <th aria-label={t("Actions")} />
                </tr>
              </thead>
              <tbody>
                {shown.map((profile) => (
                  <tr key={profile.id}>
                    <td>
                      <BusinessTag business={profile} detail={profile.aliases.map((alias) => alias.matchText).join(" · ")} />
                    </td>
                    <td>
                      {profile.gstStatus === "paid" ? t("Charges GST") : profile.gstStatus === "none" ? t("No GST") : t("Not known yet")}
                      {profile.gstStatus !== "unknown" && (
                        <em className="expense-vendor">
                          {GST_BASIS_LABEL[profile.gstBasis] || profile.gstBasis}
                          {profile.receiptCount ? ` · ${tn(profile.receiptCount, "{count} receipt", "{count} receipts")}` : ""}
                        </em>
                      )}
                    </td>
                    <td>
                      {expenseCategoryNames(profile).length ? (
                        expenseCategoryNames(profile).join(" · ")
                      ) : (
                        <select
                          aria-label={t("Expense category")}
                          value=""
                          onChange={(event) => void quickSet(profile, { expenseCategoryId: event.target.value })}
                        >
                          <option value="">{t("Choose a category…")}</option>
                          {expenseCategories
                            .filter((category) => category.active)
                            .map((category) => (
                              <option key={category.id} value={category.id}>
                                {category.name}
                              </option>
                            ))}
                        </select>
                      )}
                    </td>
                    <td>
                      {approveSwitch(profile, "approveOut")}
                      {approveSwitch(profile, "approveIn")}
                    </td>
                    <td>{profile.expenseCount}</td>
                    <td style={{ textAlign: "right" }}>
                      <button className="outline-button" type="button" onClick={() => setDraft(draftOf(profile))}>{t("Edit")}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <p>{t("No business profiles yet.")}</p>
        )}
      </article>

      {data && data.unallocated.length > 0 && (
        <article className="data-card">
          <div className="data-card-header">
            <div>
              <span>{t("Business Profiles")}</span>
              <h2>{t("Not in a business yet")}</h2>
            </div>
          </div>
          <p className="field-help">{t("Expenses that match no business profile. Add one to a business and every expense worded the same way follows.")}</p>
          <table className="recent-invoices-table">
            <tbody>
              {data.unallocated.map((group) => (
                <tr key={group.label}>
                  <td>{group.label}</td>
                  <td>{tn(group.count, "{count} expense", "{count} expenses")}</td>
                  <td>{formatMoney(group.total, currency)}</td>
                  <td style={{ textAlign: "right" }}>
                    <button className="outline-button" type="button" onClick={() => setAddText(group.label)}>{t("Add to business")}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      )}

      {addText !== null && (
        <AddToBusinessModal
          text={addText}
          direction="out"
          onClose={() => setAddText(null)}
          onDone={() => {
            void load();
            onChanged();
          }}
          onToast={onToast}
        />
      )}
    </>
  );
}
