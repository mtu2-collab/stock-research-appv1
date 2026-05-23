/**
 * This file checks the small research utility scripts without touching live market data.
 */

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { connectDatabase, insertScan } = require("../src/db");
const { exportResearchData } = require("../src/scripts/exportResearchData");
const { formatSummary } = require("../src/scripts/inspectResearchDb");

function createTempPath(name) {
  const tempDir = path.join(__dirname, ".tmp", `${name}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(tempDir, { recursive: true });
  return tempDir;
}

async function run() {
  const tempDir = createTempPath("scripts");
  const databasePath = path.join(tempDir, "research.sqlite");
  const exportDir = path.join(tempDir, "exports");
  const db = connectDatabase(databasePath);

  try {
    insertScan(db, {
      timestamp: "2026-05-12T12:00:00.000Z",
      trigger_source: "test",
      scan_version: "v1-longitudinal-baseline",
      scan_settings: { fiveDayGainMinPct: 15 },
      qualified_survivor_count: 0,
      dashboard_shown_count: 0
    });
  } finally {
    db.close();
  }

  const written = await exportResearchData({ outputDir: exportDir, databasePath });
  assert.equal(written.length, 4);
  assert.ok(fs.existsSync(path.join(exportDir, "scans.csv")));
  assert.ok(fs.readFileSync(path.join(exportDir, "scans.csv"), "utf8").includes("trigger_source"));

  const summaryText = formatSummary({
    totals: { scans: 1, observations: 0, completedOutcomes: 0, rejections: 0 },
    latestScan: {
      timestamp: "2026-05-12T12:00:00.000Z",
      qualified_survivor_count: 0,
      dashboard_shown_count: 0
    },
    repeatedTickers: [],
    rejectionsByGate: []
  });
  assert.ok(summaryText.includes("Total scans: 1"));

  fs.rmSync(tempDir, { recursive: true, force: true });
}

module.exports = {
  run
};
