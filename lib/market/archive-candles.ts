import type { Candle } from "./provider";
import { NSE_TRADING_CALENDAR } from "./nse-session";
import { VERIFIED_NSE_WEEKEND_SESSION_DATES } from "./verified-weekend-sessions.mjs";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** Parse date-only NSE archive rows to the same session-open timestamp convention used by Yahoo daily candles. */
export interface ParsedNseArchiveCandles {
  candles: Candle[];
  droppedClosedSessionPlaceholders: number;
}

export function parseNseArchiveCandlesWithAudit(
  rows: readonly Record<string, unknown>[],
): ParsedNseArchiveCandles {
  if (rows.length === 0) throw new RangeError("Archive has no data rows");
  const candles: Candle[] = [];
  let droppedClosedSessionPlaceholders = 0;
  let previousTime = -Infinity;

  for (const [index, row] of rows.entries()) {
    const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(
      typeof row.DATE === "string" ? row.DATE.trim() : "",
    );
    if (!match) throw new RangeError(`Invalid archive date at row ${index + 2}`);
    const month = MONTHS.indexOf(match[2]);
    if (month < 0) throw new RangeError(`Invalid archive month at row ${index + 2}`);
    const time = Date.UTC(Number(match[3]), month, Number(match[1]), 3, 45);
    if (new Date(time).getUTCDate() !== Number(match[1])) {
      throw new RangeError(`Nonexistent archive date at row ${index + 2}`);
    }
    const number = (key: "OPEN" | "HIGH" | "LOW" | "CLOSE" | "VOLUME") => {
      const value = row[key];
      if (typeof value !== "string" && typeof value !== "number") return Number.NaN;
      if (typeof value === "string" && value.trim() === "") return Number.NaN;
      return Number(value);
    };
    const open = number("OPEN");
    const high = number("HIGH");
    const low = number("LOW");
    const close = number("CLOSE");
    const volume = number("VOLUME");
    if (![open, high, low, close, volume].every(Number.isFinite) ||
      Math.min(open, high, low, close) <= 0 || volume < 0 ||
      low > Math.min(open, close) || high < Math.max(open, close)) {
      throw new RangeError(`Invalid OHLCV values at row ${index + 2}`);
    }

    const session = NSE_TRADING_CALENDAR.sessionFor({
      year: Number(match[3]), month: month + 1, day: Number(match[1]),
    });
    if (session.kind === "CLOSED") {
      // NSE archive downloads sometimes include flat, zero-volume placeholders
      // for holidays. They contain no market observation and are safe to omit.
      if (volume === 0 && open === high && high === low && low === close) {
        droppedClosedSessionPlaceholders += 1;
        continue;
      }
      throw new RangeError(`NSE was closed on archive date at row ${index + 2}`);
    }
    if (session.kind === "UNSUPPORTED" || session.kind === "FALLBACK") {
      throw new RangeError(`No verified NSE session calendar for archive date at row ${index + 2}`);
    }
    if (time <= previousTime) {
      throw new RangeError(`Duplicate or unordered archive date at row ${index + 2}`);
    }
    candles.push({ time, open, high, low, close, volume });
    previousTime = time;
  }
  return { candles, droppedClosedSessionPlaceholders };
}

export function parseNseArchiveCandles(rows: readonly Record<string, unknown>[]): Candle[] {
  return parseNseArchiveCandlesWithAudit(rows).candles;
}

export function unverifiedWeekendSessionDates(candles: readonly Candle[]): string[] {
  return candles
    .filter((candle) => [0, 6].includes(new Date(candle.time).getUTCDay()))
    .map((candle) => new Date(candle.time).toISOString().slice(0, 10))
    .filter((date) => !VERIFIED_NSE_WEEKEND_SESSION_DATES.has(date));
}
