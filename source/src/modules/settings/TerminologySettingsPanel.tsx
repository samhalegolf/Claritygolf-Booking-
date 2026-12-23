// Settings › Business › Terminology: what kind of business this is, and what
// it calls its people, staff and services.
//
// The business type is applied at once and on its own, not as part of the
// words' edit-and-save: it also decides which modules are shown, so it is one
// write the server makes whole (see marketProfileApi.ts).
import { useEffect, useState } from "react";
import { t } from "../../lib/i18n";
import { EditableSettingsBlock, SettingsGroup } from "./SettingsLayout";
import { ClarityServices } from "../shared/ClarityIcons";
import type { BusinessTerminology } from "../../../netlify/functions/_shared/business-terminology.mts";
import { BUILDER_ONLY_PROFILE_IDS, MARKET_PROFILES, OPEN_WORDS_PROFILE_IDS, type AccountMarketConfig, type MarketProfileId } from "../../../netlify/functions/_shared/market-profile.mts";
import { fetchMarketProfile, saveMarketProfile } from "./marketProfileApi";
import type { CoachAccount } from "../workspace/workspaceModel";
import type { EditableBlockStatus } from "./SettingsLayout";

export type TerminologySettingsPanelProps = {
  terminologyEditor: { savedValue: CoachAccount; draftValue: CoachAccount; status: EditableBlockStatus; dirty: boolean; errorMessage: string | null; edit: () => void; cancel: () => void; setDraftValue: (next: CoachAccount | ((current: CoachAccount) => CoachAccount)) => void; save: () => Promise<boolean>; };
  terminologyDraft: CoachAccount;
  terminologyIsLocked: boolean;
  startEditableBlock: (id: string) => void;
  cancelEditableBlock: (id: string) => void;
  /** The business type was changed on the server: its config and its words. */
  onBusinessTypeChange: (market: AccountMarketConfig, terminology: BusinessTerminology) => void;
  updateTerminologyDraft: (field: keyof BusinessTerminology, value: string) => void;
  saveEditableBlock: (id: string) => Promise<void>;
};

export function TerminologySettingsPanel(props: TerminologySettingsPanelProps) {
  const {
    terminologyEditor,
    terminologyDraft,
    terminologyIsLocked,
    startEditableBlock,
    cancelEditableBlock,
    onBusinessTypeChange,
    updateTerminologyDraft,
    saveEditableBlock,
  } = props;
  const [changingType, setChangingType] = useState(false);
  const [typeError, setTypeError] = useState("");
  const businessType = terminologyEditor.savedValue.market.profileId;
  // The workspace that builds the business types sees everything; every other
  // business picks a type, and writes its own words only on "Other".
  const [builder, setBuilder] = useState(false);
  useEffect(() => {
    let live = true;
    fetchMarketProfile().then((state) => live && setBuilder(state.builder)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const wordsOpen = builder || OPEN_WORDS_PROFILE_IDS.includes(businessType);
  const offered = MARKET_PROFILES.filter(
    (profile) => builder || profile.id === businessType || !BUILDER_ONLY_PROFILE_IDS.includes(profile.id),
  );

  async function changeBusinessType(profileId: MarketProfileId) {
    const name = MARKET_PROFILES.find((profile) => profile.id === profileId)?.label ?? profileId;
    if (
      !window.confirm(
        t("Change the business type to {name}? The words and the modules shown are reset to that type's defaults. Nothing is deleted.", { name }),
      )
    ) {
      return;
    }
    setChangingType(true);
    setTypeError("");
    try {
      const next = await saveMarketProfile({ applyProfileId: profileId });
      onBusinessTypeChange(next.config, next.market.terminology);
    } catch (cause) {
      setTypeError(cause instanceof Error ? cause.message : t("That did not work. Try again in a moment."));
    } finally {
      setChangingType(false);
    }
  }
  return (
    <SettingsGroup id="terminology" icon={ClarityServices} section="business" title={wordsOpen ? t("Business type and terminology") : t("Business type")}>
      <div className="data-card wide">
        <label className="settings-field">
          <span>{t("Business type")}</span>
          <select
            value={businessType}
            // Not while the words are being edited: the change replaces them.
            disabled={changingType || !terminologyIsLocked}
            onChange={(event) => void changeBusinessType(event.target.value as MarketProfileId)}
          >
            {offered.map((profile) => (
              <option key={profile.id} value={profile.id}>{profile.label}</option>
            ))}
          </select>
        </label>
        <p className="field-help">{t("Sets the words used and which modules this business is shown. Bookings, people and billing stay as they are.")}</p>
        {typeError ? <p className="workspace-save-error" role="alert">{typeError}</p> : null}
      </div>
      {wordsOpen ? (
      <EditableSettingsBlock
        id="terminology-block"
        title={t("Terminology")}
        status={terminologyEditor.status}
        dirty={terminologyEditor.dirty}
        errorMessage={terminologyEditor.errorMessage}
        onEdit={() => startEditableBlock("terminology")}
        onCancel={() => cancelEditableBlock("terminology")}
        onSave={() => void saveEditableBlock("terminology")}
      >
        <div className="data-card wide">
          <p className="field-help">{t("Choose the words customers see. This does not change booking data, permissions, integrations, or how the calendar works.")}</p>
          <div className="service-form-grid">
            {([
              ["staffSingular", "Staff — singular"],
              ["staffPlural", "Staff — plural"],
              ["customerSingular", "Customer — singular"],
              ["customerPlural", "Customer — plural"],
              ["serviceSingular", "Service — singular"],
              ["servicePlural", "Service — plural"],
              ["resourceSingular", "Resource — singular"],
              ["resourcePlural", "Resource — plural"],
              ["assignmentPlural", "Practice module"],
              ["assignmentSingular", "Practice item"],
            ] as Array<[keyof BusinessTerminology, string]>).map(([field, label]) => (
              <label className="settings-field" key={field}>
                <span>{label}</span>
                <input
                  value={terminologyDraft.terminology[field]}
                  readOnly={terminologyIsLocked}
                  maxLength={40}
                  onChange={(event) => updateTerminologyDraft(field, event.target.value)}
                />
              </label>
            ))}
          </div>
        </div>
      </EditableSettingsBlock>
      ) : null}
    </SettingsGroup>
  );
}
