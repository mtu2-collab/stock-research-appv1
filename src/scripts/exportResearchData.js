/**
 * Exports the local SQLite research tables to CSV for spreadsheet analysis without changing the dashboard flow.
 */

const fs = require("fs/promises");
const path = require("path");
const { ROOT_DIR } = require("../config");
const { connectDatabase } = require("../db");
const { logError, logInfo } = require("../logger");

const EXPORTS_DIR = path.join(ROOT_DIR, "exports");
const TABLES = ["scans", "stock_observations", "future_outcomes", "scan_rejections"];

function csvEscape(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function rowsToCsv(rows) {
  if (!rows.length) {
    return "";
  }
  const columns = Object.keys(rows[0]);
  return [
    columns.map(csvEscape).join(","),
    ...rows.map((row) => columns.map((column) => csvEscape(row[column])).join(","))
  ].join("\n");
}

async function exportResearchData({ outputDir = EXPORTS_DIR, databasePath } = {}) {
  await fs.mkdir(outputDir, { recursive: true });
  const db = connectDatabase(databasePath);
  const written = [];

  try {
    for (const table of TABLES) {
      const rows = db.prepare(`SELECT * FROM ${table}`).all();
      const outputPath = path.join(outputDir, `${table}.csv`);
      await fs.writeFile(outputPath, `${rowsToCsv(rows)}\n`, "utf8");
      written.push({ table, rows: rows.length, outputPath });
    }
  } finally {
    db.close();
  }

  await logInfo("Research CSV export complete.", { written });
  return written;
}

if (require.main === module) {
  exportResearchData()
    .then((written) => {
      console.log(JSON.stringify({ exported: written }, null, 2));
    })
    .catch(async (error) => {
      await logError("Research CSV export failed.", error);
      process.exit(1);
    });
}

module.exports = {
  EXPORTS_DIR,
  TABLES,
  csvEscape,
  rowsToCsv,
  exportResearchData
};
