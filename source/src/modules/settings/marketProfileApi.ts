// The business type: which words a business uses and which modules it shows.
//
// One route, /api/market-profile, for a live account and a sandbox alike. The
// server resolves and returns the whole picture after every write, so no
// screen has to work out what the server decided.

import { apiFetch } from "../auth/apiFetch";
import { t } from "../../lib/i18n";
import type {
  AccountMarketConfig,
  CapabilityDefinition,
  CustomMarketPreset,
  MarketCapabilities,
  MarketProfileId,
  ResolvedMarket,
} from "../../../netlify/functions/_shared/market-profile.mts";
import type { BusinessTerminology } from "../../../netlify/functions/_shared/business-terminology.mts";

export type MarketProfileSummary = {
  id: MarketProfileId;
  label: string;
  product: string;
  terminology: BusinessTerminology;
  capabilities: MarketCapabilities;
};

export type MarketProfileState = {
  inSandbox: boolean;
  /** The workspace that builds business types: free to change any word or module. */
  builder: boolean;
  config: AccountMarketConfig;
  market: ResolvedMarket;
  profiles: MarketProfileSummary[];
  capabilities: CapabilityDefinition[];
  customPresets: CustomMarketPreset[];
};

export const JSON_HEADERS = { "Content-Type": "application/json" };

export async function readJson(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      (data as { message?: string })?.message || t("That did not work. Try again in a moment."),
    );
  }
  return data;
}

export async function fetchMarketProfile(): Promise<MarketProfileState> {
  return (await readJson(await apiFetch("/api/market-profile"))) as MarketProfileState;
}

export async function saveMarketProfile(body: {
  config?: AccountMarketConfig;
  terminology?: BusinessTerminology;
  applyProfileId?: MarketProfileId;
  applyPresetId?: string;
}): Promise<MarketProfileState> {
  return (await readJson(
    await apiFetch("/api/market-profile", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(body) }),
  )) as MarketProfileState;
}
