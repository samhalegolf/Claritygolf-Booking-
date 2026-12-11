/**
 * Times, as a person says them and as the calendar needs them.
 *
 * An assistant hears "Thursday at ten" and has to turn it into an instant, and
 * that is where a spoken booking goes wrong: the wrong Thursday, or ten
 * o'clock in the wrong time zone. So the connector never makes the assistant
 * do offsets. It takes a plain local time ("2026-12-17T10:00"), reads it in
 * the business's own zone, and always answers with the weekday spelled out so
 * the assistant can say it back and the coach can catch a slip.
 */

/** Minutes the zone is ahead of UTC at this instant. */
function zoneOffsetMinutes(instantMs: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(instantMs))
      .map((part) => [part.type, part.value]),
  );
  const wallAsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((wallAsUtc - Math.floor(instantMs / 1000) * 1000) / 60_000);
}

const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * What an assistant sent as a time, as an ISO instant.
 *
 * "2026-12-17T10:00" and "2026-12-17" (midnight) are read on the business's
 * clock. Anything with its own offset or a Z is taken at its word. Throws on
 * anything else, naming what is wanted.
 */
export function localToInstant(value: string, timeZone: string): string {
  const text = String(value || "").trim();
  const local = LOCAL_PATTERN.exec(text);
  if (local) {
    const [, year, month, day, hour = "0", minute = "0", second = "0"] = local;
    const wallAsUtc = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
    const check = new Date(wallAsUtc);
    if (
      +month < 1 || +month > 12 || +hour > 23 || +minute > 59 || +second > 59 ||
      check.getUTCDate() !== +day || check.getUTCMonth() !== +month - 1
    ) {
      throw new Error(`'${text}' is not a real date and time.`);
    }
    // The offset depends on the instant, which depends on the offset. Two
    // passes settle it everywhere except inside a daylight-saving jump.
    let instant = wallAsUtc - zoneOffsetMinutes(wallAsUtc, timeZone) * 60_000;
    instant = wallAsUtc - zoneOffsetMinutes(instant, timeZone) * 60_000;
    return new Date(instant).toISOString();
  }
  const parsed = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(text) ? Date.parse(text) : NaN;
  if (!Number.isFinite(parsed)) {
    throw new Error(`'${text}' is not a time this understands. Use local time like 2026-12-17T10:00.`);
  }
  return new Date(parsed).toISOString();
}

export type LocalTime = {
  /** 2026-12-17 */
  date: string;
  /** 10:00, 24-hour */
  time: string;
  /** Thursday */
  weekday: string;
  /** Thursday 17 December 2026, 10:00 am */
  spoken: string;
};

/** An instant on the business's clock, in the pieces an assistant reads back. */
export function instantToLocal(iso: string, timeZone: string): LocalTime {
  const date = new Date(iso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const numeric = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const hour = Number(parts.hour);
  const twelve = `${hour % 12 || 12}:${parts.minute} ${hour < 12 ? "am" : "pm"}`;
  return {
    date: `${numeric.year}-${numeric.month}-${numeric.day}`,
    time: `${parts.hour}:${parts.minute}`,
    weekday: parts.weekday,
    spoken: `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}, ${twelve}`,
  };
}
