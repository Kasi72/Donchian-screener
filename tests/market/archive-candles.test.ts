import { describe, expect, it } from "vitest";
import {
  parseNseArchiveCandles,
  parseNseArchiveCandlesWithAudit,
  unverifiedWeekendSessionDates,
} from "@/lib/market/archive-candles";

const row = (DATE: string, OPEN = "10", HIGH = "12", LOW = "9", CLOSE = "11", VOLUME = "100") =>
  ({ DATE, OPEN, HIGH, LOW, CLOSE, VOLUME });

describe("NSE historical archive ingestion", () => {
  it("parses ordered OHLCV rows using the NSE session-open timestamp convention", () => {
    const candles = parseNseArchiveCandles([row("09-Aug-2021"), row("10-Aug-2021")]);
    expect(candles[0]).toEqual({
      time: Date.UTC(2021, 7, 9, 3, 45), open: 10, high: 12, low: 9, close: 11, volume: 100,
    });
  });

  it.each([
    [[row("09-Aug-2021"), row("09-Aug-2021")], "Duplicate or unordered"],
    [[row("10-Aug-2021"), row("09-Aug-2021")], "Duplicate or unordered"],
    [[row("09-Aug-2021", "10", "9", "8", "11")], "Invalid OHLCV"],
    [[row("09-Aug-2021", "10", "12", "9", "11", "NaN")], "Invalid OHLCV"],
    [[row("09-Aug-2021", "10", "12", "9", "11", "-1")], "Invalid OHLCV"],
    [[row("32-Aug-2021")], "Nonexistent archive date"],
    [[row("not-a-date")], "Invalid archive date"],
  ] as const)("rejects unsafe archive rows", (rows, message) => {
    expect(() => parseNseArchiveCandles(rows)).toThrow(message);
  });

  it("accepts only listed exchange weekend dates and leaves other weekend rows flagged", () => {
    const known = parseNseArchiveCandles([row("12-Nov-2023")]);
    const budget = parseNseArchiveCandles([row("01-Feb-2025")]);
    expect(unverifiedWeekendSessionDates(known)).toEqual([]);
    expect(unverifiedWeekendSessionDates(budget)).toEqual([]);
    expect(() => parseNseArchiveCandles([row("08-Nov-2026")])).toThrow("NSE was closed");
    expect(() => parseNseArchiveCandles([row("15-Aug-2021")])).toThrow("NSE was closed");
  });

  it("drops flat zero-volume holiday placeholders but rejects purported holiday trades", () => {
    expect(parseNseArchiveCandles([row("28-May-2026", "10", "10", "10", "10", "0")])).toEqual([]);
    expect(parseNseArchiveCandlesWithAudit([
      row("28-May-2026", "10", "10", "10", "10", "0"),
      row("29-May-2026"),
    ])).toMatchObject({ droppedClosedSessionPlaceholders: 1, candles: [{ close: 11 }] });
    expect(() => parseNseArchiveCandles([row("28-May-2026")])).toThrow("NSE was closed");
  });

  it("rejects empty input", () => {
    expect(() => parseNseArchiveCandles([])).toThrow("no data rows");
  });
});
