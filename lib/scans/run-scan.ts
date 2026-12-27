import type { UniverseInstrument } from "@/lib/domain/types";
import { auditDailyCandleWindow, auditIntradayCandleWindow } from "@/lib/market/window-audit";
import type { MarketDataProvider, Timeframe } from "@/lib/market/provider";
import { scanSymbol, type ScanItemResult } from "@/lib/signals/scan-symbol";

export const SCAN_CONCURRENCY = 6;
export const DEFAULT_ITEM_TIMEOUT_MS = 15_000;

export interface RunScanOptions {
  tracked?: ReadonlySet<string>;
  now?: Date;
  signal?: AbortSignal;
  itemTimeoutMs?: number;
  includeMarketContext?: boolean;
  benchmarkSymbol?: string;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("Scan aborted", "AbortError");
}

function isAbortLike(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

export async function runScan(
  instruments: readonly UniverseInstrument[],
  timeframe: Timeframe,
  provider: MarketDataProvider,
  options: RunScanOptions = {},
): Promise<ScanItemResult[]> {
  const now = options.now ?? new Date();
  const results = new Array<ScanItemResult>(instruments.length);
  const itemTimeoutMs = Math.max(
    1,
    Math.floor(options.itemTimeoutMs ?? DEFAULT_ITEM_TIMEOUT_MS),
  );
  let nextIndex = 0;
  const benchmarkSymbol = options.benchmarkSymbol ?? "^NSEI";
  let benchmarkResponse: Awaited<ReturnType<MarketDataProvider["getCandles"]>> | undefined;
  let benchmarkCandles: Awaited<ReturnType<MarketDataProvider["getCandles"]>>["candles"] | undefined;
  if (options.includeMarketContext && !options.signal?.aborted) {
    try {
      const benchmark = await provider.getCandles(benchmarkSymbol, timeframe, now, {
        signal: options.signal,
        deadlineMs: Date.now() + itemTimeoutMs,
      });
      if (benchmark.status === "OK") {
        benchmarkResponse = benchmark;
        benchmarkCandles = benchmark.candles;
      }
    } catch {
      // Market context is deliberately non-gating. The per-symbol scan remains
      // available and labels the context as unavailable.
    }
  }

  async function scanOne(instrument: UniverseInstrument): Promise<ScanItemResult> {
    if (options.signal?.aborted) throw abortReason(options.signal);
    const controller = new AbortController();
    const onRequestAbort = () => controller.abort(abortReason(options.signal!));
    options.signal?.addEventListener("abort", onRequestAbort, { once: true });
    const deadlineMs = Date.now() + itemTimeoutMs;
    const timeout = setTimeout(
      () => controller.abort(new DOMException("Provider request timed out", "TimeoutError")),
      itemTimeoutMs,
    );

    try {
      const symbolProvider = benchmarkResponse && instrument.symbol.trim().toUpperCase() === benchmarkSymbol
        ? { getCandles: async () => benchmarkResponse! }
        : provider;
      let followup: ScanItemResult["followup"];
      const trackingProvider: MarketDataProvider = {
        async getCandles(...args) {
          const response = await symbolProvider.getCandles(...args);
          if (response.status === "OK" && response.candles.length) {
            const recent = response.candles.slice(-12);
            const end = recent.length-1;
            const audit = timeframe === "1d" ? auditDailyCandleWindow(recent,0,end) :
              timeframe === "1wk" || timeframe === "1mo" ? undefined : auditIntradayCandleWindow(recent,0,end,timeframe);
            const aggregate= response.aggregateAudit;
            const verifiedAggregate=(timeframe==="1wk"||timeframe==="1mo") && recent.every(c=>{
              const a=aggregate?.find(a=>a.time===c.time);
              return a?.complete && a.expected>0 && a.expected===a.observed && a.unsupported===0 && a.invalid===0;
            });
            if (audit?.complete && !audit.provisional || verifiedAggregate) followup = recent;
          }
          return response;
        },
      };
      const result = await scanSymbol(instrument, timeframe, options.tracked?.has(instrument.symbol) ? trackingProvider : symbolProvider, {
        now,
        signal: controller.signal,
        deadlineMs,
        ...(benchmarkCandles ? { benchmarkCandles, benchmarkSymbol } : {}),
      });
      return followup && (result.status === "BUY" || result.status === "NO_SIGNAL") ? {...result,followup} : result;
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", onRequestAbort);
    }
  }

  async function worker(): Promise<void> {
    while (nextIndex < instruments.length) {
      if (options.signal?.aborted) throw abortReason(options.signal);
      const index = nextIndex;
      nextIndex += 1;
      const instrument = instruments[index];
      try {
        results[index] = await scanOne(instrument);
      } catch (error) {
        if (isAbortLike(error)) throw error;
        results[index] = {
          symbol: instrument.symbol,
          status: "PROVIDER_ERROR",
          message: `Scan failed for ${instrument.symbol}.`,
        };
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(SCAN_CONCURRENCY, instruments.length) },
      () => worker(),
    ),
  );
  return results;
}
