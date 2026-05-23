/**
 * This file classifies enriched stocks for longitudinal SQLite storage without changing the stricter dashboard gates.
 */

const {
  RESEARCH_MARKET_CAP_MIN,
  RESEARCH_MARKET_CAP_MAX,
  RESEARCH_VOLUME_SPIKE_MIN,
  RESEARCH_FIVE_DAY_GAIN_MIN_PCT,
  RESEARCH_RECENCY_GATE_CALENDAR_DAYS,
  RESEARCH_MIN_PRICE,
  RESEARCH_MIN_AVG_DOLLAR_VOLUME,
  RESEARCH_MIN_SUPPORTING_SIGNALS,
  RESEARCH_NEAR_MISS_VOLUME_SPIKE_MIN,
  RESEARCH_NEAR_MISS_FIVE_DAY_GAIN_MIN_PCT,
  RESEARCH_NEAR_MISS_RECENCY_MAX_DAYS,
  RESEARCH_DISTANCE_TO_52W_HIGH_MIN_PCT,
  RESEARCH_DISTANCE_TO_52W_HIGH_MAX_PCT,
  SECTOR_WHITELIST
} = require("./config");
const { roundTo } = require("./utils/math");

function getResearchPrice(stock) {
  return Number(stock?.latestClose || stock?.latestQuotePrice || stock?.price || 0);
}

function calculateAvgDollarVolume(stock) {
  const price = getResearchPrice(stock);
  const avgVolume = Number(stock?.avg30dVolume || stock?.avg_30d_volume || 0);
  return roundTo(price * avgVolume, 2);
}

function calculateDistanceTo52WeekHighPct(stock) {
  const high = Number(stock?.fiftyTwoWeekHigh || 0);
  const price = getResearchPrice(stock);
  if (!high || !price) {
    return null;
  }
  return roundTo(((high - price) / high) * 100, 2);
}

function buildRule(name, passed, measuredValue, threshold) {
  return {
    name,
    passed: Boolean(passed),
    measuredValue,
    threshold
  };
}

function splitRules(rules) {
  return {
    passedRules: rules.filter((rule) => rule.passed).map(({ name, measuredValue, threshold }) => ({
      name,
      measuredValue,
      threshold
    })),
    failedRules: rules.filter((rule) => !rule.passed).map(({ name, measuredValue, threshold }) => ({
      name,
      measuredValue,
      threshold
    }))
  };
}

function buildSupportingSignals(stock, values) {
  const signals = [
    buildRule(
      "volume_spike",
      Number(stock?.volumeSpike || 0) >= RESEARCH_VOLUME_SPIKE_MIN,
      stock?.volumeSpike ?? null,
      RESEARCH_VOLUME_SPIKE_MIN
    ),
    buildRule(
      "five_day_gain",
      Number(stock?.fiveDayReturnPct || 0) >= RESEARCH_FIVE_DAY_GAIN_MIN_PCT,
      stock?.fiveDayReturnPct ?? null,
      RESEARCH_FIVE_DAY_GAIN_MIN_PCT
    ),
    buildRule(
      "move_recency",
      Number(stock?.moveAgeCalendarDays ?? Number.MAX_SAFE_INTEGER) <= RESEARCH_RECENCY_GATE_CALENDAR_DAYS,
      stock?.moveAgeCalendarDays ?? null,
      RESEARCH_RECENCY_GATE_CALENDAR_DAYS
    ),
    buildRule(
      "market_cap",
      Number(stock?.marketCap || 0) >= RESEARCH_MARKET_CAP_MIN &&
        Number(stock?.marketCap || 0) <= RESEARCH_MARKET_CAP_MAX,
      stock?.marketCap ?? null,
      `${RESEARCH_MARKET_CAP_MIN}-${RESEARCH_MARKET_CAP_MAX}`
    ),
    buildRule(
      "sector_theme",
      SECTOR_WHITELIST.includes(stock?.normalizedSector),
      stock?.normalizedSector || null,
      SECTOR_WHITELIST.join(",")
    )
  ];

  if (values.distanceTo52WeekHighPct !== null) {
    signals.push(buildRule(
      "distance_to_52w_high",
      values.distanceTo52WeekHighPct >= RESEARCH_DISTANCE_TO_52W_HIGH_MIN_PCT &&
        values.distanceTo52WeekHighPct <= RESEARCH_DISTANCE_TO_52W_HIGH_MAX_PCT,
      values.distanceTo52WeekHighPct,
      `${RESEARCH_DISTANCE_TO_52W_HIGH_MIN_PCT}-${RESEARCH_DISTANCE_TO_52W_HIGH_MAX_PCT}`
    ));
  }

  const filingScore = Number(stock?.score?.subScores?.filingScore || stock?.secRelevantHitCount || 0);
  if (filingScore > 0) {
    signals.push(buildRule("sec_relevance", true, filingScore, ">0"));
  }

  const confidenceScore = Number(stock?.score?.subScores?.dataConfidenceScore || 0);
  if (confidenceScore > 0) {
    signals.push(buildRule("confidence", true, confidenceScore, ">0"));
  }

  return signals;
}

function evaluateResearchQualification(stock, options = {}) {
  const dashboardQualified = Boolean(options.dashboardQualified);
  const price = getResearchPrice(stock);
  const avg30dDollarVolume = calculateAvgDollarVolume(stock);
  const distanceTo52WeekHighPct = calculateDistanceTo52WeekHighPct(stock);
  const values = { price, avg30dDollarVolume, distanceTo52WeekHighPct };

  const floorRules = [
    buildRule(
      "sector_theme",
      SECTOR_WHITELIST.includes(stock?.normalizedSector),
      stock?.normalizedSector || null,
      SECTOR_WHITELIST.join(",")
    ),
    buildRule(
      "market_cap",
      Number(stock?.marketCap || 0) >= RESEARCH_MARKET_CAP_MIN &&
        Number(stock?.marketCap || 0) <= RESEARCH_MARKET_CAP_MAX,
      stock?.marketCap ?? null,
      `${RESEARCH_MARKET_CAP_MIN}-${RESEARCH_MARKET_CAP_MAX}`
    ),
    buildRule("price", price >= RESEARCH_MIN_PRICE, price, RESEARCH_MIN_PRICE),
    buildRule(
      "avg_30d_dollar_volume",
      avg30dDollarVolume >= RESEARCH_MIN_AVG_DOLLAR_VOLUME,
      avg30dDollarVolume,
      RESEARCH_MIN_AVG_DOLLAR_VOLUME
    )
  ];

  const movementRules = [
    buildRule(
      "volume_spike",
      Number(stock?.volumeSpike || 0) >= RESEARCH_VOLUME_SPIKE_MIN,
      stock?.volumeSpike ?? null,
      RESEARCH_VOLUME_SPIKE_MIN
    ),
    buildRule(
      "five_day_gain",
      Number(stock?.fiveDayReturnPct || 0) >= RESEARCH_FIVE_DAY_GAIN_MIN_PCT,
      stock?.fiveDayReturnPct ?? null,
      RESEARCH_FIVE_DAY_GAIN_MIN_PCT
    ),
    buildRule(
      "move_recency",
      Number(stock?.moveAgeCalendarDays ?? Number.MAX_SAFE_INTEGER) <= RESEARCH_RECENCY_GATE_CALENDAR_DAYS,
      stock?.moveAgeCalendarDays ?? null,
      RESEARCH_RECENCY_GATE_CALENDAR_DAYS
    )
  ];

  const supportingSignals = buildSupportingSignals(stock, values).filter((signal) => signal.passed);
  const supportingSignalCount = supportingSignals.length;
  const supportingSignalsRule = buildRule(
    "supporting_signals",
    supportingSignalCount >= RESEARCH_MIN_SUPPORTING_SIGNALS,
    supportingSignalCount,
    RESEARCH_MIN_SUPPORTING_SIGNALS
  );
  const rules = [...floorRules, ...movementRules, supportingSignalsRule];
  const { passedRules, failedRules } = splitRules(rules);

  const baseQualified = floorRules.every((rule) => rule.passed) &&
    movementRules.every((rule) => rule.passed) &&
    supportingSignalsRule.passed;

  const failedMovementRules = movementRules.filter((rule) => !rule.passed);
  const nearMissRule = failedMovementRules[0] || null;
  const nearMissEligible =
    floorRules.every((rule) => rule.passed) &&
    failedMovementRules.length === 1 &&
    movementRules.filter((rule) => rule.passed).length === movementRules.length - 1 &&
    supportingSignalsRule.passed &&
    (
      (nearMissRule.name === "volume_spike" &&
        Number(stock?.volumeSpike || 0) >= RESEARCH_NEAR_MISS_VOLUME_SPIKE_MIN) ||
      (nearMissRule.name === "five_day_gain" &&
        Number(stock?.fiveDayReturnPct || 0) >= RESEARCH_NEAR_MISS_FIVE_DAY_GAIN_MIN_PCT) ||
      (nearMissRule.name === "move_recency" &&
        Number(stock?.moveAgeCalendarDays ?? Number.MAX_SAFE_INTEGER) <= RESEARCH_NEAR_MISS_RECENCY_MAX_DAYS)
    );

  const tier = dashboardQualified
    ? "dashboard"
    : baseQualified
      ? "research"
      : nearMissEligible
        ? "near_miss"
        : "rejected";

  return {
    observationTier: tier,
    isDashboardQualified: tier === "dashboard",
    isResearchQualified: tier === "dashboard" || tier === "research",
    isNearMiss: tier === "near_miss",
    failedRules,
    passedRules,
    nearMissReason: tier === "near_miss" ? nearMissRule.name : null,
    researchSupportingSignalCount: supportingSignalCount,
    avg30dDollarVolume,
    distanceTo52WeekHighPct,
    supportingSignals: supportingSignals.map(({ name, measuredValue, threshold }) => ({
      name,
      measuredValue,
      threshold
    }))
  };
}

module.exports = {
  evaluateResearchQualification,
  calculateAvgDollarVolume,
  calculateDistanceTo52WeekHighPct
};
