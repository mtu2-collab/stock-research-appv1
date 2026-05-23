/**
 * Verifies Prompt 2B feature builders only calculate values available from existing scanner inputs.
 */

const assert = require("node:assert/strict");
const {
  buildDailyMarketFeatureRows,
  buildScoringSnapshotRow,
  buildForwardLabelPlaceholder,
  buildForwardLabelFromOutcome,
  buildSecDerivedCatalystEvents,
  percentChange
} = require("../src/researchFeatures");

function run() {
  assert.equal(percentChange(12, 10), 20);
  assert.equal(percentChange(12, 0), null);

  const history90d = Array.from({ length: 92 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
    const close = index === 70 ? 200 : 100 + index;
    return {
      date,
      open: close - 1,
      high: close + 2,
      low: close - 2,
      close,
      volume: 100_000 + index * 1_000
    };
  });
  const benchmarkRows = history90d.map((row, index) => ({
    ...row,
    open: 200 + index,
    high: 201 + index,
    low: 199 + index,
    close: 200 + index,
    volume: 1_000_000 + index
  }));
  const rows = buildDailyMarketFeatureRows({
    ticker: "TEST",
    marketCap: 900_000_000,
    floatShares: 45_000_000,
    sharesOutstanding: 90_000_000,
    fiftyTwoWeekHigh: 80,
    history90d
  }, {
    scanId: 7,
    stockObservationId: 11,
    observationDate: history90d[70].date,
    benchmarkHistories: {
      spy: benchmarkRows,
      qqq: benchmarkRows.map((row) => ({ ...row, close: row.close * 1.01 }))
    }
  });
  const latest = rows[0];
  assert.equal(rows.length, 1);
  assert.equal(latest.scan_id, 7);
  assert.equal(latest.stock_observation_id, 11);
  assert.equal(latest.ticker, "TEST");
  assert.equal(latest.date, history90d[70].date);
  assert.equal(latest.close, 200);
  assert.equal(latest.dollar_volume, 34_000_000);
  assert.equal(latest.return_5d, 21.21);
  assert.equal(latest.return_20d, 33.33);
  assert.equal(latest.return_60d, 81.82);
  assert.equal(latest.gap_pct, 17.75);
  assert.equal(latest.close_location_value, 0.5);
  assert.equal(latest.fade_from_high_pct, -0.99);
  assert.equal(latest.breakout_20d_flag, 1);
  assert.equal(latest.breakout_50d_flag, 1);
  assert.equal(latest.breakout_52w_flag, null);
  assert.equal(latest.atr_14_pct > 0, true);
  assert.equal(latest.realized_vol_20d > 0, true);
  assert.equal(latest.range_compression_ratio, 1);
  assert.equal(latest.volume_acceleration_5v20 > 1, true);
  assert.equal(latest.up_volume_ratio_20d > 0, true);
  assert.equal(latest.high_volume_days_20d, 20);
  assert.equal(latest.accumulation_days_20d > 0, true);
  assert.equal(latest.volume_vs_30d > 1, true);
  assert.equal(latest.rel_strength_vs_spy_20d > 0, true);
  assert.equal(latest.rel_strength_vs_qqq_20d > 0, true);
  assert.equal(Number.isInteger(latest.outperform_days_20d), true);
  assert.equal(latest.float_shares, 45_000_000);
  assert.equal(latest.volume_float_ratio > 0, true);
  assert.equal(latest.atr_percentile_252d, null);
  Object.values(latest).forEach((value) => {
    if (typeof value === "number") {
      assert.equal(Number.isFinite(value), true);
    }
  });

  const noFutureRows = buildDailyMarketFeatureRows({
    ticker: "FUTURE",
    history90d: [
      { date: "2026-05-01", open: 10, high: 11, low: 9, close: 10, volume: 1000 },
      { date: "2026-05-03", open: 50, high: 51, low: 49, close: 50, volume: 5000 }
    ]
  }, {
    observationDate: "2026-05-02"
  });
  assert.equal(noFutureRows.length, 1);
  assert.equal(noFutureRows[0].date, "2026-05-01");
  assert.equal(noFutureRows[0].close, 10);

  const missingBenchmarkRows = buildDailyMarketFeatureRows({
    ticker: "NOBENCH",
    history90d
  }, {
    observationDate: history90d[70].date
  });
  assert.equal(missingBenchmarkRows[0].rel_strength_vs_spy_20d, null);
  assert.equal(missingBenchmarkRows[0].outperform_days_20d, null);

  const scoring = buildScoringSnapshotRow({
    score: {
      compositeScore: 55,
      subScores: {
        volumeScore: 10,
        momentumScore: 12,
        freshnessScore: 13,
        filingScore: 4,
        dataConfidenceScore: 5
      }
    }
  }, {
    id: 11,
    scan_id: 7,
    ticker: "TEST",
    observation_date: "2026-05-12"
  }, {
    fiveDayGainMinPct: 15
  });
  assert.equal(scoring.total_score, 55);
  assert.equal(scoring.stock_observation_id, 11);
  assert.equal(scoring.price_strength_score, null);
  assert.equal(scoring.scoring_model_version, "v1_experimental_snapshot");
  assert.equal(scoring.fundamental_acceleration_score, 50);
  assert.equal(scoring.fundamental_acceleration_coverage_pct, 0);
  assert.equal(scoring.catalyst_quality_score, 35);
  assert.equal(scoring.dilution_risk_penalty, 0);
  assert.equal(scoring.composite_experimental_score >= 0 && scoring.composite_experimental_score <= 100, true);
  assert.equal(JSON.parse(scoring.missing_inputs_json).missing.dilution_risk_penalty.includes("atm_program_flag"), true);
  assert.equal(JSON.parse(scoring.score_components_json).scoringModelVersion, "v1_experimental_snapshot");
  assert.equal(JSON.parse(scoring.scoring_config_json).fiveDayGainMinPct, 15);

  const experimentalScoring = buildScoringSnapshotRow({
    ticker: "TEST",
    marketCap: 900_000_000,
    floatShares: 45_000_000,
    sharesOutstanding: 90_000_000,
    fiftyTwoWeekHigh: 80,
    history90d,
    score: {
      compositeScore: 55,
      subScores: {
        volumeScore: 10,
        momentumScore: 12,
        freshnessScore: 13,
        filingScore: 4,
        dataConfidenceScore: 5
      }
    }
  }, {
    id: 11,
    scan_id: 7,
    ticker: "TEST",
    observation_date: history90d[70].date
  }, {}, {
    benchmarkHistories: {
      spy: benchmarkRows,
      qqq: benchmarkRows
    }
  });
  [
    "price_strength_score",
    "accumulation_score",
    "relative_strength_score",
    "share_structure_score",
    "fundamental_acceleration_score",
    "catalyst_quality_score",
    "dilution_risk_penalty",
    "composite_experimental_score"
  ].forEach((field) => {
    assert.equal(experimentalScoring[field] >= 0 && experimentalScoring[field] <= 100, true, `${field} bounded`);
  });
  assert.equal(experimentalScoring.volatility_structure_score, null);
  assert.equal(experimentalScoring.volatility_score, experimentalScoring.volatility_structure_score);
  assert.equal(experimentalScoring.fundamental_score, experimentalScoring.fundamental_acceleration_score);
  assert.equal(experimentalScoring.catalyst_score, experimentalScoring.catalyst_quality_score);
  assert.equal(experimentalScoring.dilution_penalty, experimentalScoring.dilution_risk_penalty);
  assert.equal(experimentalScoring.price_strength_coverage_pct > 0, true);
  assert.equal(experimentalScoring.share_structure_coverage_pct < 100, true);
  assert.equal(experimentalScoring.composite_experimental_coverage_pct, experimentalScoring.overall_score_coverage_pct);
  assert.equal(experimentalScoring.overall_score_coverage_pct >= 0 && experimentalScoring.overall_score_coverage_pct <= 100, true);
  assert.equal(JSON.parse(experimentalScoring.score_inputs_json).return_20d_pct, 33.33);
  assert.equal(JSON.parse(experimentalScoring.missing_inputs_json).missing.share_structure_score.includes("short_interest_pct_float"), true);

  const prompt8Score = {
    compositeScore: 55,
    subScores: {
      volumeScore: 10,
      momentumScore: 12,
      freshnessScore: 13,
      filingScore: 4,
      dataConfidenceScore: 5
    }
  };
  const lowDilutionScoring = buildScoringSnapshotRow({
    ticker: "LOWDIL",
    marketCap: 900_000_000,
    floatShares: 45_000_000,
    sharesOutstanding: 90_000_000,
    fiftyTwoWeekHigh: 80,
    history90d,
    atm_program_flag: 0,
    offering_last_90d_flag: 0,
    recent_offering_flag: 0,
    shelf_registration_flag: 0,
    warrant_overhang_pct: 0,
    convertible_debt_amt: 0,
    cash_runway_quarters: 8,
    going_concern_flag: 0,
    financing_risk_score: 0,
    dilution_mentions: 0,
    share_count_growth_qoq: 0,
    share_count_growth_yoy: 0,
    score: prompt8Score
  }, {
    id: 12,
    scan_id: 7,
    ticker: "LOWDIL",
    observation_date: history90d[70].date
  }, {}, {
    benchmarkHistories: {
      spy: benchmarkRows,
      qqq: benchmarkRows
    }
  });

  const highDilutionScoring = buildScoringSnapshotRow({
    ticker: "HIGHDIL",
    marketCap: 900_000_000,
    floatShares: 45_000_000,
    sharesOutstanding: 90_000_000,
    fiftyTwoWeekHigh: 80,
    history90d,
    atm_program_flag: 1,
    offering_last_90d_flag: 1,
    recent_offering_flag: 1,
    shelf_registration_flag: 1,
    shelf_capacity_remaining: 80_000_000,
    offering_size: 60_000_000,
    warrant_shares: 25_000_000,
    warrant_overhang_pct: 30,
    convertible_debt_amt: 75_000_000,
    cash_runway_quarters: 1,
    going_concern_flag: 1,
    going_concern_mentions: 4,
    financing_risk_score: 90,
    dilution_mentions: 6,
    share_count_growth_qoq: 25,
    share_count_growth_yoy: 60,
    score: prompt8Score
  }, {
    id: 13,
    scan_id: 7,
    ticker: "HIGHDIL",
    observation_date: history90d[70].date
  }, {}, {
    benchmarkHistories: {
      spy: benchmarkRows,
      qqq: benchmarkRows
    }
  });

  assert.equal(highDilutionScoring.dilution_risk_penalty > lowDilutionScoring.dilution_risk_penalty, true);
  assert.equal(highDilutionScoring.composite_experimental_score < lowDilutionScoring.composite_experimental_score, true);
  assert.equal(highDilutionScoring.dilution_risk_coverage_pct, 100);

  const partialDilutionScoring = buildScoringSnapshotRow({
    ticker: "PARTDIL",
    marketCap: 900_000_000,
    floatShares: 45_000_000,
    sharesOutstanding: 90_000_000,
    fiftyTwoWeekHigh: 80,
    history90d,
    atm_program_flag: 1,
    cash_runway_quarters: 2,
    score: prompt8Score
  }, {
    id: 14,
    scan_id: 7,
    ticker: "PARTDIL",
    observation_date: history90d[70].date
  }, {}, {
    benchmarkHistories: {
      spy: benchmarkRows,
      qqq: benchmarkRows
    }
  });
  const partialMissingInputs = JSON.parse(partialDilutionScoring.missing_inputs_json).missing;
  assert.equal(partialDilutionScoring.dilution_risk_penalty > lowDilutionScoring.dilution_risk_penalty, true);
  assert.equal(partialDilutionScoring.dilution_risk_coverage_pct > 0, true);
  assert.equal(partialDilutionScoring.dilution_risk_coverage_pct < 100, true);
  assert.equal(partialMissingInputs.dilution_risk_penalty.includes("offering_size"), true);

  const placeholder = buildForwardLabelPlaceholder({
    id: 11,
    scan_id: 7,
    ticker: "TEST",
    observation_date: "2026-05-12"
  });
  assert.equal(placeholder.forward_return_5d, null);
  assert.equal(placeholder.stock_observation_id, 11);

  const mirrored = buildForwardLabelFromOutcome({
    observation_id: 11,
    ticker: "TEST",
    return_1w: 8,
    return_1m: 20,
    return_3m: 35,
    max_future_gain_pct: 42,
    max_drawdown_pct: -6,
    outcome_last_updated: "2026-05-16T12:00:00.000Z"
  }, {
    scan_id: 7,
    observation_date: "2026-05-12"
  });
  assert.equal(mirrored.forward_return_5d, 8);
  assert.equal(mirrored.forward_return_21d, 20);
  assert.equal(mirrored.forward_return_63d, 35);
  assert.equal(mirrored.max_gain_21d, 42);
  assert.equal(mirrored.max_drawdown_21d, -6);

  const catalystEvents = buildSecDerivedCatalystEvents({
    ticker: "TEST",
    secRelevantHitCount: 2,
    secMatchedTerms: ["artificial intelligence", "\"data center\"", "shelf"],
    secFilingSearchUrl: "https://www.sec.gov/search",
    secHits: [{
      _source: {
        file_date: "2026-05-10",
        text: "The company mentions artificial intelligence, data center demand, and shelf registration capacity."
      }
    }]
  }, {
    id: 11,
    scan_id: 7,
    observation_date: "2026-05-12"
  });
  assert.equal(catalystEvents.some((event) => event.event_type === "ai_infrastructure_mention"), true);
  assert.equal(catalystEvents.some((event) => event.event_type === "data_center_exposure"), true);
  assert.equal(catalystEvents.some((event) => event.event_type === "dilution_risk"), true);
  const aiEvent = catalystEvents.find((event) => event.event_type === "ai_infrastructure_mention");
  assert.equal(aiEvent.stock_observation_id, 11);
  assert.equal(aiEvent.scan_id, 7);
  assert.equal(aiEvent.source_type, "sec");
  assert.equal(aiEvent.source_url, "https://www.sec.gov/search");
  assert.equal(aiEvent.ai_infrastructure_flag, 1);
  assert.equal(aiEvent.named_customer_flag, undefined);
  assert.equal(aiEvent.contract_value, undefined);
  assert.equal(aiEvent.raw_json.inferred, true);
  assert.equal(aiEvent.event_date, "2026-05-10");

  const capacityExpansionEventTypes = [
    "capacity expansion",
    "new manufacturing facility"
  ].map((text) => buildSecDerivedCatalystEvents({
    ticker: "CAPX",
    secRelevantHitCount: 1,
    secMatchedTerms: [],
    secFilingSearchUrl: "https://www.sec.gov/search",
    secHits: [{
      _source: {
        file_date: "2026-05-11",
        text
      }
    }]
  }, {
    id: 12,
    scan_id: 8,
    observation_date: "2026-05-12"
  }).map((event) => event.event_type));
  assert.deepEqual(capacityExpansionEventTypes, [
    ["capacity_expansion"],
    ["capacity_expansion"]
  ]);

  [
    "available borrowing capacity",
    "our production process",
    "our facility lease"
  ].forEach((text) => {
    const genericEvents = buildSecDerivedCatalystEvents({
      ticker: "GENR",
      secRelevantHitCount: 1,
      secMatchedTerms: [],
      secFilingSearchUrl: "https://www.sec.gov/search",
      secHits: [{
        _source: {
          file_date: "2026-05-11",
          text
        }
      }]
    }, {
      id: 13,
      scan_id: 8,
      observation_date: "2026-05-12"
    });
    assert.equal(genericEvents.some((event) => event.event_type === "capacity_expansion"), false);
  });
}

module.exports = {
  run
};
