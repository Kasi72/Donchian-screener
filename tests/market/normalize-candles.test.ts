import { describe, expect, it } from "vitest";

import {
  MINIMUM_CANDLE_COUNT,
  isCandleComplete,
  normalizeCandles,
} from "@/lib/market/normalize-candles";

const IST = "+05:30";

function candle(time: string, overrides: Record<string, unknown> = {}) {
  return {
    date: new Date(time),
    open: 100,
    high: 105,
    low: 99,
    close: 103,
    volume: 1_000,
    ...overrides,
  };
}

describe("normalizeCandles", () => {
  it("sorts chronologically, keeps one candle per timestamp, rejects null OHLC, and excludes a forming candle", () => {
    const now = new Date(`2026-08-10T10:07:00${IST}`);
    const older = candle(`2026-08-10T09:55:00${IST}`);
    const duplicate = candle(`2026-08-10T10:00:00${IST}`, { close: 104 });
    const duplicateReplacement = candle(`2026-08-10T10:00:00${IST}`, {
      high: 107,
      close: 106,
    });
    const invalid = candle(`2026-08-10T09:50:00${IST}`, { close: null });
    const forming = candle(`2026-08-10T10:05:00${IST}`);

    const result = normalizeCandles(
      [forming, duplicate, invalid, older, duplicateReplacement],
      "5m",
      now,
    );

    expect(result.candles).toEqual([
      expect.objectContaining({ time: older.date.getTime(), close: 103 }),
      expect.objectContaining({ time: duplicate.date.getTime(), close: 106 }),
    ]);
    expect(result.status).toBe("INVALID_CANDLES");
    expect(result.asOf).toBe(duplicate.date.getTime());
  });

  it("rejects a completed feed whose newest candle is stale", () => {
    const now = new Date(`2026-08-10T12:00:00${IST}`);
    const stale = candle(`2026-08-10T11:30:00${IST}`);

    const result = normalizeCandles(
      Array.from({ length: MINIMUM_CANDLE_COUNT }, () => stale),
      "5m",
      now,
    );

    expect(result.status).toBe("STALE_DATA");
    expect(result.candles).toHaveLength(1);
  });

  it("reports insufficient history after cleaning otherwise valid completed candles", () => {
    const now = new Date(`2026-08-07T16:00:00${IST}`);
    const sessionStarts = [
      new Date(`2026-08-06T09:15:00${IST}`).getTime(),
      new Date(`2026-08-07T09:15:00${IST}`).getTime(),
    ];
    const candles = sessionStarts
      .flatMap((sessionStart) =>
        Array.from({ length: 75 }, (_, index) =>
          candle(new Date(sessionStart + index * 5 * 60_000).toISOString()),
        ),
      )
      .slice(-(MINIMUM_CANDLE_COUNT - 1));

    const result = normalizeCandles(candles, "5m", now);

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles).toHaveLength(MINIMUM_CANDLE_COUNT - 1);
  });

  it("reports invalid candles when no completed quote has a usable OHLC payload", () => {
    const now = new Date(`2026-08-10T10:07:00${IST}`);

    const result = normalizeCandles(
      [candle(`2026-08-10T09:00:00${IST}`, { high: null })],
      "5m",
      now,
    );

    expect(result).toMatchObject({
      status: "INVALID_CANDLES",
      candles: [],
      asOf: 0,
    });
  });

  it("keeps a valid duplicate but rejects the partially malformed feed", () => {
    const now = new Date(`2026-08-10T10:07:00${IST}`);
    const valid = candle(`2026-08-10T10:00:00${IST}`);
    const invalidLaterDuplicate = candle(`2026-08-10T10:00:00${IST}`, { close: null });

    const result = normalizeCandles([valid, invalidLaterDuplicate], "5m", now);

    expect(result).toMatchObject({
      status: "INVALID_CANDLES",
      candles: [expect.objectContaining({ time: valid.date.getTime(), close: 103 })],
    });
  });

  it("ignores a newer Yahoo partial snapshot when older completed candles are valid", () => {
    const now = new Date(`2026-08-14T12:00:00${IST}`);
    const completed = candle(`2026-08-12T09:15:00${IST}`);
    const partialLatest = candle(`2026-08-13T09:15:00${IST}`, { close: null, volume: 9_704_703 });

    const result = normalizeCandles([completed, partialLatest], "1d", now);

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles).toHaveLength(1);
    expect(result.candles[0].time).toBe(completed.date.getTime());
  });

  it("does not let a malformed latest intraday snapshot hide a stale completed feed", () => {
    const result = normalizeCandles(
      [
        candle(`2026-08-06T15:25:00${IST}`),
        candle(`2026-08-07T15:25:00${IST}`, { close: null }),
      ],
      "5m",
      new Date(`2026-08-07T16:00:00${IST}`),
    );

    expect(result.status).toBe("STALE_DATA");
  });

  it("reports invalid candles for a nonempty feed with only unparseable timestamps", () => {
    const now = new Date(`2026-08-10T12:00:00${IST}`);

    const result = normalizeCandles([candle("not-a-date")], "5m", now);

    expect(result).toMatchObject({
      status: "INVALID_CANDLES",
      candles: [],
      asOf: 0,
    });
  });

  it("does not mark a complete final intraday bar stale overnight", () => {
    const finalBar = candle(`2026-08-10T15:25:00${IST}`);

    const result = normalizeCandles(
      [finalBar],
      "5m",
      new Date(`2026-08-11T08:00:00${IST}`),
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
  });

  it("does not mark a Friday final intraday candle stale during the weekend", () => {
    const friday = candle(`2026-08-07T15:25:00${IST}`);

    const result = normalizeCandles(
      [friday],
      "5m",
      new Date(`2026-08-09T12:00:00${IST}`),
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
  });

  it.each([
    ["off-session", `2026-08-07T08:00:00${IST}`],
    ["misaligned", `2026-08-07T09:17:00${IST}`],
    ["weekend", `2026-08-08T09:15:00${IST}`],
    ["exchange holiday", `2026-03-03T09:15:00${IST}`],
  ])("rejects a %s intraday bar", (_name, time) => {
    const result = normalizeCandles(
      [candle(time)],
      "5m",
      new Date(`2026-08-07T16:00:00${IST}`),
    );

    expect(result).toMatchObject({ status: "INVALID_CANDLES", candles: [] });
  });

  it("retains settled historical special-session daily aggregates at recognized Yahoo start times", () => {
    const quotes = [
      candle(`2022-10-24T18:15:00${IST}`, { adjclose: 103 }),
      candle(`2025-02-01T09:15:00${IST}`, { adjclose: 103 }),
      candle(`2026-08-07T09:15:00${IST}`, { adjclose: 103 }),
    ];

    const result = normalizeCandles(
      quotes,
      "1d",
      new Date(`2026-08-09T16:00:00${IST}`),
      { adjustmentMode: "BACK_ADJUSTED" },
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles).toHaveLength(3);
  });

  it("drops Yahoo zero-volume flat placeholders on an exchange holiday", () => {
    const holidayPlaceholder = candle(`2026-05-01T09:15:00${IST}`, {
      open: 318.35,
      high: 318.35,
      low: 318.35,
      close: 318.35,
      adjclose: 318.35,
      volume: 0,
    });
    const valid = candle(`2026-08-07T09:15:00${IST}`, { adjclose: 103 });

    const result = normalizeCandles(
      [holidayPlaceholder, valid],
      "1d",
      new Date(`2026-08-07T16:00:00${IST}`),
      { adjustmentMode: "BACK_ADJUSTED" },
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles).toEqual([
      expect.objectContaining({ time: valid.date.getTime() }),
    ]);
  });

  it("retains a zero-volume flat candle when it belongs to a valid completed session", () => {
    const quiet = candle(`2026-08-07T10:00:00${IST}`, {
      open: 318.35,
      high: 318.35,
      low: 318.35,
      close: 318.35,
      volume: 0,
    });
    const result = normalizeCandles([quiet], "5m", new Date(`2026-08-07T10:05:00${IST}`));
    expect(result.candles).toEqual([expect.objectContaining({ time: quiet.date.getTime(), volume: 0 })]);
  });

  it.each(["open", "high", "low"])("rejects a completed candle whose %s is zero", (field) => {
    const result = normalizeCandles(
      [candle(`2026-08-07T09:15:00${IST}`, { [field]: 0 })],
      "1d",
      new Date(`2026-08-07T16:00:00${IST}`),
    );
    expect(result.status).toBe("INVALID_CANDLES");
    expect(result.candles).toHaveLength(0);
  });

  it("drops Yahoo zero-volume flat live snapshots outside the hourly grid", () => {
    const finalHour = candle(`2026-08-07T15:15:00${IST}`);
    const closeSnapshot = candle(`2026-08-07T15:30:00${IST}`, {
      open: 267.95,
      high: 267.95,
      low: 267.95,
      close: 267.95,
      volume: 0,
    });

    const result = normalizeCandles(
      [finalHour, closeSnapshot],
      "1h",
      new Date(`2026-08-07T16:00:00${IST}`),
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles).toEqual([
      expect.objectContaining({ time: finalHour.date.getTime() }),
    ]);
  });

  it("drops Yahoo wholly empty hourly placeholders without hiding partial corruption", () => {
    const emptyPlaceholder = candle(`2026-05-01T09:15:00${IST}`, {
      open: null,
      high: null,
      low: null,
      close: null,
      volume: null,
    });
    const finalHour = candle(`2026-08-07T15:15:00${IST}`);

    const result = normalizeCandles(
      [emptyPlaceholder, finalHour],
      "1h",
      new Date(`2026-08-07T16:00:00${IST}`),
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles).toEqual([
      expect.objectContaining({ time: finalHour.date.getTime() }),
    ]);
  });

  it("accepts Yahoo hourly bars on the regular grid that overlap a modeled special session", () => {
    const first = candle(`2025-10-21T13:15:00${IST}`);
    const second = candle(`2025-10-21T14:15:00${IST}`);

    const result = normalizeCandles(
      [first, second],
      "1h",
      new Date(`2025-10-21T15:00:00${IST}`),
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles.map((item) => item.time)).toEqual([
      first.date.getTime(),
      second.date.getTime(),
    ]);
  });

  it("accepts the maintained 2025 Muhurat special session instead of treating it as a holiday", () => {
    const special = candle(`2025-10-21T13:45:00${IST}`);
    const result = normalizeCandles(
      [special],
      "1h",
      new Date(`2025-10-21T15:00:00${IST}`),
    );

    expect(result.candles).toEqual([
      expect.objectContaining({ time: special.date.getTime() }),
    ]);
  });

  it("keeps future weekday data usable after the maintained calendar range", () => {
    const result = normalizeCandles(
      [candle(`2027-01-04T09:55:00${IST}`)],
      "5m",
      new Date(`2027-01-04T10:00:00${IST}`),
    );

    expect(result).toMatchObject({
      status: "INSUFFICIENT_HISTORY",
      candles: [expect.objectContaining({ time: new Date(`2027-01-04T09:55:00${IST}`).getTime() })],
      adjustmentMode: "RAW",
    });
  });

  it("drops a future-calendar zero-volume placeholder rather than treating it as a candle", () => {
    const result = normalizeCandles(
      [candle(`2027-01-04T09:15:00${IST}`, { open: 100, high: 100, low: 100, close: 100, volume: 0 })],
      "5m",
      new Date(`2027-01-04T10:00:00${IST}`),
    );
    expect(result.candles).toEqual([]);
    expect(result.status).toBe("INSUFFICIENT_HISTORY");
  });

  it.each([
    ["1d", `2020-01-02T09:15:00${IST}`],
    ["1wk", `2020-01-06T09:15:00${IST}`],
    ["1mo", `2020-01-01T09:15:00${IST}`],
  ] as const)("accepts completed historical %s aggregates outside holiday-calendar coverage", (timeframe, historicalTime) => {
    const currentTime = timeframe === "1d"
      ? `2026-08-07T09:15:00${IST}`
      : timeframe === "1wk"
        ? `2026-08-03T09:15:00${IST}`
        : `2026-07-01T09:15:00${IST}`;
    const quotes = [historicalTime, currentTime].map((time) =>
      candle(time, { adjclose: 103 }),
    );

    const result = normalizeCandles(
      quotes,
      timeframe,
      new Date(`2026-08-10T16:00:00${IST}`),
      { adjustmentMode: "BACK_ADJUSTED" },
    );

    expect(result.status).not.toBe("DATA_QUALITY_LIMITATION");
    expect(result.candles).toHaveLength(2);
  });

  it("back-adjusts every daily equity OHLC field from Yahoo adjclose provenance", () => {
    const quote = candle(`2026-08-07T09:15:00${IST}`, {
      open: 100,
      high: 110,
      low: 90,
      close: 105,
      adjclose: 52.5,
    });

    const result = normalizeCandles(
      [quote],
      "1d",
      new Date(`2026-08-07T16:00:00${IST}`),
      { adjustmentMode: "BACK_ADJUSTED" },
    );

    expect(result.adjustmentMode).toBe("BACK_ADJUSTED");
    expect(result.candles).toEqual([
      {
        time: quote.date.getTime(),
        open: 50,
        high: 55,
        low: 45,
        close: 52.5,
        volume: 1_000,
      },
    ]);
  });

  it("keeps intraday OHLC raw even when Yahoo includes adjclose", () => {
    const quote = candle(`2026-08-07T09:15:00${IST}`, {
      close: 103,
      adjclose: 51.5,
    });

    const result = normalizeCandles(
      [quote],
      "5m",
      new Date(`2026-08-07T09:20:00${IST}`),
      { adjustmentMode: "RAW" },
    );

    expect(result.adjustmentMode).toBe("RAW");
    expect(result.candles[0].close).toBe(103);
  });

  it("does not mix raw and adjusted equity candles when adjclose is unavailable", () => {
    const result = normalizeCandles(
      [candle(`2026-08-07T09:15:00${IST}`)],
      "1d",
      new Date(`2026-08-07T16:00:00${IST}`),
      { adjustmentMode: "BACK_ADJUSTED" },
    );

    expect(result).toMatchObject({
      status: "INVALID_CANDLES",
      candles: [],
      adjustmentMode: "BACK_ADJUSTED",
    });
  });
});

describe("isCandleComplete", () => {
  it("uses Asia/Kolkata interval boundaries for intraday candles", () => {
    const candleStart = new Date(`2026-08-10T10:00:00${IST}`).getTime();

    expect(isCandleComplete(candleStart, "15m", new Date(`2026-08-10T10:14:59${IST}`))).toBe(false);
    expect(isCandleComplete(candleStart, "15m", new Date(`2026-08-10T10:15:00${IST}`))).toBe(true);
  });

  it("closes a daily candle at 15:30 on its Kolkata trading date", () => {
    const dayStart = new Date(`2026-08-10T09:15:00${IST}`).getTime();

    expect(isCandleComplete(dayStart, "1d", new Date(`2026-08-10T15:29:59${IST}`))).toBe(false);
    expect(isCandleComplete(dayStart, "1d", new Date(`2026-08-10T15:30:00${IST}`))).toBe(true);
  });

  it("closes a final shortened hourly bar at the Kolkata session close", () => {
    const finalHour = new Date(`2026-08-10T15:15:00${IST}`).getTime();

    expect(isCandleComplete(finalHour, "1h", new Date(`2026-08-10T15:29:59${IST}`))).toBe(false);
    expect(isCandleComplete(finalHour, "1h", new Date(`2026-08-10T15:30:00${IST}`))).toBe(true);
  });

  it("closes a weekly candle at Friday 15:30 Kolkata time", () => {
    const weekStart = new Date(`2026-08-03T09:15:00${IST}`).getTime();

    expect(isCandleComplete(weekStart, "1wk", new Date(`2026-08-07T15:29:59${IST}`))).toBe(false);
    expect(isCandleComplete(weekStart, "1wk", new Date(`2026-08-07T15:30:00${IST}`))).toBe(true);
  });

  it("closes a monthly candle on the final weekday at 15:30 Kolkata time", () => {
    const monthStart = new Date(`2026-05-01T09:15:00${IST}`).getTime();

    expect(isCandleComplete(monthStart, "1mo", new Date(`2026-05-29T15:29:59${IST}`))).toBe(false);
    expect(isCandleComplete(monthStart, "1mo", new Date(`2026-05-29T15:30:00${IST}`))).toBe(true);
  });
});
