/**
 * This file verifies the historical cohort comparison helper stays read-only, null-safe, and resilient
 * when optional research feature tables are incomplete or unavailable.
 */

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const {
  connectDatabase,
  buildCohortComparison,
  safeMedian,
  safeAverage,
  safeBooleanRate
} = require("../src/db");

function createTempDatabasePath() {
  const tempDir = path.join(__dirname, ".tmp");
  fs.mkdirSync(tempDir, { recursive: true });
  return path.join(tempDir, `cohorts-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
}

function cleanupDatabase(databasePath) {
  fs.rmSync(databasePath, { force: true });
  fs.rmSync(`${databasePath}-wal`, { force: true });
  fs.rmSync(`${databasePath}-shm`, { force: true });
}

function insertFixture(db) {
  const scanId = db.prepare(`
    INSERT INTO scans (
      timestamp,
      trigger_source,
      scan_version,
      scan_type,
      scan_settings_json
    )
    VALUES (?, ?, ?, ?, ?)
  `).run("2026-01-01T14:30:00.000Z", "cohort-test", "test", "production", "{}").lastInsertRowid;

  const insertObservation = db.prepare(`
    INSERT INTO stock_observations (
      scan_id,
      ticker,
      company_name,
      market_cap,
      price,
      observation_date,
      observation_datetime,
      timestamp
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertForward = db.prepare(`
    INSERT INTO forward_labels (
      scan_id,
      stock_observation_id,
      ticker,
      observation_date,
      max_gain_63d,
      failed_minus25pct_flag,
      outcome_status,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertDaily = db.prepare(`
    INSERT INTO daily_market_features (
      scan_id,
      stock_observation_id,
      ticker,
      date,
      return_20d,
      volume_vs_30d,
      rel_strength_vs_qqq_20d,
      close_location_value,
      float_shares
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertShare = db.prepare(`
    INSERT INTO share_structure_features (
      scan_id,
      ticker,
      date,
      float_shares,
      recent_offering_flag,
      short_interest_pct_float
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertScoring = db.prepare(`
    INSERT INTO scoring_snapshots (
      scan_id,
      stock_observation_id,
      ticker,
      date,
      composite_experimental_score,
      price_strength_score,
      scoring_model_version
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertCatalyst = db.prepare(`
    INSERT INTO catalyst_events (
      event_id,
      scan_id,
      stock_observation_id,
      ticker,
      event_date,
      event_type,
      named_customer_flag,
      catalyst_specificity_score
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertFiling = db.prepare(`
    INSERT INTO filing_features (
      filing_feature_id,
      filing_id,
      stock_observation_id,
      scan_id,
      ticker,
      filing_date,
      filing_type,
      ai_mentions,
      dilution_mentions,
      ai_revenue_language_flag
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const rows = [
    { ticker: "WIN1", gain: 80, volume: 4, offering: 1, ai: 2, aiFlag: 1 },
    { ticker: "WIN2", gain: 65, volume: null, offering: null, ai: null, aiFlag: null },
    { ticker: "WIN3", gain: 55, volume: 0, offering: 0, ai: 0, aiFlag: 0 },
    { ticker: "LOS1", gain: 20, volume: 1, offering: 0, ai: 1, aiFlag: 0 },
    { ticker: "LOS2", gain: 0, volume: 0, offering: 0, ai: 0, aiFlag: 0 },
    { ticker: "LOS3", gain: -15, volume: null, offering: null, ai: null, aiFlag: null }
  ];

  rows.forEach((row, index) => {
    const observationDate = `2026-01-0${index + 1}`;
    const observationId = insertObservation.run(
      scanId,
      row.ticker,
      `${row.ticker} Corp`,
      500_000_000 + (index * 10_000_000),
      10 + index,
      observationDate,
      `${observationDate}T14:30:00.000Z`,
      `${observationDate}T14:30:00.000Z`
    ).lastInsertRowid;
    insertForward.run(scanId, observationId, row.ticker, observationDate, row.gain, row.gain < -25 ? 1 : 0, "complete", "2026-04-01T00:00:00.000Z");
    insertDaily.run(scanId, observationId, row.ticker, observationDate, row.gain / 2, row.volume, row.gain / 3, 0.5, 25_000_000 + index);
    insertShare.run(scanId, row.ticker, observationDate, 25_000_000 + index, row.offering, 5 + index);
    insertScoring.run(scanId, observationId, row.ticker, observationDate, 50 + row.gain / 10, 40 + row.gain / 10, "current_v1");
    if (index === 0) {
      insertCatalyst.run("cat-a", scanId, observationId, row.ticker, observationDate, "contract_award", 1, 80);
      insertCatalyst.run("cat-b", scanId, observationId, row.ticker, observationDate, "contract_award", 0, 60);
      insertFiling.run("filing-a", "filing-a", String(observationId), scanId, row.ticker, observationDate, "8-K", row.ai, row.ai, row.aiFlag);
      insertFiling.run("filing-b", "filing-b", String(observationId), scanId, row.ticker, observationDate, "8-K", row.ai, row.ai, row.aiFlag);
    } else if (row.ai !== null) {
      insertFiling.run(`filing-${row.ticker}`, `filing-${row.ticker}`, String(observationId), scanId, row.ticker, observationDate, "10-Q", row.ai, row.ai, row.aiFlag);
    }
  });
}

function insertThresholdFixture(db, rows) {
  const scanId = db.prepare(`
    INSERT INTO scans (
      timestamp,
      trigger_source,
      scan_version,
      scan_type,
      scan_settings_json
    )
    VALUES (?, ?, ?, ?, ?)
  `).run("2026-02-01T14:30:00.000Z", "cohort-threshold-test", "test", "production", "{}").lastInsertRowid;

  const insertObservation = db.prepare(`
    INSERT INTO stock_observations (
      scan_id,
      ticker,
      company_name,
      market_cap,
      price,
      observation_date,
      observation_datetime,
      timestamp
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertForward = db.prepare(`
    INSERT INTO forward_labels (
      scan_id,
      stock_observation_id,
      ticker,
      observation_date,
      forward_return_63d,
      max_gain_63d,
      failed_minus25pct_flag,
      outcome_status,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  rows.forEach((row, index) => {
    const ticker = row.ticker || `THR${index + 1}`;
    const observationDate = `2026-02-${String(index + 1).padStart(2, "0")}`;
    const observationId = insertObservation.run(
      scanId,
      ticker,
      `${ticker} Corp`,
      500_000_000,
      10 + index,
      observationDate,
      `${observationDate}T14:30:00.000Z`,
      `${observationDate}T14:30:00.000Z`
    ).lastInsertRowid;
    insertForward.run(
      scanId,
      observationId,
      ticker,
      observationDate,
      row.forwardReturn63d ?? null,
      row.maxGain63d ?? null,
      row.failedMinus25Pct ? 1 : 0,
      "complete",
      "2026-05-01T00:00:00.000Z"
    );
  });
}

function withThresholdFixture(rows, callback) {
  const databasePath = createTempDatabasePath();
  const db = connectDatabase(databasePath);
  try {
    insertThresholdFixture(db, rows);
    return callback(db);
  } finally {
    db.close();
    cleanupDatabase(databasePath);
  }
}

function assertStructuredWarnings(result) {
  assert.ok(Array.isArray(result.warnings));
  result.warnings.forEach((warning) => {
    assert.equal(typeof warning, "object");
    assert.equal(typeof warning.code, "string");
    assert.equal(typeof warning.message, "string");
  });
}

function run() {
  assert.equal(safeMedian([0, null, 10]), 5);
  assert.equal(safeAverage([0, "", 10]), 5);
  assert.deepEqual(safeBooleanRate([1, 0, null, ""]), { rate: 0.5, trueCount: 1, nonNullCount: 2 });

  const databasePath = createTempDatabasePath();
  const db = connectDatabase(databasePath);
  try {
    insertFixture(db);
    const result = buildCohortComparison(db, {
      horizon: "63d",
      winnerThresholdPct: 50,
      loserMode: "below_winner_threshold",
      minCohortSize: 3
    });

    assert.equal(result.ok, true);
    assert.equal(result.summary.eligibleObservations, 6);
    assert.equal(result.summary.winnerCount, 3);
    assert.equal(result.summary.loserCount, 3);
    assert.equal(result.summary.thresholdConvention, "whole_percent");
    assert.equal(result.summary.thresholdConventionConfidence, "high");
    assert.equal(result.summary.isInsufficient, false);
    assertStructuredWarnings(result);

    const volumeMetric = result.metrics.find((metric) => metric.key === "volume_vs_30d");
    assert.equal(volumeMetric.winner.count, 2);
    assert.equal(volumeMetric.loser.count, 2);
    assert.equal(volumeMetric.winner.median, 2);
    assert.equal(volumeMetric.loser.median, 0.5);

    const offeringMetric = result.metrics.find((metric) => metric.key === "recent_offering_flag");
    assert.equal(offeringMetric.winner.count, 2);
    assert.equal(offeringMetric.winner.median, 0.5);
    assert.equal(offeringMetric.loser.count, 2);
    assert.equal(offeringMetric.loser.median, 0);

    const catalystMetric = result.metrics.find((metric) => metric.key === "catalyst_count");
    assert.equal(catalystMetric.winner.count, 3);
    assert.equal(result.summary.winnerCount, 3, "duplicate catalyst rows do not multiply winners");

    const filtered = buildCohortComparison(db, {
      horizon: "63d",
      winnerThresholdPct: 50,
      catalystType: "contract_award",
      minCohortSize: 1
    });
    assert.equal(filtered.summary.eligibleObservations, 1);
    assert.equal(filtered.summary.winnerCount, 1);

    db.exec("DROP TABLE catalyst_events; DROP TABLE filing_features;");
    const missingOptional = buildCohortComparison(db, { horizon: "63d", winnerThresholdPct: 50 });
    assert.equal(missingOptional.ok, true);
    assertStructuredWarnings(missingOptional);
    assert.ok(missingOptional.warnings.some((warning) => /catalyst_events/.test(warning.message)));
    assert.ok(missingOptional.metrics.find((metric) => metric.key === "ai_mentions").available === false);
  } finally {
    db.close();
    cleanupDatabase(databasePath);
  }

  withThresholdFixture([
    { maxGain63d: 1 },
    { maxGain63d: 0 },
    { maxGain63d: -1 },
    { maxGain63d: 2 }
  ], (thresholdDb) => {
    const smallWholePercent = buildCohortComparison(thresholdDb, {
      horizon: "63d",
      winnerThresholdPct: 50,
      minCohortSize: 1
    });
    assert.equal(smallWholePercent.summary.thresholdConvention, "whole_percent");
    assert.equal(smallWholePercent.summary.thresholdValue, 50);
    assert.equal(smallWholePercent.summary.winnerCount, 0);
    assertStructuredWarnings(smallWholePercent);
    assert.ok(smallWholePercent.warnings.some((warning) => warning.thresholdConventionConfidence === "low"));
  });

  withThresholdFixture([
    { maxGain63d: 25 },
    { maxGain63d: 50 },
    { maxGain63d: 100 }
  ], (thresholdDb) => {
    const threshold25 = buildCohortComparison(thresholdDb, { horizon: "63d", winnerThresholdPct: 25, minCohortSize: 1 });
    const threshold50 = buildCohortComparison(thresholdDb, { horizon: "63d", winnerThresholdPct: 50, minCohortSize: 1 });
    const threshold100 = buildCohortComparison(thresholdDb, { horizon: "63d", winnerThresholdPct: 100, minCohortSize: 1 });
    assert.equal(threshold25.summary.thresholdConvention, "whole_percent");
    assert.equal(threshold25.summary.thresholdValue, 25);
    assert.equal(threshold25.summary.winnerCount, 3);
    assert.equal(threshold50.summary.winnerCount, 2);
    assert.equal(threshold100.summary.winnerCount, 1);
    assertStructuredWarnings(threshold25);
    assertStructuredWarnings(threshold50);
    assertStructuredWarnings(threshold100);
  });

  withThresholdFixture([
    { maxGain63d: 0.10 },
    { maxGain63d: 0.25 },
    { maxGain63d: 0.50 },
    { maxGain63d: 1.00 }
  ], (thresholdDb) => {
    const fraction = buildCohortComparison(thresholdDb, {
      horizon: "63d",
      winnerThresholdPct: 50,
      minCohortSize: 1
    });
    assert.equal(fraction.summary.thresholdConvention, "fraction");
    assert.equal(fraction.summary.thresholdValue, 0.5);
    assert.equal(fraction.summary.winnerCount, 2);
    assert.equal(fraction.summary.loserCount, 2);
    assertStructuredWarnings(fraction);
  });

  withThresholdFixture([
    { maxGain63d: null },
    { maxGain63d: 0 },
    { maxGain63d: 1 }
  ], (thresholdDb) => {
    const ambiguous = buildCohortComparison(thresholdDb, {
      horizon: "63d",
      winnerThresholdPct: 50,
      minCohortSize: 1
    });
    assert.equal(ambiguous.summary.thresholdConvention, "whole_percent");
    assert.equal(ambiguous.summary.thresholdValue, 50);
    assert.equal(ambiguous.summary.thresholdConventionConfidence, "low");
    assertStructuredWarnings(ambiguous);
    assert.ok(ambiguous.warnings.some((warning) => (
      /threshold convention is ambiguous/.test(warning.message) &&
      warning.thresholdConventionConfidence === "low"
    )));
  });
}

module.exports = {
  run
};
