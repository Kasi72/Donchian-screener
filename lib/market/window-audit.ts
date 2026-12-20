import type { Candle } from "./provider";
import { NSE_TRADING_CALENDAR, type NseTradingCalendar } from "./nse-session";

export interface DailyCandleWindowAudit {
  expectedSessions: number;
  observedSessions: number;
  missingSessions: number;
  complete: boolean;
  provisional?: boolean;
}

export interface IntradayCandleWindowAudit {
  expectedBars: number;
  observedBars: number;
  missingBars: number;
  provisional?: boolean;
  complete: boolean;
}

const KOLKATA_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function dateParts(time: number): { year: number; month: number; day: number } {
  const parts = Object.fromEntries(
    KOLKATA_DATE.formatToParts(new Date(time))
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, Number(value)]),
  );
  return { year: parts.year, month: parts.month, day: parts.day };
}

function dateKey(time: number): string {
  const { year, month, day } = dateParts(time);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function dayEpoch(time: number): number {
  const { year, month, day } = dateParts(time);
  return Date.UTC(year, month - 1, day);
}

export function auditDailyCandleWindow(
  candles: readonly Candle[],
  startIndex: number,
  endIndex: number,
  calendar: NseTradingCalendar = NSE_TRADING_CALENDAR,
): DailyCandleWindowAudit {
  if (
    !Number.isInteger(startIndex) ||
    !Number.isInteger(endIndex) ||
    startIndex < 0 ||
    endIndex < startIndex ||
    endIndex >= candles.length
  ) {
    throw new RangeError("Daily candle window indices are invalid");
  }

  const start = dayEpoch(candles[startIndex].time);
  const end = dayEpoch(candles[endIndex].time);
  const observed = new Set(
    candles.slice(startIndex, endIndex + 1).map(({ time }) => dateKey(time)),
  );
  let expectedSessions = 0;
  let observedSessions = 0;
  let provisional = false;
  for (let day = start; day <= end; day += 86_400_000) {
    const session = calendar.sessionFor(dateParts(day));
    if (session.kind === "UNSUPPORTED" || session.kind === "FALLBACK") provisional = true;
    if (!session.windows) continue;
    expectedSessions++;
    if (observed.has(dateKey(day))) observedSessions++;
  }
  const missingSessions = Math.max(0, expectedSessions - observedSessions);
  return {
    expectedSessions,
    observedSessions,
    missingSessions,
    complete: missingSessions === 0 && expectedSessions > 0 && observed.size === endIndex - startIndex + 1,
    ...(provisional ? { provisional } : {}),
  };
}

const INTRADAY_MINUTES: Record<"5m" | "15m" | "1h", number> = { "5m": 5, "15m": 15, "1h": 60 };
// Enumerate scheduled starts, not just gaps between adjacent observations.
export function auditIntradayCandleWindow(
  candles: readonly Candle[], startIndex: number, endIndex: number, timeframe: "5m" | "15m" | "1h",
): IntradayCandleWindowAudit {
  if (!Number.isInteger(startIndex) || !Number.isInteger(endIndex) || startIndex < 0 || endIndex < startIndex || endIndex >= candles.length) {
    throw new RangeError("Intraday candle window indices are invalid");
  }
  const intervalMs = INTRADAY_MINUTES[timeframe] * 60_000;
  const first = candles[startIndex].time;
  const last = candles[endIndex].time;
  const expected = new Set<number>();
  let provisional = false;
  for (let day = dayEpoch(first); day <= dayEpoch(last); day += 86_400_000) {
    const session = NSE_TRADING_CALENDAR.sessionFor(dateParts(day));
    if (session.kind === "UNSUPPORTED" || session.kind === "FALLBACK") provisional = true;
    for (const window of session.windows ?? []) {
      const open = day + (window.openMinutes - 330) * 60_000;
      const close = day + (window.closeMinutes - 330) * 60_000;
      // Special sessions can be supplied on the ordinary Yahoo hourly grid.
      const offset = ((window.openMinutes - 555) * 60_000 % intervalMs + intervalMs) % intervalMs;
      const grid = session.kind === "SPECIAL" && offset && candles.slice(startIndex, endIndex + 1)
        .some(({ time }) => time >= open - offset && time < close && (time - open + offset) % intervalMs === 0)
        ? open - offset : open;
      for (let time = grid; time < close; time += intervalMs) {
        if (time >= first && time <= last) expected.add(time);
      }
    }
  }
  const observed = new Set<number>();
  let ordered = true;
  for (let i = startIndex; i <= endIndex; i++) {
    const time = candles[i].time;
    if (i > startIndex && time <= candles[i - 1].time) ordered = false;
    if (expected.has(time)) observed.add(time);
  }
  const missingBars = expected.size - observed.size;
  return { expectedBars: expected.size, observedBars: observed.size, missingBars,
    complete: ordered && missingBars === 0 && observed.size === endIndex - startIndex + 1,
    ...(provisional ? { provisional } : {}) };
}
