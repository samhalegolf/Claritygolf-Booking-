import assert from "node:assert/strict";
import test from "node:test";

import {
  autoApproval,
  businessProfileFromRow,
  findBusiness,
  suggestAliasText,
  type ApprovalKeyword,
  type BusinessProfile,
} from "./business-profiles.mts";

function profile(id: string, name: string, aliases: Array<[string, boolean?]>, extra: Partial<BusinessProfile> = {}): BusinessProfile {
  return {
    id,
    name,
    logoUrl: "",
    gstStatus: "unknown",
    expenseCategoryId: "",
    expenseCategoryName: "",
    incomeCategoryId: "",
    approveOut: "off",
    approveIn: "off",
    aliases: aliases.map(([matchText, autoApprove], index) => ({
      id: `${id}-${index}`,
      matchText,
      excludeTerms: [],
      autoApprove: autoApprove === true,
      expenseCategoryId: "",
      expenseCategoryName: "",
    })),
    ...extra,
  };
}

const golfHq = profile("hq", "Golf HQ", [["golf hq"], ["golfhq online", true]], {
  approveOut: "alias",
  expenseCategoryId: "cat-golf",
  expenseCategoryName: "Golf",
});
const golfClubs = profile("clubs", "Golf clubs and courses", [["golf"]]);
const stripe = profile("stripe", "Stripe", [["stripe"]], { approveIn: "all", incomeCategoryId: "cat-coaching" });
const profiles = [golfClubs, golfHq, stripe];

const keywords: ApprovalKeyword[] = [
  { label: "Golf", matchText: "golf", excludeTerms: [], categoryId: "cat-kw", categoryName: "Golf (keyword)" },
  { label: "Fitness", matchText: "fitness", excludeTerms: ["refund"], categoryId: null, categoryName: null },
];

test("a transaction belongs to the business with the most specific alias", () => {
  assert.equal(findBusiness(profiles, "POS W/D GOLF HQ ALBANY-12:01")?.profile.id, "hq");
  assert.equal(findBusiness(profiles, "PIRONGIA GOLF CLUB")?.profile.id, "clubs");
  assert.equal(findBusiness(profiles, "GOLFHQ ONLINE 4421")?.alias.matchText, "golfhq online");
  assert.equal(findBusiness(profiles, "COUNTDOWN"), null);
  assert.equal(findBusiness(profiles, ""), null);
});

test("per-alias approval only approves the aliases that say so", () => {
  const online = autoApproval(profiles, [], "GOLFHQ ONLINE 4421", "out");
  assert.deepEqual(online, {
    label: "Golf HQ",
    categoryId: "cat-golf",
    categoryName: "Golf",
    approvedBy: 'business profile "Golf HQ"',
  });
  assert.equal(autoApproval(profiles, [], "GOLF HQ ALBANY", "out"), null);
});

test("an alias with its own category files its expenses there", () => {
  const station = profile("bp", "BP", [["bp"], ["bp cafe"]], { approveOut: "all", expenseCategoryId: "cat-fuel", expenseCategoryName: "Fuel" });
  station.aliases[1].expenseCategoryId = "cat-food";
  station.aliases[1].expenseCategoryName = "Food";
  assert.equal(autoApproval([station], [], "BP CONNECT 1234", "out")?.categoryName, "Fuel");
  assert.deepEqual(
    [autoApproval([station], [], "BP CAFE 1234", "out")?.categoryId, autoApproval([station], [], "BP CAFE 1234", "out")?.categoryName],
    ["cat-food", "Food"],
  );
});

test("approval is per direction", () => {
  assert.equal(autoApproval(profiles, [], "STRIPE PAYOUT", "in")?.label, "Stripe");
  assert.equal(autoApproval(profiles, [], "STRIPE PAYOUT", "in")?.categoryId, "cat-coaching");
  assert.equal(autoApproval(profiles, [], "STRIPE FEES", "out"), null);
  assert.equal(autoApproval(profiles, [], "GOLFHQ ONLINE", "in"), null);
});

test("a keyword approves what no business does, and the business still names it", () => {
  // Golf HQ's plain alias does not approve, the keyword "golf" does.
  assert.deepEqual(autoApproval(profiles, keywords, "GOLF HQ ALBANY", "out"), {
    label: "Golf HQ",
    categoryId: "cat-golf",
    categoryName: "Golf",
    approvedBy: 'keyword "Golf"',
  });
  // A business with no category of its own takes the keyword's.
  assert.deepEqual(autoApproval(profiles, keywords, "PIRONGIA GOLF CLUB", "out"), {
    label: "Golf clubs and courses",
    categoryId: "cat-kw",
    categoryName: "Golf (keyword)",
    approvedBy: 'keyword "Golf"',
  });
  // No business at all: the keyword's own label.
  assert.equal(autoApproval(profiles, keywords, "ANYTIME FITNESS", "out")?.label, "Fitness");
  assert.equal(autoApproval(profiles, keywords, "ANYTIME FITNESS REFUND", "out"), null);
  assert.equal(autoApproval(profiles, keywords, "COUNTDOWN", "out"), null);
});

test("a row reads into a profile, the coach's logo before the bank's", () => {
  const read = businessProfileFromRow({
    id: "p1",
    name: "Bunnings",
    logo_url: null,
    bank_logo_url: "https://cdn.example/bunnings.png",
    gst_status: "paid",
    approve_out: "all",
    approve_in: "nonsense",
    aliases: [{ id: "a1", match_text: "bunnings", exclude_terms: ["refund"], auto_approve: true }],
  });
  assert.equal(read.logoUrl, "https://cdn.example/bunnings.png");
  assert.deepEqual([read.gstStatus, read.approveOut, read.approveIn], ["paid", "all", "off"]);
  assert.deepEqual(read.aliases, [
    { id: "a1", matchText: "bunnings", excludeTerms: ["refund"], autoApprove: true, expenseCategoryId: "", expenseCategoryName: "" },
  ]);
  assert.equal(businessProfileFromRow({ id: "p2", name: "X", logo_url: "data:image/png;base64,AA", bank_logo_url: "b" }).logoUrl, "data:image/png;base64,AA");
  assert.equal(businessProfileFromRow({ id: "p3", name: "Y" }).gstStatus, "unknown");
});

test("a suggested alias drops the numbers and the bank's lead-in words", () => {
  assert.equal(suggestAliasText("POS W/D GOLF HQ ALBANY-12:01 4835"), "golf hq albany");
  assert.equal(suggestAliasText("Card 1234 BUNNINGS - 9510 MT ROSKILL"), "bunnings mt roskill");
  assert.equal(suggestAliasText("4835 12 01"), "");
});
