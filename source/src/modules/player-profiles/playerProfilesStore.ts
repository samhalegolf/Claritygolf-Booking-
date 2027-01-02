// Members made by hand used to be remembered on the device only. They are on
// the client record now (people.member); this reads what an older version left
// behind so it can be sent up once, and then removes it.

const LEGACY_KEYS = [
  "clarity.playerProfiles.manual",
  // Written by older versions and never read.
  "clarity.playerProfiles.notesStamp",
  "clarity.playerProfiles.created",
];

export function readLegacyManualMemberIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(LEGACY_KEYS[0]) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
  } catch {
    return [];
  }
}

export function clearLegacyManualMembers() {
  if (typeof window === "undefined") return;
  try {
    LEGACY_KEYS.forEach((key) => window.localStorage.removeItem(key));
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}
