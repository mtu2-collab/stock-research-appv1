/**
 * This file verifies the broader SQLite research tiers without depending on live scans or source APIs.
 */

const assert = require("node:assert/strict");
const {
  RESEARCH_MIN_AVG_DOLLAR_VOLUME,
  RESEARCH_MIN_SUPPORTING_SIGNALS
} = require("../src/config");
const { evaluateResearchQualification } = require("../src/researchQualification");

function buildResearchStock(overrides = {}) {
  return {
    ticker: "TEST",
    normalizedSector: "semiconductors",
    marketCap: 900_000_000,
    latestClose: 8,
    latestQuotePrice: 8,
    avg30dVolume: 500_000,
    volumeSpike: 2.4,
    fiveDayReturnPct: 12,
    moveAgeCalendarDays: 18,
    fiftyTwoWeekHigh: 10,
    ...overrides
  };
}

function run() {
  const dashboard = evaluateResearchQualification(buildResearchStock(), { dashboardQualified: true });
  assert.equal(dashboard.observationTier, "dashboard");
  assert.equal(dashboard.isDashboardQualified, true);
  assert.equal(dashboard.isResearchQualified, true);
  assert.equal(dashboard.isNearMiss, false);

  const research = evaluateResearchQualification(buildResearchStock());
  assert.equal(research.observationTier, "research");
  assert.equal(research.avg30dDollarVolume, 4_000_000);
  assert.ok(research.researchSupportingSignalCount >= RESEARCH_MIN_SUPPORTING_SIGNALS);
  assert.ok(research.passedRules.some((rule) => rule.name === "avg_30d_dollar_volume"));

  const volumeNearMiss = evaluateResearchQualification(buildResearchStock({ volumeSpike: 1.7 }));
  assert.equal(volumeNearMiss.observationTier, "near_miss");
  assert.equal(volumeNearMiss.nearMissReason, "volume_spike");
  assert.equal(volumeNearMiss.failedRules.length, 1);

  const multiFail = evaluateResearchQualification(buildResearchStock({
    volumeSpike: 1.7,
    fiveDayReturnPct: 8.5
  }));
  assert.equal(multiFail.observationTier, "rejected");

  const illiquid = evaluateResearchQualification(buildResearchStock({
    latestClose: 2,
    latestQuotePrice: 2,
    avg30dVolume: Math.floor(RESEARCH_MIN_AVG_DOLLAR_VOLUME / 2) - 1
  }));
  assert.equal(illiquid.observationTier, "rejected");
  assert.ok(illiquid.failedRules.some((rule) => rule.name === "avg_30d_dollar_volume"));

  const outOfTheme = evaluateResearchQualification(buildResearchStock({ normalizedSector: null }));
  assert.equal(outOfTheme.observationTier, "rejected");
  assert.ok(outOfTheme.failedRules.some((rule) => rule.name === "sector_theme"));

  const tooCheap = evaluateResearchQualification(buildResearchStock({ latestClose: 1.5, latestQuotePrice: 1.5 }));
  assert.equal(tooCheap.observationTier, "rejected");
  assert.ok(tooCheap.failedRules.some((rule) => rule.name === "price"));
}

module.exports = {
  run
};
