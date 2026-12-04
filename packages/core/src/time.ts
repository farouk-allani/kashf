// ISO 8601 ↔ consensus timestamps without Date (this entry is pure): civil-date arithmetic on UTC,
// exact to the nanosecond, the same in every JS engine.

const ISO_RE =
  /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]{1,9}))?(Z|[+-][0-9]{2}:[0-9]{2})$/;

/** Days since 1970-01-01 for a proleptic Gregorian date (H. Hinnant's days_from_civil). */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(days: number): [number, number, number] {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (month <= 2 ? 1 : 0), month, day];
}

/**
 * "2026-12-04T05:00:00Z" → "1796360400.000000000"; "2026-12-04T00:00:00.5-05:00" →
 * "1796360400.500000000". Throws on anything else, including impossible dates (Feb 30), leap
 * seconds and times before 1970.
 */
export function isoToConsensus(iso: string): string {
  const m = ISO_RE.exec(iso);
  if (!m) throw new Error(`"${iso}" is not an ISO 8601 date-time with a time zone`);
  const [, ys = "", mos = "", ds = "", hs = "", mis = "", ss = "", frac = "", zone = "Z"] = m;
  const [year, month, day, hour, minute, second] = [ys, mos, ds, hs, mis, ss].map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const days = daysFromCivil(year, month, day);
  const [cy, cm, cd] = civilFromDays(days);
  if (cy !== year || cm !== month || cd !== day || hour > 23 || minute > 59 || second > 59) {
    throw new Error(`"${iso}" is not a real date-time`);
  }
  let offset = 0;
  if (zone !== "Z") {
    const sign = zone.startsWith("-") ? -1 : 1;
    const [oh = 0, om = 0] = zone.slice(1).split(":").map(Number);
    if (oh > 23 || om > 59) throw new Error(`"${iso}" has an impossible time-zone offset`);
    offset = sign * (oh * 3600 + om * 60);
  }
  const seconds = days * 86400 + hour * 3600 + minute * 60 + second - offset;
  if (seconds < 0) throw new Error(`"${iso}" is before 1970`);
  return `${seconds}.${frac.padEnd(9, "0")}`;
}

/** "1796360400.000000000" → "2026-12-04T05:00:00.000000000Z" (UTC, nanoseconds kept). */
export function consensusToIso(ts: string): string {
  const m = /^([0-9]+)\.([0-9]{9})$/.exec(ts);
  if (!m) throw new Error(`"${ts}" is not a consensus timestamp`);
  const [, secsText = "", nanos = ""] = m;
  const secs = Number(secsText);
  const days = Math.floor(secs / 86400);
  const rest = secs - days * 86400;
  const [y, mo, d] = civilFromDays(days);
  const two = (n: number) => String(n).padStart(2, "0");
  const time = `${two(Math.floor(rest / 3600))}:${two(Math.floor((rest % 3600) / 60))}:${two(rest % 60)}`;
  return `${String(y).padStart(4, "0")}-${two(mo)}-${two(d)}T${time}.${nanos}Z`;
}

/** The UTC day (YYYY-MM-DD) a consensus timestamp falls on, for DAILY messages. */
export function utcDay(ts: string): string {
  return consensusToIso(ts).slice(0, 10);
}

/**
 * A statement never reaches closer to "now" than this: the mirror node lags consensus by a few
 * seconds, and a transaction it had not ingested yet would make a later rebuild hash differently.
 */
export const PERIOD_END_MARGIN_SECONDS = 30;

const DAY_SECONDS = 86_400;

/** The first and last consensus timestamps of a UTC day (YYYY-MM-DD). */
export function utcDayBounds(day: string): { from: string; to: string } {
  const from = isoToConsensus(`${day}T00:00:00Z`);
  const start = Number(from.split(".")[0]);
  return { from, to: `${start + DAY_SECONDS - 1}.999999999` };
}

/** The UTC day after `day` (YYYY-MM-DD). */
export function nextUtcDay(day: string): string {
  const start = Number(isoToConsensus(`${day}T00:00:00Z`).split(".")[0]);
  return utcDay(`${start + DAY_SECONDS}.000000000`);
}
