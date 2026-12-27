import type { YahooCandle } from "./normalize-candles";

// Yahoo can omit entire Sunday sessions. Never infer OHLC from adjacent days.
const sessions = [
  ["2026-02-01", "01-Feb-2026", "09:15", "15:30"],
] as const;
const reports = new Map<string, Promise<Map<string, YahooCandle>>>();

async function readReport(day: string, label: string, start: number) {
  const file = day.split("-").reverse().join("");
  const response = await fetch(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${file}.csv`,
    { signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw new Error("NSE session unavailable");
  const [header, ...lines] = (await response.text()).split(/\r?\n/);
  const fields = header.split(",").map(s => s.trim());
  const rows = new Map<string, YahooCandle>();
  for (const line of lines) {
    const values = line.split(",").map(s => s.trim());
    const get = (name: string) => values[fields.indexOf(name)];
    if (get("SERIES") !== "EQ" || get("DATE1") !== label) continue;
    const open = Number(get("OPEN_PRICE")), high = Number(get("HIGH_PRICE"));
    const low = Number(get("LOW_PRICE")), close = Number(get("CLOSE_PRICE"));
    const volume = Number(get("TTL_TRD_QNTY"));
    if (![open, high, low, close, volume].every(Number.isFinite) || volume <= 0 || low <= 0 ||
        low > Math.min(open, close) || high < Math.max(open, close)) continue;
    rows.set(get("SYMBOL") + ".NS", { date: start, open, high, low, close, volume });
  }
  if (!rows.size) throw new Error("Invalid NSE report date or schema");
  return rows;
}

export async function restoreSpecialSessions(symbol: string, quotes: YahooCandle[], now: Date) {
  if (!symbol.endsWith(".NS") || !quotes.length) return quotes;
  const days = new Set<number>();
  let first = Infinity;
  const istDay = (ms: number) => Math.floor((ms + 330 * 60_000) / 86400000);
  for (const q of quotes) {
    const time = new Date(q.date).getTime();
    if (!Number.isFinite(time)) continue;
    days.add(istDay(time));
    first = Math.min(first, time);
  }
  const additions = await Promise.all(sessions.map(async ([day, label, open, close]) => {
    const start = Date.parse(day + "T" + open + ":00+05:30");
    if (first >= start || days.has(istDay(start)) || now.getTime() < Date.parse(day + "T" + close + ":00+05:30")) return;
    let report = reports.get(day);
    if (!report) {
      report = readReport(day, label, start);
      reports.set(day, report);
      // Share downloads across symbols, but retry unavailable files on later scans.
      void report.catch(() => setTimeout(() => reports.delete(day), 30000).unref());
    }
    return report.then(rows => rows.get(symbol), () => undefined);
  }));
  const extra = additions.filter((row): row is YahooCandle => row !== undefined);
  return extra.length ? [...quotes, ...extra] : quotes;
}
