/**
 * This file verifies the pure Latest dashboard controls so card sorting/filtering can stay client-side without surprising the scan or persistence pipeline.
 */

const assert = require("node:assert/strict");
const {
  applyLatestControls
} = require("../public/js/latestControls");

function buildStock(overrides = {}) {
  return {
    ticker: "AAA",
    companyName: "Alpha Components",
    normalizedSector: "semiconductors",
    sourceSector: "Technology",
    marketCap: 500_000_000,
    latestClose: 12,
    volumeSpike: 4,
    fiveDayReturnPct: 20,
    moveAgeCalendarDays: 3,
    fiftyTwoWeekHigh: 15,
    score: {
      compositeScore: 72,
      subScores: {
        volumeScore: 18,
        sectorRelevanceScore: 20,
        momentumScore: 16,
        freshnessScore: 12,
        filingScore: 4,
        dataConfidenceScore: 2
      }
    },
    ...overrides
  };
}

function run() {
  const stocks = [
    buildStock({ ticker: "LOW", score: { compositeScore: 50, subScores: {} } }),
    buildStock({ ticker: "MID", score: { compositeScore: 75, subScores: {} } }),
    buildStock({ ticker: "HIGH", score: { compositeScore: 90, subScores: {} } })
  ];

  assert.deepEqual(
    applyLatestControls(stocks, { sort: { field: "totalScore", direction: "asc" } }).map((stock) => stock.ticker),
    ["LOW", "MID", "HIGH"]
  );
  assert.deepEqual(
    applyLatestControls(stocks, { sort: { field: "totalScore", direction: "desc" } }).map((stock) => stock.ticker),
    ["HIGH", "MID", "LOW"]
  );

  const categoryFiltered = applyLatestControls([
    buildStock({ ticker: "COOL", normalizedSector: "cooling systems" }),
    buildStock({ ticker: "SEMI", normalizedSector: "semiconductors" })
  ], {
    filters: [{ field: "category", operator: "contains", mode: "exclude", value: "cooling" }]
  });
  assert.deepEqual(categoryFiltered.map((stock) => stock.ticker), ["SEMI"]);

  assert.deepEqual(
    applyLatestControls(stocks, {
      filters: [{ field: "totalScore", operator: "gt", mode: "include", value: "70" }]
    }).map((stock) => stock.ticker),
    ["MID", "HIGH"]
  );

  assert.deepEqual(
    applyLatestControls([
      buildStock({ ticker: "QUIET", volumeSpike: 3.2 }),
      buildStock({ ticker: "LOUD", volumeSpike: 4.1 })
    ], {
      filters: [{ field: "volumeSpike", operator: "lt", mode: "exclude", value: "3.8" }]
    }).map((stock) => stock.ticker),
    ["LOUD"]
  );

  assert.deepEqual(
    applyLatestControls(stocks, {
      filters: [{ field: "totalScore", operator: "between", mode: "include", value: "50", value2: "75" }]
    }).map((stock) => stock.ticker),
    ["LOW", "MID"]
  );

  assert.deepEqual(
    applyLatestControls([
      buildStock({ ticker: "HAS", latestClose: 10 }),
      buildStock({ ticker: "MISSING", latestClose: null }),
      buildStock({ ticker: "HIGHER", latestClose: 20 })
    ], {
      sort: { field: "price", direction: "desc" }
    }).map((stock) => stock.ticker),
    ["HIGHER", "HAS", "MISSING"]
  );
}

module.exports = {
  run
};
