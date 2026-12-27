import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  YahooMarketDataProvider,
  YahooProviderError,
  type YahooChartClient,
} from "@/lib/market/yahoo-provider";
import type { YahooCandle } from "@/lib/market/normalize-candles";
import { bullishRollover } from "@/lib/signals/donchian";
import { NSE_TRADING_CALENDAR } from "@/lib/market/nse-session";
import {
  BoundedCandleCache,
  GlobalRequestThrottle,
} from "@/lib/market/provider-controls";

const IST = "+05:30";

function completedQuotes() {
  const sessionStarts = [
    new Date(`2026-08-06T09:15:00${IST}`).getTime(),
    new Date(`2026-08-07T09:15:00${IST}`).getTime(),
  ];
  return sessionStarts
    .flatMap((sessionStart) =>
      Array.from({ length: 75 }, (_, index) => ({
        date: new Date(sessionStart + index * 5 * 60_000),
        open: 100,
        high: 105,
        low: 99,
        close: 103,
        adjclose: 51.5,
        volume: 1_000,
      })),
    )
    .slice(-100);
}

function clientReturning(quotes: YahooCandle[]): YahooChartClient {
  return {
    chart: vi.fn().mockResolvedValue({ quotes }),
  };
}

describe("YahooMarketDataProvider", () => {
  it("repairs the 400 vs 401 daily boundary without shifting shorter windows", async () => {
    const quotes: YahooCandle[] = [];
    for (let t = Date.parse("2025-05-09T09:15:00+05:30"); t <= Date.parse("2026-12-18T09:15:00+05:30"); t += 86400000) {
      const d = new Date(t);
      const day = d.toISOString().slice(0,10);
      const session = NSE_TRADING_CALENDAR.sessionFor({year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()});
      if (day === "2026-01-15") {
        quotes.push({date:t,open:260.15,high:260.15,low:260.15,close:260.15,volume:0});
      } else if (session.windows && day !== "2026-02-01") {
        quotes.push({date:t,open:220,high:232,low:day==="2025-05-09"?212.85:day==="2026-12-18"?214.77:215.31,close:229.78,volume:1000});
      }
    }
    const fetchReport = vi.fn(async (url: string) => new Response(
      "SYMBOL,SERIES,DATE1,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,CLOSE_PRICE,TTL_TRD_QNTY\nNLCINDIA,EQ," +
      (url.includes("01022026") ? "01-Feb-2026,260.90,265,243.85,245.90,1603907" : "08-Nov-2026,238.99,242,238.13,241.56,236769")));
    vi.stubGlobal("fetch", fetchReport);
    try {
      const provider = new YahooMarketDataProvider({client:clientReturning(quotes)});
      const result = await provider.getCandles("NLCINDIA.NS","1d",new Date("2026-12-19T12:00:00+05:30"));
      expect(result.status).toBe("OK");
      const last = result.candles.length - 1;
      expect(last).toBe(401);
      expect(bullishRollover(result.candles,last,400,0.01).passed).toBe(false);
      expect(bullishRollover(result.candles,last,401,0.01)).toEqual({passed:true,currentLdc:214.77,previousLdc:212.85});
      expect(fetchReport).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  const now = new Date(`2026-08-07T16:00:00${IST}`);

  it("fetches regular-session candles and normalizes the Yahoo result", async () => {
    const client = clientReturning(completedQuotes());
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 1 });

    const result = await provider.getCandles("RELIANCE.NS", "5m", now);

    expect(result.status).toBe("OK");
    expect(result.adjustmentMode).toBe("RAW");
    expect(result.candles).toHaveLength(100);
    expect(client.chart).toHaveBeenCalledWith(
      "RELIANCE.NS",
      expect.objectContaining({ interval: "5m", includePrePost: false }),
      expect.objectContaining({
        fetchOptions: expect.objectContaining({ signal: expect.any(AbortSignal) }),
      }),
    );
  });

  it("reconstructs completed weekly candles from daily OHLCV instead of trusting provider aggregates", async () => {
    const dates = ["03", "04", "05", "06", "07", "10"];
    const quotes = dates.map((day, index) => ({
      date: new Date(`2026-08-${day}T09:15:00${IST}`),
      open: 100 + index,
      high: 105 + index,
      low: 99 - index,
      close: 103 + index,
      volume: 1_000 + index,
    }));
    const client = clientReturning(quotes);
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 1 });

    const result = await provider.getCandles("RELIANCE.NS", "1wk", new Date(`2026-08-10T12:00:00${IST}`));

    expect(client.chart).toHaveBeenCalledWith(
      "RELIANCE.NS",
      expect.objectContaining({ interval: "1d" }),
      expect.anything(),
    );
    expect(result.candles).toEqual([expect.objectContaining({
      open: 100,
      high: 109,
      low: 95,
      close: 107,
      volume: 5_010,
    })]);
  });

  it("retries a transient Yahoo rate-limit response before returning normalized candles", async () => {
    const client: YahooChartClient = {
      chart: vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error("Too Many Requests"), { status: 429 }))
        .mockResolvedValueOnce({ quotes: completedQuotes() }),
    };
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 2, retryDelayMs: 0 });

    const result = await provider.getCandles("RELIANCE.NS", "5m", now);

    expect(result.status).toBe("OK");
    expect(client.chart).toHaveBeenCalledTimes(2);
  });

  it("returns SYMBOL_NOT_FOUND when Yahoo rejects the requested symbol", async () => {
    const client: YahooChartClient = {
      chart: vi.fn().mockRejectedValue(Object.assign(new Error("Not Found"), { status: 404 })),
    };
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 1 });

    await expect(provider.getCandles("MISSING.NS", "1d", now)).resolves.toEqual({
      status: "SYMBOL_NOT_FOUND",
      candles: [],
      asOf: 0,
      adjustmentMode: "RAW",
    });
  });

  it("returns PROVIDER_RATE_LIMITED after retryable rate limits are exhausted", async () => {
    const client: YahooChartClient = {
      chart: vi.fn().mockRejectedValue(Object.assign(new Error("Too Many Requests"), { status: 429 })),
    };
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 2, retryDelayMs: 0 });

    await expect(provider.getCandles("RELIANCE.NS", "1d", now)).resolves.toEqual({
      status: "PROVIDER_RATE_LIMITED",
      candles: [],
      asOf: 0,
      adjustmentMode: "RAW",
    });
  });

  it("surfaces unknown provider failures instead of disguising them as a signal result", async () => {
    const client: YahooChartClient = {
      chart: vi.fn().mockRejectedValue(Object.assign(new Error("socket reset"), { code: "ECONNRESET" })),
    };
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 1 });

    await expect(provider.getCandles("RELIANCE.NS", "1d", now)).rejects.toBeInstanceOf(
      YahooProviderError,
    );
  });

  it("keeps daily equity and index OHLC raw to match the source chart", async () => {
    const daily = [{
      date: new Date(`2026-08-07T09:15:00${IST}`),
      open: 100,
      high: 110,
      low: 90,
      close: 105,
      adjclose: 52.5,
      volume: 1_000,
    }];
    const client = clientReturning(daily);
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 1 });

    const equity = await provider.getCandles("RELIANCE.NS", "1d", now);
    const index = await provider.getCandles("^NSEI", "1d", now);

    expect(equity).toMatchObject({
      adjustmentMode: "RAW",
      candles: [{ open: 100, high: 110, low: 90, close: 105 }],
    });
    expect(index).toMatchObject({
      adjustmentMode: "RAW",
      candles: [{ open: 100, high: 110, low: 90, close: 105 }],
    });
  });

  it("repairs a completed daily row whose Yahoo close is null using the completed market price", async () => {
    const client: YahooChartClient = {
      chart: vi.fn().mockResolvedValue({
        quotes: [
          {
            date: new Date(`2026-08-12T09:15:00${IST}`),
            open: 100, high: 105, low: 99, close: 103, adjclose: 103, volume: 1_000,
          },
          {
            date: new Date(`2026-08-13T09:15:00${IST}`),
            open: 103, high: 106, low: 102, close: null, adjclose: null, volume: 1_200,
          },
        ],
        meta: {
          regularMarketTime: new Date(`2026-08-13T15:30:00${IST}`),
          regularMarketPrice: 105,
        },
      }),
    };
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 1 });

    const result = await provider.getCandles(
      "ACC.NS",
      "1d",
      new Date(`2026-08-14T12:00:00${IST}`),
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles.at(-1)).toMatchObject({ low: 102, close: 105 });
  });

  it("does not promote an actively forming daily row from the market price", async () => {
    const client: YahooChartClient = {
      chart: vi.fn().mockResolvedValue({
        quotes: [
          {
            date: new Date(`2026-08-12T09:15:00${IST}`),
            open: 100, high: 105, low: 99, close: 103, volume: 1_000,
          },
          {
            date: new Date(`2026-08-13T09:15:00${IST}`),
            open: 103, high: 106, low: 102, close: null, volume: 1_200,
          },
        ],
        meta: {
          regularMarketTime: new Date(`2026-08-13T15:15:00${IST}`),
          regularMarketPrice: 105,
        },
      }),
    };
    const provider = new YahooMarketDataProvider({ client, maxAttempts: 1 });

    const result = await provider.getCandles(
      "POWERGRID.NS",
      "1d",
      new Date(`2026-08-13T15:20:00${IST}`),
    );

    expect(result.status).toBe("INSUFFICIENT_HISTORY");
    expect(result.candles.at(-1)).toMatchObject({ low: 99, close: 103 });
  });

  it.each([600, "503"])(
    "does not classify non-numeric-5xx status %j as transient",
    async (status) => {
      const client: YahooChartClient = {
        chart: vi.fn().mockRejectedValue(Object.assign(new Error("upstream"), { status })),
      };
      const provider = new YahooMarketDataProvider({ client, maxAttempts: 3, retryDelayMs: 0 });

      await expect(provider.getCandles("RELIANCE.NS", "1d", now)).rejects.toBeInstanceOf(
        YahooProviderError,
      );
      expect(client.chart).toHaveBeenCalledOnce();
    },
  );

  it("reuses a bounded candle-cache entry for the same completed market interval", async () => {
    const client = clientReturning(completedQuotes());
    const cache = new BoundedCandleCache({ maxEntries: 2, ttlMs: 60_000 });
    const provider = new YahooMarketDataProvider({
      client,
      cache,
      throttle: new GlobalRequestThrottle({ maxConcurrent: 1, minSpacingMs: 0 }),
      maxAttempts: 1,
    });

    const first = await provider.getCandles("RELIANCE.NS", "5m", now);
    const second = await provider.getCandles(
      "RELIANCE.NS",
      "5m",
      new Date(now.getTime() + 1_000),
    );

    expect(second).toBe(first);
    expect(client.chart).toHaveBeenCalledOnce();
    expect(cache.size).toBe(1);
  });

  it("passes the request signal through Yahoo fetch options and preserves cancellation", async () => {
    let receivedSignal: AbortSignal | undefined;
    const client: YahooChartClient = {
      async chart(_symbol, _query, moduleOptions) {
        receivedSignal = moduleOptions?.fetchOptions.signal ?? undefined;
        return await new Promise((_resolve, reject) => {
          receivedSignal?.addEventListener("abort", () => reject(receivedSignal?.reason), {
            once: true,
          });
        });
      },
    };
    const provider = new YahooMarketDataProvider({
      client,
      throttle: new GlobalRequestThrottle({ maxConcurrent: 1, minSpacingMs: 0 }),
      maxAttempts: 1,
    });
    const controller = new AbortController();
    const pending = provider.getCandles("RELIANCE.NS", "5m", now, {
      signal: controller.signal,
      deadlineMs: Date.now() + 5_000,
    });
    await vi.waitFor(() => expect(receivedSignal).toBeDefined());
    controller.abort(new DOMException("cancelled", "AbortError"));

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(receivedSignal?.aborted).toBe(true);
  });
});

it("does not backfill a missing close with another day's price or cache stale data", async () => {
  const quotes = ["12","13"].map(day => ({ date: new Date(`2026-08-${day}T09:15:00+05:30`),
    open: 100, high: 105, low: 99, close: day === "12" ? 102 : null, volume: 1000 }));
  const client = { chart: vi.fn().mockResolvedValue({ quotes, meta: {
    regularMarketTime: new Date("2026-08-14T15:30:00+05:30"), regularMarketPrice: 103,
  } }) };
  const provider = new YahooMarketDataProvider({ client, cache: new BoundedCandleCache({ maxEntries: 2, ttlMs: 60000 }) });
  const now = new Date("2026-08-14T16:00:00+05:30");
  const result = await provider.getCandles("ACC.NS", "1d", now);
  expect(result.status).toBe("STALE_DATA");
  expect(result.candles).toHaveLength(1);
  await provider.getCandles("ACC.NS", "1d", now);
  expect(client.chart).toHaveBeenCalledTimes(2);
});
