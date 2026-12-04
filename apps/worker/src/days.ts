// Which days the worker books, and over which period (pure: the caller passes "now"). Every UTC day
// from the one KASHF was created on to today. A day is closed once its last nanosecond is older than
// the covered end (now − PERIOD_END_MARGIN_SECONDS): a closed day gets a DAILY; today only gets the
// ENTRYs of what has happened so far.
import { compareTimestamps, nextUtcDay, utcDay, utcDayBounds } from "@kashf/core";

export type BookDay = { day: string; from: string; to: string; closed: boolean };

export function bookDays(o: { createdAt: string; coveredEnd: string }): BookDay[] {
  if (compareTimestamps(o.createdAt, o.coveredEnd) > 0) return [];
  const last = utcDay(o.coveredEnd);
  const days: BookDay[] = [];
  for (let day = utcDay(o.createdAt); ; day = nextUtcDay(day)) {
    const b = utcDayBounds(day);
    const closed = compareTimestamps(b.to, o.coveredEnd) <= 0;
    days.push({ day, from: b.from, to: closed ? b.to : o.coveredEnd, closed });
    if (day === last) break;
  }
  return days;
}
