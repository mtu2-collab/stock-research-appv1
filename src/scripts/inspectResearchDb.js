/**
 * Prints a compact health summary of the local longitudinal research database.
 */

const { connectDatabase, getResearchDbSummary } = require("../db");
const { logError } = require("../logger");

function formatSummary(summary) {
  const lines = [
    "Research DB Summary",
    "===================",
    `Total scans: ${summary.totals.scans}`,
    `Total observations: ${summary.totals.observations}`,
    `Completed outcomes: ${summary.totals.completedOutcomes}`,
    `Total rejections: ${summary.totals.rejections}`,
    `Latest scan: ${summary.latestScan ? `${summary.latestScan.timestamp} (${summary.latestScan.qualified_survivor_count || 0} survivors, ${summary.latestScan.dashboard_shown_count || 0} shown)` : "none"}`,
    "",
    "Top repeated tickers:",
    ...(
      summary.repeatedTickers.length
        ? summary.repeatedTickers.map((row) => `- ${row.ticker}: ${row.appearances}`)
        : ["- none"]
    ),
    "",
    "Rejections by gate:",
    ...(
      summary.rejectionsByGate.length
        ? summary.rejectionsByGate.map((row) => `- ${row.failed_gate_name}: ${row.count}`)
        : ["- none"]
    )
  ];

  const warnings = [];
  if (summary.totals.scans > 0 && summary.totals.observations === 0) {
    warnings.push("Scans exist but no observations are stored.");
  }
  if (summary.totals.observations > 0 && summary.totals.completedOutcomes === 0) {
    warnings.push("Observations exist but no completed outcomes are stored yet.");
  }

  lines.push("", "Health warnings:");
  lines.push(...(warnings.length ? warnings.map((warning) => `- ${warning}`) : ["- none"]));

  return lines.join("\n");
}

function inspectResearchDb() {
  const db = connectDatabase();
  try {
    return getResearchDbSummary(db);
  } finally {
    db.close();
  }
}

if (require.main === module) {
  try {
    console.log(formatSummary(inspectResearchDb()));
  } catch (error) {
    logError("Research DB inspection failed.", error).finally(() => process.exit(1));
  }
}

module.exports = {
  formatSummary,
  inspectResearchDb
};
