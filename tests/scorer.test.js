/**
 * This file verifies the most important ranking behavior in the app, making sure the hard gates and composite score react correctly to qualifying and disqualifying stock setups without depending on live market data.
 */

const assert = require("node:assert/strict");
const { scoreStock, rankStocks } = require("../src/scorer");
const { TOP_STOCK_COUNT, SECTOR_RELEVANCE_WEIGHT, FIVE_DAY_GAIN_MIN_PCT } = require("../src/config");

function buildQualifiedStock(overrides = {}) {
  return {
    ticker: "TEST",
    normalizedSector: "semiconductors",
    marketCap: 900_000_000,
    volumeSpike: 4.8,
    fiveDayReturnPct: 26,
    moveAgeCalendarDays: 8,
    upDaysLast5: 4,
    secRelevantHitCount: 2,
    hasRecentEightKOrTenQHit: true,
    alphaMatchedYahooMarketCap: true,
    alphaReturnedEarningsData: true,
    sectorConfirmedAcrossSources: true,
    fiftyTwoWeekHigh: 12,
    latestClose: 11.7,
    ...overrides
  };
}

function run() {
  const scored = scoreStock(buildQualifiedStock());

  assert.equal(scored.qualified, true);
  assert.ok(scored.compositeScore > 0);
  assert.equal(typeof scored.subScores.volumeScore, "number");
  assert.equal(scored.subScores.sectorRelevanceScore, SECTOR_RELEVANCE_WEIGHT);
  assert.equal(scored.near52WeekHigh, true);

  const outOfSectorScore = scoreStock(buildQualifiedStock({ normalizedSector: null }));
  assert.equal(outOfSectorScore.qualified, true);
  assert.equal(outOfSectorScore.subScores.sectorRelevanceScore, 0);
  assert.equal(scored.compositeScore - outOfSectorScore.compositeScore, SECTOR_RELEVANCE_WEIGHT);
 
  const staleScore = scoreStock(buildQualifiedStock({ moveAgeCalendarDays: 29 }));
  assert.equal(staleScore.qualified, false);
  assert.ok(staleScore.failedReasons.includes("move_started_too_long_ago"));

  const thresholdScore = scoreStock(buildQualifiedStock({ fiveDayReturnPct: FIVE_DAY_GAIN_MIN_PCT }));
  assert.equal(thresholdScore.qualified, true);

  const belowThresholdScore = scoreStock(buildQualifiedStock({ fiveDayReturnPct: FIVE_DAY_GAIN_MIN_PCT - 0.01 }));
  assert.equal(belowThresholdScore.qualified, false);
  assert.ok(belowThresholdScore.failedReasons.includes("five_day_gain_below_threshold"));

  const ranked = rankStocks([
    buildQualifiedStock({ ticker: "AAA", volumeSpike: 3.2 }),
    buildQualifiedStock({ ticker: "BBB", volumeSpike: 6.1 }),
    buildQualifiedStock({ ticker: "CCC", volumeSpike: 4.2 })
  ]);

  assert.equal(ranked[0].ticker, "BBB");
  assert.equal(ranked.length, 3);

  const crossSectorRanked = rankStocks([
    buildQualifiedStock({ ticker: "TARGET", volumeSpike: 3.1, fiveDayReturnPct: 16 }),
    buildQualifiedStock({
      ticker: "ADJACENT",
      normalizedSector: null,
      volumeSpike: 9.5,
      fiveDayReturnPct: 45,
      moveAgeCalendarDays: 1,
      upDaysLast5: 5
    })
  ]);
  assert.equal(crossSectorRanked.length, 2);
  assert.equal(crossSectorRanked[0].ticker, "ADJACENT");

  const broaderRanked = rankStocks(
    Array.from({ length: TOP_STOCK_COUNT + 3 }, (_, index) =>
      buildQualifiedStock({
        ticker: `T${String(index).padStart(2, "0")}`,
        volumeSpike: 3.1 + index / 10
      })
    )
  );
  assert.equal(TOP_STOCK_COUNT, 15);
  assert.equal(broaderRanked.length, 15);
}

module.exports = {
  run
};
