// node scripts/build-prediction-dataset.mjs archive-directory new-output-directory [symbol-limit]
import "./register-signal-typescript.mjs";
import { readFileSync, readdirSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import Papa from "papaparse";
const { replayHistoricalSignals } = await import("../lib/signals/historical-replay.ts");
const { parseNseArchiveCandlesWithAudit, unverifiedWeekendSessionDates } = await import("../lib/market/archive-candles.ts");
const [archive, output, limitArg] = process.argv.slice(2);
if (!archive || !output) throw new Error("Provide an archive directory and NEW output directory");
const limit = limitArg === undefined ? Infinity : Number(limitArg);
if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) throw new Error("Invalid symbol limit");
mkdirSync(dirname(resolve(output)), { recursive: true });
mkdirSync(output); // Never overwrite a prior research run.
const observations = resolve(output, "observations.jsonl");
writeFileSync(observations, "", { flag: "wx" });
const hash = (value) => createHash("sha256").update(value).digest("hex");
const manifest = { version: "prediction-dataset-v2", generatedAt: new Date().toISOString(),
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  workingDiffSha256: hash(execFileSync("git", ["diff", "HEAD"], { encoding: "utf8" })),
  adjustmentVerification: "UNVERIFIED_ARCHIVE", universeBias: "CURRENT_UNIVERSE_SURVIVORSHIP_NOT_RESOLVED",
  sessionVerification: "VERIFIED_NSE_CALENDAR_2021_2026; FUTURE_AND_UNSUPPORTED_DATES_REJECTED",
  sourceDateConvention: "DATE_ONLY_MAPPED_TO_09:15_AS_NSE_SESSION_KEY; SOURCE_TIMEZONE_NOT_IN_ARCHIVE",
  status: "BUILDING", execution: { slippageBps: 10, feeBps: 10, horizon: 10 }, files: [], failures: [] };
const archiveFiles = readdirSync(archive).filter((name) => name.endsWith("_NS_OHLCV.csv")).sort().slice(0, limit);
for (const [fileIndex, file] of archiveFiles.entries()) {
  try {
    const raw = readFileSync(resolve(archive, file), "utf8");
    const parsed = Papa.parse(raw, { header: true, skipEmptyLines: "greedy" });
    if (parsed.errors.length) throw new Error("Malformed CSV");
    const headers = parsed.meta.fields ?? [];
    const requiredHeaders = ["DATE", "OPEN", "HIGH", "LOW", "CLOSE", "VOLUME"];
    if (requiredHeaders.some((header) => !headers.includes(header))) throw new Error("Missing required archive columns");
    if (new Set(headers).size !== headers.length || Object.keys(parsed.meta.renamedHeaders ?? {}).length) {
      throw new Error("Duplicate archive columns");
    }
    const { candles, droppedClosedSessionPlaceholders } = parseNseArchiveCandlesWithAudit(parsed.data);
    const symbol = file.slice(0, -"_NS_OHLCV.csv".length);
    const unverifiedWeekendDates = unverifiedWeekendSessionDates(candles);
    if (unverifiedWeekendDates.length) {
      throw new Error(`Unverified weekend session date(s): ${unverifiedWeekendDates.slice(0, 5).join(", ")}`);
    }
    const verifiedWeekendSessions = candles.filter(c => [0, 6].includes(new Date(c.time).getUTCDay())).length;
    const report = await replayHistoricalSignals({ symbol }, "1d", candles, manifest.execution);
    for (const signal of report.signals) appendFileSync(observations, `${JSON.stringify({ ...signal, sourceSha256: hash(raw) })}\n`);
    manifest.files.push({ file, sha256: hash(raw), sourceRows: parsed.data.length,
      droppedClosedSessionPlaceholders, candles: candles.length, first: candles[0]?.time,
      last: candles.at(-1)?.time, verifiedWeekendSessions, signals: report.signals.length, statusCounts: report.statusCounts });
  } catch (error) {
    manifest.failures.push({ file, error: error instanceof Error ? error.message : String(error) });
  }
  if ((fileIndex + 1) % 100 === 0 || fileIndex + 1 === archiveFiles.length) {
    console.log(`Audited ${fileIndex + 1}/${archiveFiles.length}: ${manifest.files.length} accepted, ${manifest.failures.length} rejected`);
  }
}
manifest.status = manifest.failures.length ? "PARTIAL_RESEARCH_ONLY" : "RESEARCH_ONLY";
manifest.observationsSha256 = hash(readFileSync(observations));
writeFileSync(resolve(output, "manifest.json"), JSON.stringify(manifest, null, 2), { flag: "wx" });
if (!manifest.files.length) throw new Error("No archive files passed validation");
console.log(`Research dataset complete: ${manifest.files.length} accepted, ${manifest.failures.length} rejected, ${manifest.files.reduce((sum, file) => sum + file.signals, 0)} signals. ${manifest.status}.`);
