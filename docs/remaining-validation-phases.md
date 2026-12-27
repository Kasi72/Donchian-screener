# Validation implementation and activation boundary

Commands:
- npm run research:dataset -- <archive> <new-directory> [symbol-limit]
- npm run research:validate -- <dataset-directory> <new-report.json>

The report compares baseline, rejection, momentum, structure, contradiction filtering and combined evidence. Structure enters only after a completed breakout close, at the next open; stop and targets remain frozen. It excludes setups already stopped or already through Target 1. Stress doubles entry/exit slippage and fees.

Calibration is pooled by timeframe with same-time stocks grouped together. Training observations are purged by each label's actual completion timestamp, so the future outcome window cannot overlap a test fold on daily, weekly, monthly, or intraday data. Reports include held-out Brier/base-rate comparisons, drift and week-block expectancy uncertainty. The uncertainty is NOT an individual probability interval. Costs and fees are scenario estimates.

No live promotion occurs. Historical constituent membership, adjustment verification, untouched final holdout, prospective monitoring and capital-constrained portfolio validation remain required. No per-stock probability or automatic predictive ranking should be enabled from these research reports.

The full read-only archive audit found 1,414 files / 1,589,812 rows: 257,405 weekend-dated rows, of which 2,404 match documented special-session dates and 255,001 remain unverified; 14,388 duplicate-date rows; and 174 invalid OHLCV rows. There were no malformed date strings or CSV parser errors. 281 files had no detected date/row-integrity issue; 1,133 require review. Dataset ingestion rejects duplicate/unordered dates, invalid OHLCV rows, unsupported session dates, and nonzero purported trades on known closed sessions. It drops and counts only flat, zero-volume rows on confirmed closure dates; these are non-observations. Other weekend rows are not automatically removed or shifted. Verify source dates, timezone, and adjustment basis before using any affected file.

The strict daily research rebuild (`daily-outcomes-integrity-v6`) retained 281 files, rejected 1,133, and produced 14,543 historical signals spanning 2021-08-06 through 2026-08-05. It audited 314,413 source rows and dropped 741 flat zero-volume placeholders on confirmed closed sessions. The manifest records file hashes, row counts, exclusions, and rejection reasons. Outcome validation found 14,355 mature observations and four chronological validation folds; the model script produced 12 model/fold evaluations and reserved 2025-07-01 onward as an untouched final holdout. Gross/after-cost comparisons are not deployment evidence: the baseline showed negative pooled net expectancy (-0.38R, stress -0.57R), and the selected subsets are overlapping signal cohorts, not portfolio returns. Candidate ranking/probabilities remain disabled. The earlier 12-file pilot rejected 10 files and produced 69 signals from the 2 retained files; exploratory only.

NSE calendar corrections: 2023 Bakri Id closure is 2023-06-29 (not June 28); 2026-01-15 is a regular trading day (not an NSE holiday). The 2026-11-08 Muhurat date is scheduled, but exact session timings are not yet in the cited NSE holiday circular; until those timings are published/verified it remains excluded from the strict historical session calendar.

Weekly/monthly live setup and lifecycle verification now require source daily-session audit metadata throughout the relevant window. Missing, duplicate, unsupported or phantom sessions prevent certification. Historical replay with only aggregate OHLC and no underlying daily source cannot pass this audit.

Deployed calibration/monitoring integration and statistically validated probabilities remain unfinished. This phase is research tooling, not completion of all production phases.

