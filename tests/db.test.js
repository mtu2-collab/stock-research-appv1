/**
 * This file verifies the SQLite research store can initialize, index, and persist scan observations without
 * depending on the live scanner or market-data services.
 */

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const {
  connectDatabase,
  runAdditiveMigrations,
  insertScan,
  insertStockObservations,
  insertScanRejections,
  insertCatalystEvents,
  insertFilingFeatures,
  upsertPriceHistorySnapshots,
  insertDailyMarketFeatures,
  insertScoringSnapshots,
  upsertForwardLabels,
  listObservationRowsForScan,
  listCatalystEvents,
  listResearchScans,
  listResearchObservations,
  getResearchTickerDetail,
  getDebugDbStats,
  getScanById,
  findConsecutiveDuplicateProductionScan,
  getObservationsNeedingOutcomeUpdate,
  upsertFutureOutcome,
  deleteScanCascade
} = require("../src/db");

function createTempDatabasePath() {
  const tempDir = path.join(__dirname, ".tmp");
  fs.mkdirSync(tempDir, { recursive: true });
  return path.join(tempDir, `research-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
}

function run() {
  const databasePath = createTempDatabasePath();
  const db = connectDatabase(databasePath);

  try {
    assert.equal(db.pragma("journal_mode", { simple: true }), "wal");

    const tables = db.prepare(`
      SELECT name
      FROM sqlite_master
      WHERE type = 'table'
      ORDER BY name
    `).all().map((row) => row.name);
    assert.ok(tables.includes("scans"));
    assert.ok(tables.includes("stock_observations"));
    assert.ok(tables.includes("future_outcomes"));
    assert.ok(tables.includes("scan_rejections"));
    [
      "stocks",
      "daily_market_features",
      "share_structure_features",
      "fundamental_features",
      "catalyst_events",
      "filing_features",
      "forward_labels",
      "scoring_snapshots",
      "price_history_snapshots",
      "evidence_items",
      "catalyst_tags"
    ].forEach((tableName) => assert.ok(tables.includes(tableName), `${tableName} table exists`));

    const indexes = db.prepare(`
      SELECT name
      FROM sqlite_master
      WHERE type = 'index'
    `).all().map((row) => row.name);
    assert.ok(indexes.includes("idx_stock_observations_ticker"));
    assert.ok(indexes.includes("idx_stock_observations_observation_datetime"));
    assert.ok(indexes.includes("idx_stock_observations_scan_id"));
    assert.ok(indexes.includes("idx_stock_observations_total_score"));
    assert.ok(indexes.includes("idx_stocks_ticker"));
    assert.ok(indexes.includes("idx_stocks_last_seen_at"));
    assert.ok(indexes.includes("idx_future_outcomes_observation_id"));
    assert.ok(indexes.includes("idx_future_outcomes_ticker"));
    assert.ok(indexes.includes("idx_daily_market_features_ticker_date"));
    assert.ok(indexes.includes("idx_price_history_snapshots_ticker_date"));
    assert.ok(indexes.includes("idx_price_history_snapshots_scan_id"));
    assert.ok(indexes.includes("idx_price_history_snapshots_observation_id"));
    assert.ok(indexes.includes("idx_scans_research_fingerprint"));
    assert.ok(indexes.includes("idx_scoring_snapshots_ticker_date"));
    assert.ok(indexes.includes("idx_scoring_snapshots_observation_model_unique"));
    assert.ok(indexes.includes("idx_forward_labels_ticker_observation_date"));
    assert.ok(indexes.includes("idx_evidence_items_ticker_evidence_date"));
    assert.ok(indexes.includes("idx_filing_features_observation"));
    assert.ok(indexes.includes("idx_filing_features_status"));

    const observationColumns = db.pragma("table_info(stock_observations)").map((column) => column.name);
    assert.ok(observationColumns.includes("observation_tier"));
    assert.ok(observationColumns.includes("failed_rules_json"));
    assert.ok(observationColumns.includes("avg_30d_dollar_volume"));
    const forwardLabelColumns = db.pragma("table_info(forward_labels)").map((column) => column.name);
    assert.ok(forwardLabelColumns.includes("outcome_status"));
    const scoringSnapshotColumns = db.pragma("table_info(scoring_snapshots)").map((column) => column.name);
    [
      "price_strength_score",
      "accumulation_score",
      "volatility_structure_score",
      "relative_strength_score",
      "share_structure_score",
      "fundamental_acceleration_score",
      "catalyst_quality_score",
      "dilution_risk_penalty",
      "composite_experimental_score",
      "price_strength_coverage_pct",
      "accumulation_coverage_pct",
      "volatility_structure_coverage_pct",
      "relative_strength_coverage_pct",
      "share_structure_coverage_pct",
      "fundamental_acceleration_coverage_pct",
      "catalyst_quality_coverage_pct",
      "dilution_risk_coverage_pct",
      "composite_experimental_coverage_pct",
      "overall_score_coverage_pct",
      "score_inputs_json",
      "score_components_json",
      "missing_inputs_json"
    ].forEach((column) => assert.ok(scoringSnapshotColumns.includes(column), `${column} scoring snapshot column exists`));
    const scanColumns = db.pragma("table_info(scans)").map((column) => column.name);
    assert.ok(scanColumns.includes("scan_type"));
    assert.ok(scanColumns.includes("result_hash"));
    assert.ok(scanColumns.includes("research_fingerprint"));
    const catalystColumns = db.pragma("table_info(catalyst_events)").map((column) => column.name);
    assert.ok(catalystColumns.includes("stock_observation_id"));
    assert.ok(catalystColumns.includes("source"));
    assert.ok(catalystColumns.includes("source_url"));
    assert.ok(catalystColumns.includes("raw_json"));
    const filingColumns = db.pragma("table_info(filing_features)").map((column) => column.name);
    [
      "filing_feature_id",
      "filing_id",
      "stock_observation_id",
      "scan_id",
      "stock_id",
      "ticker",
      "filing_date",
      "filing_type",
      "accession_number",
      "filing_url",
      "ai_mentions",
      "data_center_mentions",
      "backlog_mentions",
      "customer_mentions",
      "demand_acceleration_mentions",
      "supply_constraint_mentions",
      "capacity_expansion_mentions",
      "dilution_mentions",
      "going_concern_mentions",
      "financing_risk_score",
      "optimism_score",
      "caution_score",
      "management_confidence_score",
      "new_risk_factor_flag",
      "ai_revenue_language_flag",
      "named_customer_language_flag",
      "backlog_growth_language_flag",
      "matched_keywords_json",
      "matched_excerpt",
      "raw_json",
      "extraction_status",
      "created_at"
    ].forEach((column) => assert.ok(filingColumns.includes(column), `${column} filing column exists`));
    assert.equal(db.pragma("table_info(filing_features)").find((column) => column.name === "filing_feature_id").pk, 1);

    const scanId = insertScan(db, {
      timestamp: "2026-05-12T12:00:00.000Z",
      trigger_source: "manual",
      scan_version: "v1-longitudinal-baseline",
      scan_type: "production",
      result_hash: "hash-a",
      research_fingerprint: "fingerprint-a",
      scan_settings: { fiveDayGainMinPct: 15 },
      market_regime_placeholder: null,
      qualified_survivor_count: 14,
      dashboard_shown_count: 14,
      total_universe_count: 100,
      after_market_cap_count: 50,
      after_momentum_count: 20,
      after_volume_count: 14,
      after_recency_count: 14,
      config_snapshot: { fiveDayGainMinPct: 15 },
      filter_counts: { qualified: 14, dashboardShown: 14 },
      source_status: { yahoo: "ok" },
      degraded_sources: [],
      error_summary: [],
      raw_snapshot_paths: { yahoo: ["cache/raw/yahoo/test.json"] }
    });

    const written = insertStockObservations(db, [
      {
        scan_id: scanId,
        ticker: "TEST",
        company_name: "Test Semiconductor",
        sector: "semiconductors",
        industry: "Semiconductors",
        matched_sector_category: "semiconductors",
        sector_match_type: "weighted_preferred",
        market_cap: 900_000_000,
        price: 10,
        latest_volume: 1_000_000,
        avg_30d_volume: 250_000,
        volume_spike: 4,
        five_day_gain_pct: 18,
        move_start_date: "2026-05-07T00:00:00.000Z",
        move_age_calendar_days: 5,
        recency_days: 5,
        total_score: 42,
        volume_score: 10,
        sector_relevance_score: 20,
        momentum_score: 11,
        freshness_score: 12,
        sec_relevance_score: 4,
        confidence_score: 5,
        score_breakdown_json: JSON.stringify({ volumeScore: 10 }),
        distance_to_52w_high_pct: 3.5,
        source_universe: "finviz",
        screener_profile: "top-gainers,unusual-volume",
        rank_in_scan: 13,
        displayed_on_dashboard: 0,
        source_confidence_json: JSON.stringify({ sectorConfirmedAcrossSources: true }),
        degraded_source_notes: null,
        yahoo_snapshot_path: "cache/raw/yahoo/test.json",
        finviz_snapshot_path: null,
        alpha_vantage_snapshot_path: null,
        sec_snapshot_path: "cache/raw/sec/test.json",
        observation_tier: "research",
        is_dashboard_qualified: 0,
        is_research_qualified: 1,
        is_near_miss: 0,
        failed_rules_json: JSON.stringify([{ name: "volume_spike" }]),
        passed_rules_json: JSON.stringify([{ name: "sector_theme" }]),
        near_miss_reason: null,
        research_supporting_signal_count: 5,
        avg_30d_dollar_volume: 2_500_000,
        observation_date: "2026-05-12",
        observation_datetime: "2026-05-12T12:00:00.000Z",
        timestamp: "2026-05-12T12:00:00.000Z"
      }
    ]);

    assert.equal(written, 1);

    const observation = db.prepare("SELECT * FROM stock_observations WHERE ticker = 'TEST'").get();
    const scan = db.prepare("SELECT * FROM scans WHERE id = ?").get(scanId);
    assert.equal(scan.qualified_survivor_count, 14);
    assert.equal(scan.scan_type, "production");
    assert.equal(scan.result_hash, "hash-a");
    db.prepare("UPDATE scans SET scan_type = NULL, result_hash = NULL WHERE id = ?").run(scanId);
    const legacyProductionScan = db.prepare("SELECT * FROM scans WHERE id = ?").get(scanId);
    assert.equal(legacyProductionScan.scan_type, null);
    assert.equal(scan.dashboard_shown_count, 14);
    assert.equal(scan.total_universe_count, 100);
    assert.equal(observation.scan_id, scanId);
    assert.equal(observation.industry, "Semiconductors");
    assert.equal(observation.latest_volume, 1_000_000);
    assert.equal(observation.observation_date, "2026-05-12");
    assert.equal(observation.volume_score, 10);
    assert.equal(observation.sector_relevance_score, 20);
    assert.equal(observation.momentum_score, 11);
    assert.equal(observation.freshness_score, 12);
    assert.equal(observation.sec_relevance_score, 4);
    assert.equal(observation.confidence_score, 5);
    assert.equal(observation.rank_in_scan, 13);
    assert.equal(observation.displayed_on_dashboard, 0);
    assert.equal(observation.observation_tier, "research");
    assert.equal(observation.is_research_qualified, 1);
    assert.equal(observation.is_near_miss, 0);
    assert.equal(observation.research_supporting_signal_count, 5);
    assert.equal(observation.avg_30d_dollar_volume, 2_500_000);
    assert.equal(JSON.parse(observation.failed_rules_json)[0].name, "volume_spike");
    assert.equal(listObservationRowsForScan(db, scanId).length, 1);

    const filingSummary = insertFilingFeatures(db, [
      {
        filing_id: "0001234567-26-000010",
        stock_observation_id: String(observation.id),
        scan_id: scanId,
        ticker: "test",
        filing_date: "2026-05-02",
        filing_type: "10-Q",
        accession_number: "0001234567-26-000010",
        filing_url: "https://www.sec.gov/Archives/edgar/data/1234567/000123456726000010/example.htm",
        ai_mentions: 2,
        matched_keywords_json: { ai_mentions: [{ term: "artificial intelligence", count: 2 }] },
        raw_json: { extractionStatus: "text_fetched" },
        extraction_status: "text_fetched"
      },
      {
        filing_id: "0001234567-26-000010",
        stock_observation_id: String(observation.id),
        scan_id: scanId,
        ticker: "test",
        filing_date: "2026-05-02",
        filing_type: "10-Q",
        extraction_status: "text_fetched"
      },
      {
        filing_id: "0001234567-26-000010",
        stock_observation_id: "9999",
        scan_id: scanId,
        ticker: "test",
        filing_date: "2026-05-02",
        filing_type: "10-Q",
        extraction_status: "metadata_only"
      }
    ]);
    assert.equal(filingSummary.attemptedRows, 3);
    assert.equal(filingSummary.insertedRows, 2);
    const filingRows = db.prepare("SELECT * FROM filing_features ORDER BY stock_observation_id").all();
    assert.equal(filingRows.length, 2);
    assert.equal(filingRows[0].ticker, "TEST");
    assert.equal(JSON.parse(filingRows[0].matched_keywords_json).ai_mentions[0].count, 2);
    assert.equal(JSON.parse(filingRows[0].raw_json).extractionStatus, "text_fetched");
    assert.equal(filingRows[1].stock_observation_id, "9999");
    assert.equal(filingRows[1].matched_keywords_json, null);

    const dailyFeatureCount = insertDailyMarketFeatures(db, [
      {
        scan_id: scanId,
        stock_observation_id: observation.id,
        stock_id: null,
        ticker: "TEST",
        date: "2026-05-12",
        open: 9,
        high: 10.5,
        low: 8.8,
        close: 10,
        volume: 1_000_000,
        dollar_volume: 10_000_000,
        market_cap: 900_000_000,
        avg_volume_30d: 250_000,
        return_5d: 18,
        volume_vs_30d: 4,
        dist_52w_high: 3.5,
        close_location_value: 0.7,
        intraday_range_pct: 18
      }
    ]);
    assert.equal(dailyFeatureCount, 1);
    const retryDailyFeatureCount = insertDailyMarketFeatures(db, [
      {
        scan_id: scanId,
        stock_observation_id: observation.id,
        stock_id: null,
        ticker: "TEST",
        date: "2026-05-12",
        open: 9,
        high: 10.5,
        low: 8.8,
        close: 10,
        volume: 1_000_001,
        dollar_volume: 10_000_010,
        market_cap: 900_000_000
      }
    ]);
    assert.equal(retryDailyFeatureCount, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM daily_market_features WHERE stock_observation_id = ?").get(observation.id).count, 1);
    assert.equal(db.prepare("SELECT volume FROM daily_market_features WHERE stock_observation_id = ?").get(observation.id).volume, 1_000_001);

    const priceHistoryCount = upsertPriceHistorySnapshots(db, [
      {
        stock_id: null,
        ticker: "test",
        date: "2026-05-12T00:00:00.000Z",
        open: 9,
        high: 10.5,
        low: 8.8,
        close: 10,
        adjusted_close: null,
        volume: 1_000_000,
        source: "yahoo",
        scan_id: scanId,
        observation_id: observation.id
      }
    ]);
    assert.equal(priceHistoryCount, 1);
    const retryPriceHistoryCount = upsertPriceHistorySnapshots(db, [
      {
        ticker: "TEST",
        date: "2026-05-12",
        open: 9.1,
        high: 10.6,
        low: 8.9,
        close: 10.1,
        adjusted_close: null,
        volume: 1_000_500,
        source: "YAHOO",
        scan_id: scanId,
        observation_id: observation.id
      }
    ]);
    assert.equal(retryPriceHistoryCount, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM price_history_snapshots WHERE ticker = 'TEST'").get().count, 1);
    const priceHistoryRow = db.prepare("SELECT * FROM price_history_snapshots WHERE ticker = 'TEST'").get();
    assert.equal(priceHistoryRow.date, "2026-05-12");
    assert.equal(priceHistoryRow.close, 10.1);
    assert.equal(priceHistoryRow.volume, 1_000_500);
    assert.equal(priceHistoryRow.observation_id, observation.id);

    const scoringSnapshotCount = insertScoringSnapshots(db, [
      {
        scan_id: scanId,
        stock_observation_id: observation.id,
        ticker: "TEST",
        date: "2026-05-12",
        total_score: 42,
        volume_score: 10,
        momentum_score: 11,
        freshness_score: 12,
        sec_relevance_score: 4,
        confidence_score: 5,
        price_strength_score: 70,
        accumulation_score: 65,
        volatility_structure_score: null,
        relative_strength_score: 80,
        share_structure_score: null,
        fundamental_acceleration_score: 50,
        catalyst_quality_score: 35,
        dilution_risk_penalty: 0,
        composite_experimental_score: 61.25,
        price_strength_coverage_pct: 100,
        accumulation_coverage_pct: 85,
        volatility_structure_coverage_pct: 40,
        relative_strength_coverage_pct: 80,
        share_structure_coverage_pct: 45,
        fundamental_acceleration_coverage_pct: 0,
        catalyst_quality_coverage_pct: 0,
        dilution_risk_coverage_pct: 0,
        composite_experimental_coverage_pct: 37.5,
        overall_score_coverage_pct: 37.5,
        score_inputs_json: JSON.stringify({ return_20d_pct: 33.33 }),
        score_components_json: JSON.stringify({ scoringModelVersion: "v1_experimental_snapshot" }),
        missing_inputs_json: JSON.stringify({ missing: { dilution_risk_penalty: ["atm_program_flag"] } }),
        scoring_model_version: "v1-longitudinal-baseline",
        scoring_config_json: JSON.stringify({ fiveDayGainMinPct: 15 })
      }
    ]);
    assert.equal(scoringSnapshotCount, 1);
    const scoringRow = db.prepare("SELECT * FROM scoring_snapshots WHERE ticker = 'TEST'").get();
    assert.equal(scoringRow.price_strength_score, 70);
    assert.equal(scoringRow.composite_experimental_score, 61.25);
    assert.equal(scoringRow.composite_experimental_coverage_pct, 37.5);
    assert.equal(scoringRow.composite_experimental_coverage_pct, scoringRow.overall_score_coverage_pct);
    assert.equal(JSON.parse(scoringRow.score_inputs_json).return_20d_pct, 33.33);

    const repeatedScoringSnapshotCount = insertScoringSnapshots(db, [
      {
        scan_id: scanId,
        stock_observation_id: observation.id,
        ticker: "TEST",
        date: "2026-05-12",
        total_score: 48,
        volume_score: 15,
        momentum_score: 11,
        freshness_score: 12,
        sec_relevance_score: 4,
        confidence_score: 6,
        price_strength_score: 75,
        accumulation_score: 65,
        volatility_structure_score: null,
        relative_strength_score: 80,
        share_structure_score: null,
        fundamental_acceleration_score: 50,
        catalyst_quality_score: 35,
        dilution_risk_penalty: 12,
        composite_experimental_score: 58.75,
        price_strength_coverage_pct: 100,
        accumulation_coverage_pct: 85,
        volatility_structure_coverage_pct: 40,
        relative_strength_coverage_pct: 80,
        share_structure_coverage_pct: 45,
        fundamental_acceleration_coverage_pct: 0,
        catalyst_quality_coverage_pct: 0,
        dilution_risk_coverage_pct: 25,
        composite_experimental_coverage_pct: 46.88,
        overall_score_coverage_pct: 46.88,
        score_inputs_json: JSON.stringify({ return_20d_pct: 40 }),
        score_components_json: JSON.stringify({ scoringModelVersion: "v1_experimental_snapshot" }),
        missing_inputs_json: JSON.stringify({ missing: {} }),
        scoring_model_version: "v1-longitudinal-baseline",
        scoring_config_json: JSON.stringify({ fiveDayGainMinPct: 15 })
      }
    ]);
    assert.equal(repeatedScoringSnapshotCount, 1);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM scoring_snapshots WHERE stock_observation_id = ? AND scoring_model_version = ?").get(observation.id, "v1-longitudinal-baseline").count,
      1
    );
    const updatedScoringRow = db.prepare("SELECT * FROM scoring_snapshots WHERE stock_observation_id = ? AND scoring_model_version = ?").get(observation.id, "v1-longitudinal-baseline");
    assert.equal(updatedScoringRow.total_score, 48);
    assert.equal(updatedScoringRow.price_strength_score, 75);
    assert.equal(updatedScoringRow.composite_experimental_coverage_pct, 46.88);

    insertScoringSnapshots(db, [
      {
        ...updatedScoringRow,
        total_score: 40,
        scoring_model_version: "current_v1",
        score_components_json: JSON.stringify({ scoringModelVersion: "current_v1" })
      }
    ]);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM scoring_snapshots WHERE stock_observation_id = ?").get(observation.id).count,
      2
    );

    const forwardLabelCount = upsertForwardLabels(db, [
      {
        scan_id: scanId,
        stock_observation_id: observation.id,
        stock_id: null,
        ticker: "TEST",
        observation_date: "2026-05-12"
      }
    ]);
    assert.equal(forwardLabelCount, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM forward_labels").get().count, 1);

    const catalystCount = insertCatalystEvents(db, [
      {
        stock_observation_id: observation.id,
        event_date: "2026-05-12",
        event_type: "ai_infrastructure_mention",
        source_type: "sec",
        source: "SEC EDGAR full-text search",
        source_url: "https://www.sec.gov/search",
        title: "Inferred SEC catalyst evidence",
        summary: "SEC filing search matched data center.",
        ai_infrastructure_flag: true,
        raw_json: { matchedTerm: "data center" }
      },
      {
        stock_observation_id: observation.id,
        event_date: "2026-05-12",
        event_type: "ai_infrastructure_mention",
        source_type: "sec",
        source: "SEC EDGAR full-text search",
        source_url: "https://www.sec.gov/search",
        title: "Inferred SEC catalyst evidence",
        summary: "SEC filing search matched data center.",
        ai_infrastructure_flag: true,
        raw_json: { matchedTerm: "data center" }
      },
      {
        event_id: "manual-contract-test",
        scan_id: scanId,
        ticker: "test",
        event_date: "2026-05-13",
        event_type: "contract_award",
        source_type: "manual",
        source_name: "Manual research",
        url: "https://example.com/contract",
        title: "Manual structured catalyst",
        named_customer_flag: false,
        dollar_value_disclosed: true,
        contract_value: 12_500_000,
        raw_json: "{\"manual\":true}"
      },
      {
        stock_observation_id: observation.id,
        event_type: "dilution_risk",
        source_type: "sec",
        source: "SEC EDGAR full-text search",
        title: "Observation-only linked row"
      },
      {
        event_type: "partnership",
        title: "Rejected because ticker cannot be resolved"
      }
    ]);
    assert.equal(catalystCount, 3);
    const catalystRows = listCatalystEvents(db, { ticker: "test", limit: 9999 });
    assert.equal(catalystRows.length, 3);
    assert.equal(catalystRows[0].ticker, "TEST");
    const inferredCatalyst = listCatalystEvents(db, {
      stockObservationId: observation.id,
      eventType: "ai_infrastructure_mention"
    })[0];
    assert.equal(inferredCatalyst.scan_id, scanId);
    assert.equal(inferredCatalyst.ticker, "TEST");
    assert.equal(inferredCatalyst.source, "SEC EDGAR full-text search");
    assert.equal(inferredCatalyst.source_name, "SEC EDGAR full-text search");
    assert.equal(inferredCatalyst.source_url, "https://www.sec.gov/search");
    assert.equal(inferredCatalyst.url, "https://www.sec.gov/search");
    assert.equal(inferredCatalyst.ai_infrastructure_flag, 1);
    assert.equal(inferredCatalyst.named_customer_flag, null);
    assert.equal(JSON.parse(inferredCatalyst.raw_json).matchedTerm, "data center");
    const manualCatalyst = listCatalystEvents(db, { scanId, eventType: "contract_award" })[0];
    assert.equal(manualCatalyst.event_id, "manual-contract-test");
    assert.equal(manualCatalyst.source, "Manual research");
    assert.equal(manualCatalyst.source_name, "Manual research");
    assert.equal(manualCatalyst.source_url, "https://example.com/contract");
    assert.equal(manualCatalyst.url, "https://example.com/contract");
    assert.equal(manualCatalyst.named_customer_flag, 0);
    assert.equal(manualCatalyst.dollar_value_disclosed, 1);
    assert.equal(manualCatalyst.contract_value, 12_500_000);

    const rejectionCount = insertScanRejections(db, [
      {
        scan_id: scanId,
        ticker: "FAIL",
        company_name: "Failed Candidate",
        failed_gate_name: "volume",
        failed_reason: "volume_spike_below_threshold",
        measured_value: 1.2,
        required_threshold: "3",
        timestamp: "2026-05-12T12:00:00.000Z"
      }
    ]);
    assert.equal(rejectionCount, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scan_rejections").get().count, 1);

    upsertFutureOutcome(db, {
      observation_id: observation.id,
      ticker: "TEST",
      return_1w: 8,
      return_1m: null,
      return_3m: null,
      max_future_gain_pct: 12,
      max_drawdown_pct: -4,
      outcome_last_updated: new Date().toISOString()
    });

    assert.equal(getObservationsNeedingOutcomeUpdate(db, { refreshIntervalHours: 18 }).length, 1);

    upsertFutureOutcome(db, {
      observation_id: observation.id,
      ticker: "TEST",
      return_1w: null,
      return_1m: 20,
      return_3m: null,
      max_future_gain_pct: null,
      max_drawdown_pct: null,
      outcome_last_updated: new Date().toISOString()
    });
    const preservedOutcome = db.prepare("SELECT * FROM future_outcomes WHERE observation_id = ?").get(observation.id);
    assert.equal(preservedOutcome.return_1w, 8);
    assert.equal(preservedOutcome.return_1m, 20);
    assert.equal(preservedOutcome.max_future_gain_pct, 12);
    const legacyOnlyForwardLabel = db.prepare("SELECT * FROM forward_labels WHERE stock_observation_id = ?").get(observation.id);
    assert.equal(legacyOnlyForwardLabel.forward_return_5d, null);
    assert.equal(legacyOnlyForwardLabel.forward_return_21d, null);
    assert.equal(legacyOnlyForwardLabel.max_gain_21d, null);
    upsertForwardLabels(db, [{
      scan_id: scanId,
      stock_observation_id: observation.id,
      stock_id: null,
      ticker: "TEST",
      observation_date: "2026-05-12",
      forward_return_21d: 20,
      max_gain_21d: 12,
      max_drawdown_21d: -4,
      outcome_status: "partial",
      updated_at: new Date().toISOString()
    }]);
    upsertForwardLabels(db, [{
      scan_id: scanId,
      stock_observation_id: observation.id,
      stock_id: null,
      ticker: "TEST",
      observation_date: "2026-05-12",
      forward_return_21d: null,
      max_gain_21d: null,
      max_drawdown_21d: null,
      forward_return_63d: 42,
      max_gain_63d: 80,
      outcome_status: "complete",
      updated_at: new Date().toISOString()
    }]);
    const richForwardLabel = db.prepare("SELECT * FROM forward_labels WHERE stock_observation_id = ?").get(observation.id);
    assert.equal(richForwardLabel.forward_return_5d, null);
    assert.equal(richForwardLabel.forward_return_21d, null);
    assert.equal(richForwardLabel.max_gain_21d, null);
    assert.equal(richForwardLabel.max_drawdown_21d, null);
    assert.equal(richForwardLabel.forward_return_63d, 42);
    assert.equal(richForwardLabel.max_gain_63d, 80);
    assert.equal(richForwardLabel.outcome_status, "complete");
    assert.equal(getObservationsNeedingOutcomeUpdate(db, { refreshIntervalHours: 18 }).length, 0);

    insertDailyMarketFeatures(db, [
      {
        scan_id: scanId,
        stock_observation_id: observation.id,
        stock_id: null,
        ticker: "TEST",
        date: "2026-05-12",
        open: 9,
        high: 10.5,
        low: 8.8,
        close: 10,
        volume: 1_000_000,
        dollar_volume: 10_000_000,
        market_cap: 900_000_000,
        float_shares: 21_000_000,
        avg_volume_30d: 250_000,
        avg_volume_90d: 500_000,
        return_5d: 18,
        return_20d: 44,
        volume_vs_30d: 4,
        volume_vs_90d: 2,
        rel_strength_vs_qqq_20d: 39,
        close_location_value: 0.72,
        accumulation_days_20d: 7,
        atr_14_pct: 8.5,
        range_compression_ratio: 0.64,
        dist_52w_high: 3.5,
        intraday_range_pct: 18
      }
    ]);
    db.prepare(`
      INSERT INTO share_structure_features (
        scan_id,
        ticker,
        date,
        float_shares,
        short_interest_pct_float,
        recent_offering_flag,
        atm_program_flag,
        shelf_registration_flag
      )
      VALUES
        (?, ?, ?, ?, ?, ?, ?, ?),
        (?, ?, ?, ?, ?, ?, ?, ?),
        (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      scanId,
      "TEST",
      "2026-05-01",
      19_000_000,
      5.5,
      0,
      0,
      1,
      scanId,
      "TEST",
      "2026-05-12",
      20_000_000,
      6.5,
      1,
      1,
      0,
      scanId,
      "TEST",
      "2026-05-20",
      99_000_000,
      88.8,
      1,
      1,
      0
    );
    insertFilingFeatures(db, [
      {
        filing_id: "0001234567-26-000011",
        stock_observation_id: String(observation.id),
        scan_id: scanId,
        ticker: "test",
        filing_date: "2026-05-03",
        filing_type: "8-K",
        extraction_status: "text_fetched"
      }
    ]);

    const researchQuery = listResearchObservations(db, { ticker: "TEST", min_score: 40 });
    assert.equal(researchQuery.total, 1);
    assert.equal(researchQuery.rows[0].ticker, "TEST");
    assert.equal(researchQuery.rows.length, 1);
    assert.equal(researchQuery.rows[0].v1_composite_score, 58.75);
    assert.equal(researchQuery.rows[0].volume_vs_30d, 4);
    assert.equal(researchQuery.rows[0].volume_vs_90d, 2);
    assert.equal(researchQuery.rows[0].return_20d, 44);
    assert.equal(researchQuery.rows[0].rel_strength_vs_qqq_20d, 39);
    assert.equal(researchQuery.rows[0].close_location_value, 0.72);
    assert.equal(researchQuery.rows[0].accumulation_days_20d, 7);
    assert.equal(researchQuery.rows[0].atr_14_pct, 8.5);
    assert.equal(researchQuery.rows[0].range_compression_ratio, 0.64);
    assert.equal(researchQuery.rows[0].float_shares, 20_000_000);
    assert.equal(researchQuery.rows[0].short_interest_pct_float, 6.5);
    assert.equal(researchQuery.rows[0].recent_offering_flag, 1);
    assert.equal(researchQuery.rows[0].atm_program_flag, 1);
    assert.equal(researchQuery.rows[0].shelf_registration_flag, 0);
    assert.equal(researchQuery.rows[0].share_feature_date, "2026-05-12");
    assert.equal(researchQuery.rows[0].catalyst_count, 3);
    assert.equal(researchQuery.rows[0].filing_feature_count, 2);
    assert.equal(researchQuery.rows[0].forward_return_63d, 42);
    assert.equal(researchQuery.rows[0].max_gain_63d, 80);
    assert.equal(researchQuery.rows[0].pump_and_dump_flag, null);
    assert.equal(listResearchObservations(db, { ticker: "TEST", min_v1_composite_score: 50 }).total, 1);
    assert.equal(listResearchObservations(db, { ticker: "TEST", min_volume_vs_30d: 3 }).total, 1);
    assert.equal(listResearchObservations(db, { ticker: "TEST", min_volume_vs_30d: 5 }).total, 0);
    [
      "v1_composite_score",
      "volume_vs_30d",
      "return_20d",
      "rel_strength_vs_qqq_20d",
      "catalyst_count",
      "filing_feature_count"
    ].forEach((sortKey) => {
      const sorted = listResearchObservations(db, { ticker: "TEST", sort: sortKey, direction: "desc" });
      assert.equal(sorted.rows.length, 1, `${sortKey} preserves one base row`);
      assert.equal(sorted.rows[0].ticker, "TEST");
    });
    assert.equal(listResearchObservations(db, { ticker: "TEST", sort: "unsupported_raw_sql" }).rows[0].ticker, "TEST");
    [
      { options: { limit: "abc" }, expectedLimit: 100, expectedOffset: 0 },
      { options: { offset: "abc" }, expectedLimit: 100, expectedOffset: 0 },
      { options: { limit: "" }, expectedLimit: 100, expectedOffset: 0 },
      { options: { offset: "" }, expectedLimit: 100, expectedOffset: 0 },
      { options: { limit: -1 }, expectedLimit: 100, expectedOffset: 0 },
      { options: { offset: -1 }, expectedLimit: 100, expectedOffset: 0 },
      { options: { limit: 10_000 }, expectedLimit: 500, expectedOffset: 0 }
    ].forEach(({ options, expectedLimit, expectedOffset }) => {
      const paginated = listResearchObservations(db, options);
      assert.equal(paginated.limit, expectedLimit);
      assert.equal(paginated.offset, expectedOffset);
      assert.equal(Number.isFinite(paginated.limit), true);
      assert.equal(Number.isFinite(paginated.offset), true);
    });
    const numericStringPagination = listResearchObservations(db, {
      limit: "2",
      offset: "1",
      sort: "observation_datetime",
      direction: "desc"
    });
    assert.equal(numericStringPagination.limit, 2);
    assert.equal(numericStringPagination.offset, 1);
    assert.equal(numericStringPagination.rows.length <= 2, true);
    assert.equal(listResearchScans(db).length, 1);
    assert.equal(listResearchScans(db)[0].id, scanId);
    assert.equal(getScanById(db, scanId).id, scanId);
    const validationScanId = insertScan(db, {
      timestamp: "2026-05-12T13:00:00.000Z",
      trigger_source: "api-validation-test",
      scan_version: "validation",
      scan_type: "validation",
      result_hash: "validation-hash",
      scan_settings: { validation: true },
      qualified_survivor_count: 1,
      dashboard_shown_count: 1
    });
    db.prepare(`
      INSERT INTO stock_observations (
        scan_id,
        ticker,
        company_name,
        observation_date,
        observation_datetime,
        timestamp,
        total_score
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      validationScanId,
      "VALID",
      "Validation Fixture",
      "2026-05-12",
      "2026-05-12T13:00:00.000Z",
      "2026-05-12T13:00:00.000Z",
      99
    );
    assert.equal(listResearchScans(db).some((scanRow) => scanRow.id === validationScanId), false);
    assert.equal(listResearchScans(db, { includeNonProduction: true }).some((scanRow) => scanRow.id === validationScanId), true);
    assert.equal(listResearchObservations(db, { ticker: "VALID" }).total, 0);
    assert.equal(listResearchObservations(db, { ticker: "VALID", includeNonProduction: true }).total, 1);
    assert.equal(findConsecutiveDuplicateProductionScan(db, "hash-a"), null);
    const legacyValidationScanId = db.prepare(`
      INSERT INTO scans (
        timestamp,
        trigger_source,
        scan_settings_json
      )
      VALUES (?, ?, ?)
    `).run("2026-05-12T14:00:00.000Z", "legacy-validation-test", "{}").lastInsertRowid;
    runAdditiveMigrations(db);
    assert.equal(db.prepare("SELECT scan_type FROM scans WHERE id = ?").get(legacyValidationScanId).scan_type, "validation");
    assert.equal(listResearchScans(db).some((scanRow) => scanRow.id === legacyValidationScanId), false);
    const dbStats = getDebugDbStats(db, databasePath);
    assert.equal(dbStats.scans_count, 3);
    assert.equal(dbStats.stock_observations_count, 2);
    assert.equal(dbStats.price_history_snapshots_count, 1);
    assert.equal(dbStats.daily_market_features_count, 1);
    assert.equal(dbStats.forward_labels_count, 1);

    const otherScanId = insertScan(db, {
      timestamp: "2026-05-13T12:00:00.000Z",
      trigger_source: "manual",
      scan_version: "v1-longitudinal-baseline",
      scan_type: "production",
      result_hash: "hash-b",
      scan_settings: { fiveDayGainMinPct: 15 },
      market_regime_placeholder: null,
      qualified_survivor_count: 0,
      dashboard_shown_count: 0
    });
    db.prepare(`
      INSERT INTO stock_observations (
        scan_id,
        ticker,
        company_name,
        market_cap,
        price,
        total_score,
        observation_date,
        observation_datetime,
        timestamp
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      otherScanId,
      "NULLS",
      "Null Optional Rows",
      300_000_000,
      5,
      10,
      "2026-05-13",
      "2026-05-13T12:00:00.000Z",
      "2026-05-13T12:00:00.000Z"
    );
    const pagedRows = listResearchObservations(db, { limit: 1, offset: 1, sort: "observation_datetime", direction: "desc" });
    assert.equal(pagedRows.limit, 1);
    assert.equal(pagedRows.offset, 1);
    assert.equal(pagedRows.rows.length, 1);
    const nullSafeRow = listResearchObservations(db, { ticker: "NULLS" }).rows[0];
    assert.equal(nullSafeRow.v1_composite_score, null);
    assert.equal(nullSafeRow.volume_vs_30d, null);
    assert.equal(nullSafeRow.catalyst_count, 0);
    assert.equal(nullSafeRow.filing_feature_count, 0);

    db.prepare(`
      INSERT INTO stock_observations (
        scan_id,
        ticker,
        company_name,
        price,
        total_score,
        observation_date,
        observation_datetime,
        timestamp
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      otherScanId,
      "TEST",
      "Test Semiconductor Follow Up",
      12,
      55,
      "2026-05-13",
      "2026-05-13T12:00:00.000Z",
      "2026-05-13T12:00:00.000Z"
    );
    const multiTickerDetail = getResearchTickerDetail(db, "test");
    assert.equal(multiTickerDetail.ticker, "TEST");
    assert.equal(multiTickerDetail.stock_observations.length, 2);
    assert.equal(multiTickerDetail.history.length, 2);
    assert.equal(multiTickerDetail.summary.appearances, 2);
    assert.equal(multiTickerDetail.summary.isSingleAppearance, false);
    assert.equal(multiTickerDetail.summary.firstSeenDate, "2026-05-12");
    assert.equal(multiTickerDetail.summary.latestSeenDate, "2026-05-13");
    assert.equal(multiTickerDetail.summary.highestV1CompositeScore, 58.75);
    assert.equal(multiTickerDetail.summary.displayScoreFallback, null);
    assert.equal(multiTickerDetail.data_quality.hasPriceHistory, true);
    assert.equal(multiTickerDetail.data_quality.hasCatalysts, true);
    assert.equal(multiTickerDetail.data_quality.hasFilings, true);
    assert.ok(Array.isArray(multiTickerDetail.price_history_snapshots));

    const singleTickerDetail = getResearchTickerDetail(db, "nulls");
    assert.equal(singleTickerDetail.stock_observations.length, 1);
    assert.equal(singleTickerDetail.summary.appearances, 1);
    assert.equal(singleTickerDetail.summary.isSingleAppearance, true);
    assert.equal(singleTickerDetail.summary.highestV1CompositeScore, null);
    assert.equal(singleTickerDetail.summary.displayScoreFallback, 10);
    assert.match(singleTickerDetail.summary.displayScoreFallbackLabel, /Fallback scanner total_score/);
    assert.equal(singleTickerDetail.data_quality.hasCatalysts, false);
    assert.equal(singleTickerDetail.catalyst_events.length, 0);
    assert.equal(singleTickerDetail.summary.bestMaxGain63d, null);
    assert.equal(singleTickerDetail.summary.worstMaxDrawdown63d, null);

    upsertForwardLabels(db, [{
      scan_id: otherScanId,
      stock_observation_id: null,
      stock_id: null,
      ticker: "NULLS",
      observation_date: "2026-05-13",
      max_gain_63d: 0,
      max_drawdown_63d: 0,
      outcome_status: "complete",
      updated_at: new Date().toISOString()
    }]);
    const realZeroTickerDetail = getResearchTickerDetail(db, "nulls");
    assert.equal(realZeroTickerDetail.summary.bestMaxGain63d, 0);
    assert.equal(realZeroTickerDetail.summary.worstMaxDrawdown63d, 0);

    const noDataTickerDetail = getResearchTickerDetail(db, "missing");
    assert.equal(noDataTickerDetail.ticker, "MISSING");
    assert.equal(noDataTickerDetail.stock_observations.length, 0);
    assert.equal(noDataTickerDetail.summary.appearances, 0);
    assert.equal(noDataTickerDetail.summary.isSingleAppearance, false);
    assert.equal(noDataTickerDetail.data_quality.hasObservations, false);
    assert.equal(findConsecutiveDuplicateProductionScan(db, "hash-b").id, otherScanId);
    assert.equal(findConsecutiveDuplicateProductionScan(db, "hash-a"), null);

    const deleted = deleteScanCascade(db, scanId);
    assert.equal(deleted.scanDeleted, 1);
    assert.equal(deleted.observationsDeleted, 1);
    assert.equal(deleted.outcomesDeleted, 1);
    assert.equal(deleted.rejectionsDeleted, 1);
    assert.equal(deleted.forwardLabelsDeleted, 1);
    assert.equal(deleted.priceHistorySnapshotsDeleted, 1);
    assert.equal(deleted.dailyMarketFeaturesDeleted, 1);
    assert.equal(deleted.scoringSnapshotsDeleted, 2);
    assert.equal(deleted.filingFeaturesDeleted, 3);
    assert.equal(deleted.catalystEventsDeleted, 3);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scans WHERE id = ?").get(scanId).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM stock_observations WHERE scan_id = ?").get(scanId).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM future_outcomes WHERE observation_id = ?").get(observation.id).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scan_rejections WHERE scan_id = ?").get(scanId).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM forward_labels WHERE stock_observation_id = ?").get(observation.id).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM price_history_snapshots WHERE observation_id = ?").get(observation.id).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM daily_market_features WHERE scan_id = ?").get(scanId).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scoring_snapshots WHERE scan_id = ?").get(scanId).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM filing_features WHERE scan_id = ?").get(scanId).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM catalyst_events WHERE scan_id = ? OR stock_observation_id = ?").get(scanId, observation.id).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scans WHERE id = ?").get(otherScanId).count, 1);

    db.exec(`
      DROP TABLE filing_features;
      CREATE TABLE filing_features (
        filing_id TEXT PRIMARY KEY,
        ticker TEXT NOT NULL,
        filing_date TEXT NULL,
        filing_type TEXT NULL,
        matched_keywords TEXT NULL,
        matched_sentence TEXT NULL
      );
      INSERT INTO filing_features (
        filing_id,
        ticker,
        filing_date,
        filing_type,
        matched_keywords,
        matched_sentence
      )
      VALUES (
        'legacy-filing',
        'LEG',
        '2026-05-01',
        '10-Q',
        '{"ai_mentions":[{"term":"artificial intelligence","count":1}]}',
        'legacy excerpt'
      );
    `);
    runAdditiveMigrations(db);
    const migratedFilingColumns = db.pragma("table_info(filing_features)");
    assert.equal(migratedFilingColumns.find((column) => column.name === "filing_feature_id").pk, 1);
    const migratedFiling = db.prepare("SELECT * FROM filing_features WHERE filing_id = 'legacy-filing'").get();
    assert.equal(migratedFiling.ticker, "LEG");
    assert.equal(migratedFiling.matched_keywords_json, migratedFiling.matched_keywords);
    assert.equal(migratedFiling.matched_excerpt, "legacy excerpt");

    const missingOptionalDatabasePath = createTempDatabasePath();
    const missingOptionalDb = connectDatabase(missingOptionalDatabasePath);
    try {
      const minimalScanId = insertScan(missingOptionalDb, {
        timestamp: "2026-05-14T12:00:00.000Z",
        trigger_source: "manual",
        scan_version: "missing-optional-test",
        scan_type: "production",
        scan_settings: {}
      });
      missingOptionalDb.prepare(`
        INSERT INTO stock_observations (
          scan_id,
          ticker,
          company_name,
          price,
          total_score,
          observation_date,
          observation_datetime,
          timestamp
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        minimalScanId,
        "SOLO",
        "Single Optional Missing",
        4,
        22,
        "2026-05-14",
        "2026-05-14T12:00:00.000Z",
        "2026-05-14T12:00:00.000Z"
      );
      missingOptionalDb.exec(`
        DROP TABLE daily_market_features;
        DROP TABLE scoring_snapshots;
        DROP TABLE forward_labels;
        DROP TABLE catalyst_events;
        DROP TABLE filing_features;
        DROP TABLE price_history_snapshots;
      `);
      const missingOptionalDetail = getResearchTickerDetail(missingOptionalDb, "solo");
      assert.equal(missingOptionalDetail.stock_observations.length, 1);
      assert.deepEqual(missingOptionalDetail.daily_market_features, []);
      assert.deepEqual(missingOptionalDetail.scoring_snapshots, []);
      assert.deepEqual(missingOptionalDetail.forward_labels, []);
      assert.deepEqual(missingOptionalDetail.catalyst_events, []);
      assert.deepEqual(missingOptionalDetail.filing_features, []);
      assert.deepEqual(missingOptionalDetail.price_history_snapshots, []);
      assert.equal(missingOptionalDetail.data_quality.hasPriceHistoryTable, false);
      assert.equal(missingOptionalDetail.data_quality.hasPriceHistory, false);
      assert.equal(missingOptionalDetail.summary.isSingleAppearance, true);
      assert.equal(missingOptionalDetail.summary.displayScoreFallback, 22);
    } finally {
      missingOptionalDb.close();
      fs.rmSync(missingOptionalDatabasePath, { force: true });
      fs.rmSync(`${missingOptionalDatabasePath}-wal`, { force: true });
      fs.rmSync(`${missingOptionalDatabasePath}-shm`, { force: true });
    }
  } finally {
    db.close();
    fs.rmSync(databasePath, { force: true });
    fs.rmSync(`${databasePath}-wal`, { force: true });
    fs.rmSync(`${databasePath}-shm`, { force: true });
  }
}

module.exports = {
  run
};
