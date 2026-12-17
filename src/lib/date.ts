import type { Checkin, DayOutcome } from "@/types/database";

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz || typeof tz !== "string" || !tz.trim()) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export function getBrowserTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(tz) ? tz : "UTC";
  } catch {
    return "UTC";
  }
}

export function getTodayInTimeZone(timeZone: string, now: Date = new Date()): string {
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDaysToDateKey(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(
    dt.getUTCDate()
  )}`;
}

export function diffDaysBetweenKeys(laterKey: string, earlierKey: string): number {
  const [y1, m1, d1] = laterKey.split("-").map(Number);
  const [y2, m2, d2] = earlierKey.split("-").map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return NaN;
  const t1 = Date.UTC(y1, m1 - 1, d1, 12, 0, 0);
  const t2 = Date.UTC(y2, m2 - 1, d2, 12, 0, 0);
  return Math.round((t1 - t2) / 86_400_000);
}

export function isWithinAppealWindow(
  checkinDate: string,
  today: string,
  maxDays: number = 7
): boolean {
  const diff = diffDaysBetweenKeys(today, checkinDate);
  return Number.isFinite(diff) && diff >= 0 && diff <= maxDays;
}

export function formatReadableDate(dateStr: string): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return dateStr;
  const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatMonthHeading(year: number, monthIndex: number): string {
  const date = new Date(Date.UTC(year, monthIndex, 15, 12, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(date);
}

/**
 * Day classification rules:
 * - No check-ins: blank
 * - Done (+ optional skipped, 0 missed): kept
 * - Only skipped/pending_skip: skipped
 * - Only missed: missed
 * - Missed with done or skipped: mixed
 */
export function classifyDayOutcome(dayCheckins: Pick<Checkin, "status">[]): DayOutcome {
  if (dayCheckins.length === 0) return "blank";
  let doneCount = 0;
  let missedCount = 0;
  let skippedCount = 0;

  for (const entry of dayCheckins) {
    if (entry.status === "done") doneCount += 1;
    else if (entry.status === "missed") missedCount += 1;
    else if (entry.status === "skipped" || entry.status === "pending_skip") {
      skippedCount += 1;
    }
  }

  if (missedCount === 0 && doneCount > 0) return "kept";
  if (missedCount === 0 && doneCount === 0 && skippedCount > 0) return "skipped";
  if (missedCount > 0 && doneCount === 0 && skippedCount === 0) return "missed";
  if (missedCount > 0 && (doneCount > 0 || skippedCount > 0)) return "mixed";
  return "blank";
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toDateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}
