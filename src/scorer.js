/**
 * This file contains the pure stock-ranking logic: every hard gate, sub-score, and ranking decision lives here so the financial heuristics remain testable and free of fetch, cache, or logging side effects.
 */

const {
  MARKET_CAP_MIN,
  MARKET_CAP_MAX,
  VOLUME_SPIKE_MIN,
  VOLUME_SPIKE_BONUS,
  FIVE_DAY_GAIN_MIN_PCT,
  RECENCY_GATE_CALENDAR_DAYS,
  EXHAUSTION_WARNING_DISTANCE_TO_52W_HIGH_PCT,
  TOP_STOCK_COUNT,
  SCORE_WEIGHTS,
  SECTOR_WHITELIST
} = require("./config");
const { clamp, roundTo } = require("./utils/math");

function evaluateHardGates(stockData) {
  const failedReasons = [];

  if (stockData.marketCap < MARKET_CAP_MIN || stockData.marketCap > MARKET_CAP_MAX) {
    failedReasons.push("market_cap_out_of_range");
  }

  if (stockData.volumeSpike < VOLUME_SPIKE_MIN) {
    failedReasons.push("volume_spike_below_threshold");
  }

  if (stockData.fiveDayReturnPct < FIVE_DAY_GAIN_MIN_PCT) {
    failedReasons.push("five_day_gain_below_threshold");
  }

  if (stockData.moveAgeCalendarDays > RECENCY_GATE_CALENDAR_DAYS) {
    failedReasons.push("move_started_too_long_ago");
  }

  return {
    passed: failedReasons.length === 0,
    failedReasons
  };
}

function scoreStock(stockData) {
  const gates = evaluateHardGates(stockData);

  if (!gates.passed) {
    return {
      qualified: false,
      failedReasons: gates.failedReasons,
      compositeScore: 0,
      subScores: {
        volumeScore: 0,
        sectorRelevanceScore: 0,
        momentumScore: 0,
        freshnessScore: 0,
        filingScore: 0,
        dataConfidenceScore: 0
      }
    };
  }

  // Large volume spikes often signal that institutions and channel partners are paying attention before coverage catches up.
  const volumeScore =
    clamp(
      ((stockData.volumeSpike - VOLUME_SPIKE_MIN) / (VOLUME_SPIKE_BONUS - VOLUME_SPIKE_MIN)) *
        SCORE_WEIGHTS.volumePrimaryMax,
      0,
      SCORE_WEIGHTS.volumePrimaryMax
    ) +
    clamp(
      ((stockData.volumeSpike - VOLUME_SPIKE_BONUS) / VOLUME_SPIKE_BONUS) * SCORE_WEIGHTS.volumeBonusMax,
      0,
      SCORE_WEIGHTS.volumeBonusMax
    );

  // Sector relevance is now a ranking preference, not an elimination rule, so exceptional adjacent-sector movers can surface.
  const sectorRelevanceScore = SECTOR_WHITELIST.includes(stockData.normalizedSector)
    ? SCORE_WEIGHTS.sectorRelevanceMax
    : 0;

  // Strong 5-day price expansion highlights names where the market may be repricing a new demand narrative.
  const momentumBaseScore = clamp(
    ((stockData.fiveDayReturnPct - FIVE_DAY_GAIN_MIN_PCT) / FIVE_DAY_GAIN_MIN_PCT) *
      SCORE_WEIGHTS.momentumPrimaryMax,
    0,
    SCORE_WEIGHTS.momentumPrimaryMax
  );

  // Multiple positive days reduce the odds that the move was a one-candle rumor spike.
  const momentumConsistencyScore = clamp(
    stockData.upDaysLast5 * (SCORE_WEIGHTS.momentumConsistencyMax / 5),
    0,
    SCORE_WEIGHTS.momentumConsistencyMax
  );

  const momentumScore = momentumBaseScore + momentumConsistencyScore;

  // Fresher moves get rewarded because the strategy aims to catch the move early instead of chasing mature breakouts.
  const freshnessScore = clamp(
    ((RECENCY_GATE_CALENDAR_DAYS - stockData.moveAgeCalendarDays) / RECENCY_GATE_CALENDAR_DAYS) *
      SCORE_WEIGHTS.freshnessMax,
    0,
    SCORE_WEIGHTS.freshnessMax
  );

  // Filings mentioning AI, data centers, semiconductors, or supply-chain language are a direct clue that the demand thesis is company-specific.
  const filingScore =
    Math.min(stockData.secRelevantHitCount * SCORE_WEIGHTS.filingMatchPerHit, SCORE_WEIGHTS.filingMatchCap) +
    (stockData.hasRecentEightKOrTenQHit ? SCORE_WEIGHTS.filingRecentBonus : 0);

  // Cross-source agreement lowers the chance that a bad scrape or stale quote fools the ranking.
  const dataConfidenceScore =
    (stockData.alphaMatchedYahooMarketCap ? SCORE_WEIGHTS.confidenceAlphaMarketCap : 0) +
    (stockData.alphaReturnedEarningsData ? SCORE_WEIGHTS.confidenceAlphaEarnings : 0) +
    (stockData.sectorConfirmedAcrossSources ? SCORE_WEIGHTS.confidenceSectorAgreement : 0);

  const compositeScore = roundTo(
    volumeScore + sectorRelevanceScore + momentumScore + freshnessScore + filingScore + dataConfidenceScore,
    2
  );

  const near52WeekHigh =
    stockData.fiftyTwoWeekHigh > 0 &&
    (stockData.fiftyTwoWeekHigh - stockData.latestClose) / stockData.fiftyTwoWeekHigh <=
      EXHAUSTION_WARNING_DISTANCE_TO_52W_HIGH_PCT;

  return {
    qualified: true,
    compositeScore,
    near52WeekHigh,
    subScores: {
      volumeScore: roundTo(volumeScore, 2),
      sectorRelevanceScore: roundTo(sectorRelevanceScore, 2),
      momentumScore: roundTo(momentumScore, 2),
      freshnessScore: roundTo(freshnessScore, 2),
      filingScore: roundTo(filingScore, 2),
      dataConfidenceScore: roundTo(dataConfidenceScore, 2)
    }
  };
}

function rankStocks(stockArray) {
  return stockArray
    .map((stock) => {
      const score = scoreStock(stock);
      return {
        ...stock,
        score
      };
    })
    .filter((stock) => stock.score.qualified)
    .sort((left, right) => right.score.compositeScore - left.score.compositeScore)
    .slice(0, TOP_STOCK_COUNT)
    .map((stock, index) => ({
      ...stock,
      rank: index + 1
    }));
}

module.exports = {
  evaluateHardGates,
  scoreStock,
  rankStocks
};
