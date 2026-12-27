import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { auditArchive } from "../../scripts/audit-archive.mjs";

const directories: string[] = [];
async function archiveWith(csv: string) {
  const directory = await mkdtemp(join(tmpdir(), "nse-archive-audit-"));
  directories.push(directory);
  await writeFile(join(directory, "TEST_NS_OHLCV.csv"), csv);
  return directory;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

it("reports clean weekday OHLCV files without counting file totals as date totals", async () => {
  const directory = await archiveWith(
    "DATE,OPEN,HIGH,LOW,CLOSE,VOLUME\n" +
      "09-Aug-2021,10,12,9,11,100\n10-Aug-2021,11,13,10,12,120\n",
  );
  const report = auditArchive(directory);
  expect(report).toMatchObject({
    filesScanned: 1,
    filesClean: 1,
    filesRequiringReview: 0,
    totals: { rows: 2, weekendRows: 0, invalidDateRows: 0 },
  });
  expect(report.files[0]?.status).toBe("CLEAN");
});

it("flags weekend, duplicate, unordered, malformed-date, and invalid OHLCV rows separately", async () => {
  const directory = await archiveWith(
    "DATE,OPEN,HIGH,LOW,CLOSE,VOLUME\n" +
      "15-Aug-2021,10,12,9,11,100\n10-Aug-2021,11,13,10,12,120\n" +
      "10-Aug-2021,11,10,12,12,-1\nnot-a-date,11,13,10,12,120\n" +
      "12-Nov-2023,10,12,9,11,100\n",
  );
  const report = auditArchive(directory);
  expect(report.totals).toMatchObject({
    rows: 5,
    weekendRows: 2,
    verifiedWeekendRows: 1,
    unverifiedWeekendRows: 1,
    unorderedRows: 1,
    duplicateDateRows: 1,
    invalidDateRows: 1,
    invalidPriceOrVolumeRows: 1,
  });
  expect(report.files[0]?.reasons).toEqual(expect.arrayContaining([
    "unverified weekend dates require session verification",
    "out-of-order dates",
    "duplicate dates",
    "invalid dates",
    "invalid OHLCV values",
  ]));
});

it("flags missing required columns as review-required instead of reporting a clean file", async () => {
  const directory = await archiveWith("DATE,OPEN,CLOSE\n09-Aug-2021,10,11\n");
  expect(auditArchive(directory).files[0]).toMatchObject({
    status: "REVIEW_REQUIRED",
    missingColumns: ["HIGH", "LOW", "VOLUME"],
  });
});

it("rejects parser-renamed duplicate CSV headers", async () => {
  const directory = await archiveWith("DATE,OPEN,HIGH,LOW,CLOSE,VOLUME,VOLUME\n09-Aug-2021,10,12,9,11,100,100\n");
  expect(auditArchive(directory).files[0]).toMatchObject({
    status: "REVIEW_REQUIRED",
    reasons: expect.arrayContaining(["duplicate column names"]),
    renamedHeaders: ["VOLUME_1"],
  });
});
