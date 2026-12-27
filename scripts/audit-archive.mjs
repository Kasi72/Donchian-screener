import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Papa from "papaparse";
import { VERIFIED_NSE_WEEKEND_SESSION_DATES } from "../lib/market/verified-weekend-sessions.mjs";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const REQUIRED_COLUMNS = ["DATE", "OPEN", "HIGH", "LOW", "CLOSE", "VOLUME"];

function parseDate(value) {
  const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const month = MONTHS.indexOf(match[2]);
  if (month < 0) return null;
  const time = Date.UTC(Number(match[3]), month, Number(match[1]));
  return new Date(time).getUTCDate() === Number(match[1]) ? time : null;
}

function auditFile(name, raw) {
  const parsed = Papa.parse(raw, { header: true, skipEmptyLines: "greedy" });
  const headers = parsed.meta.fields ?? [];
  const renamedHeaders = Object.keys(parsed.meta.renamedHeaders ?? {});
  const missingColumns = REQUIRED_COLUMNS.filter((column) => !headers.includes(column));
  const duplicateColumns = headers.filter((column, index) => headers.indexOf(column) !== index);
  const counts = {
    rows: parsed.data.length,
    invalidDateRows: 0,
    invalidPriceOrVolumeRows: 0,
    weekendRows: 0,
    verifiedWeekendRows: 0,
    unverifiedWeekendRows: 0,
    unorderedRows: 0,
    duplicateDateRows: 0,
  };
  let previousTime = -Infinity;
  const seenDates = new Set();

  for (const row of parsed.data) {
    const time = parseDate(row.DATE);
    if (time === null) {
      counts.invalidDateRows++;
      continue;
    }
    if (seenDates.has(time)) counts.duplicateDateRows++;
    seenDates.add(time);
    if (time < previousTime) counts.unorderedRows++;
    previousTime = time;
    if ([0, 6].includes(new Date(time).getUTCDay())) {
      counts.weekendRows++;
      const dateKey = new Date(time).toISOString().slice(0, 10);
      if (VERIFIED_NSE_WEEKEND_SESSION_DATES.has(dateKey)) counts.verifiedWeekendRows++;
      else counts.unverifiedWeekendRows++;
    }

    const values = ["OPEN", "HIGH", "LOW", "CLOSE", "VOLUME"].map((key) => {
      const value = row[key];
      return typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
    });
    const [open, high, low, close, volume] = values;
    if (!values.every(Number.isFinite) || low <= 0 || volume < 0 ||
      low > Math.min(open, close) || high < Math.max(open, close)) {
      counts.invalidPriceOrVolumeRows++;
    }
  }

  const structuralErrors = parsed.errors.map((error) => ({ row: error.row, code: error.code }));
  const reasons = [];
  if (counts.rows === 0) reasons.push("no data rows");
  if (missingColumns.length) reasons.push("missing required columns");
  if (duplicateColumns.length || renamedHeaders.length) reasons.push("duplicate column names");
  if (structuralErrors.length) reasons.push("CSV parse errors");
  if (counts.invalidDateRows) reasons.push("invalid dates");
  if (counts.invalidPriceOrVolumeRows) reasons.push("invalid OHLCV values");
  if (counts.unverifiedWeekendRows) reasons.push("unverified weekend dates require session verification");
  if (counts.unorderedRows) reasons.push("out-of-order dates");
  if (counts.duplicateDateRows) reasons.push("duplicate dates");
  return {
    name,
    ...counts,
    structuralErrorCount: structuralErrors.length,
    missingColumns,
    duplicateColumns,
    renamedHeaders,
    structuralErrors,
    reasons,
    status: reasons.length ? "REVIEW_REQUIRED" : "CLEAN",
  };
}

export function auditArchive(directory) {
  const files = readdirSync(directory)
    .filter((name) => name.endsWith("_NS_OHLCV.csv"))
    .sort()
    .map((name) => auditFile(name, readFileSync(resolve(directory, name), "utf8")));
  const sum = (key) => files.reduce((total, file) => total + file[key], 0);
  return {
    version: "nse-archive-audit-v3",
    scope: "Read-only audit; no timestamps or prices are automatically repaired",
    filesScanned: files.length,
    filesClean: files.filter((file) => file.status === "CLEAN").length,
    filesRequiringReview: files.filter((file) => file.status !== "CLEAN").length,
    totals: {
      rows: sum("rows"),
      invalidDateRows: sum("invalidDateRows"),
      invalidPriceOrVolumeRows: sum("invalidPriceOrVolumeRows"),
      weekendRows: sum("weekendRows"),
      verifiedWeekendRows: sum("verifiedWeekendRows"),
      unverifiedWeekendRows: sum("unverifiedWeekendRows"),
      unorderedRows: sum("unorderedRows"),
      duplicateDateRows: sum("duplicateDateRows"),
      structuralErrors: sum("structuralErrorCount"),
    },
    files,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, output] = process.argv.slice(2);
  if (!directory || !output) throw new Error("Provide archive directory and NEW output path");
  const report = auditArchive(directory);
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...report, files: undefined }));
}
