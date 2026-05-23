/**
 * This module keeps SQLite persistence server-side and intentionally small. The database is a longitudinal
 * research foundation that runs alongside JSON cache files; it is not a trading engine, ML system, or frontend API.
 */

const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");
const Database = require("better-sqlite3");
const { DATABASE_PATH } = require("./config");
const { formatIsoTimestamp } = require("./utils/dates");

const OUTCOME_REFRESH_INTERVAL_HOURS = 18;
const CATALYST_EVENT_TYPES = Object.freeze([
  "customer_win",
  "contract_award",
  "capital_injection",
  "acquisition",
  "partnership",
  "new_product",
  "guidance_raise",
  "earnings_beat",
  "analyst_upgrade",
  "insider_buying",
  "institutional_stake",
  "debt_refinancing",
  "government_award",
  "data_center_exposure",
  "ai_infrastructure_mention",
  "capacity_expansion",
  "supply_agreement",
  "dilution_risk"
]);
const CATALYST_EVENT_TYPE_SET = new Set(CATALYST_EVENT_TYPES);
const DEFAULT_CATALYST_EVENT_LIMIT = 50;
const MAX_CATALYST_EVENT_LIMIT = 500;

function openDatabase(databasePath = DATABASE_PATH) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  return db;
}

function initializeDatabase(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      trigger_source TEXT,
      scan_version TEXT,
      scan_type TEXT DEFAULT 'production',
      result_hash TEXT,
      research_fingerprint TEXT,
      scan_settings_json TEXT NOT NULL,
      market_regime_placeholder TEXT,
      qualified_survivor_count INTEGER,
      dashboard_shown_count INTEGER,
      total_universe_count INTEGER,
      after_market_cap_count INTEGER,
      after_momentum_count INTEGER,
      after_volume_count INTEGER,
      after_recency_count INTEGER,
      config_snapshot_json TEXT,
      filter_counts_json TEXT,
      source_status_json TEXT,
      degraded_sources_json TEXT,
      error_summary_json TEXT,
      raw_snapshot_paths_json TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NOT NULL,
      ticker TEXT NOT NULL,
      company_name TEXT,
      sector TEXT,
      industry TEXT,
      matched_sector_category TEXT,
      sector_match_type TEXT,
      market_cap REAL,
      price REAL,
      latest_volume REAL,
      avg_30d_volume REAL,
      volume_spike REAL,
      five_day_gain_pct REAL,
      move_start_date TEXT,
      move_age_calendar_days INTEGER,
      recency_days INTEGER,
      total_score REAL,
      volume_score REAL,
      sector_relevance_score REAL,
      momentum_score REAL,
      freshness_score REAL,
      sec_relevance_score REAL,
      confidence_score REAL,
      score_breakdown_json TEXT,
      distance_to_52w_high_pct REAL,
      source_universe TEXT,
      screener_profile TEXT,
      rank_in_scan INTEGER,
      displayed_on_dashboard INTEGER DEFAULT 0,
      source_confidence_json TEXT,
      degraded_source_notes TEXT,
      yahoo_snapshot_path TEXT,
      finviz_snapshot_path TEXT,
      alpha_vantage_snapshot_path TEXT,
      sec_snapshot_path TEXT,
      observation_tier TEXT,
      is_dashboard_qualified INTEGER DEFAULT 0,
      is_research_qualified INTEGER DEFAULT 0,
      is_near_miss INTEGER DEFAULT 0,
      failed_rules_json TEXT,
      passed_rules_json TEXT,
      near_miss_reason TEXT,
      research_supporting_signal_count INTEGER,
      avg_30d_dollar_volume REAL,
      observation_date TEXT NOT NULL,
      observation_datetime TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (scan_id) REFERENCES scans(id)
    );

    CREATE TABLE IF NOT EXISTS future_outcomes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      observation_id INTEGER NOT NULL UNIQUE,
      ticker TEXT NOT NULL,
      return_1w REAL,
      return_1m REAL,
      return_3m REAL,
      max_future_gain_pct REAL,
      max_drawdown_pct REAL,
      outcome_last_updated TEXT NOT NULL,
      FOREIGN KEY (observation_id) REFERENCES stock_observations(id)
    );

    CREATE TABLE IF NOT EXISTS scan_rejections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NOT NULL,
      ticker TEXT NOT NULL,
      company_name TEXT,
      failed_gate_name TEXT NOT NULL,
      failed_reason TEXT,
      measured_value REAL,
      required_threshold TEXT,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (scan_id) REFERENCES scans(id)
    );

    CREATE TABLE IF NOT EXISTS price_history_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      date TEXT NOT NULL,
      open REAL NULL,
      high REAL NULL,
      low REAL NULL,
      close REAL NULL,
      adjusted_close REAL NULL,
      volume REAL NULL,
      source TEXT NOT NULL,
      scan_id INTEGER NULL,
      observation_id INTEGER NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(ticker, date, source),
      FOREIGN KEY (scan_id) REFERENCES scans(id),
      FOREIGN KEY (observation_id) REFERENCES stock_observations(id)
    );

    CREATE INDEX IF NOT EXISTS idx_stock_observations_ticker
      ON stock_observations(ticker);
    CREATE INDEX IF NOT EXISTS idx_stock_observations_observation_datetime
      ON stock_observations(observation_datetime);
    CREATE INDEX IF NOT EXISTS idx_stock_observations_scan_id
      ON stock_observations(scan_id);
    CREATE INDEX IF NOT EXISTS idx_stock_observations_total_score
      ON stock_observations(total_score);
    CREATE INDEX IF NOT EXISTS idx_future_outcomes_observation_id
      ON future_outcomes(observation_id);
    CREATE INDEX IF NOT EXISTS idx_future_outcomes_ticker
      ON future_outcomes(ticker);
    CREATE INDEX IF NOT EXISTS idx_scan_rejections_scan_id
      ON scan_rejections(scan_id);
    CREATE INDEX IF NOT EXISTS idx_scan_rejections_failed_gate
      ON scan_rejections(failed_gate_name);
    CREATE INDEX IF NOT EXISTS idx_scan_rejections_ticker
      ON scan_rejections(ticker);
    CREATE INDEX IF NOT EXISTS idx_price_history_snapshots_ticker_date
      ON price_history_snapshots(ticker, date);
    CREATE INDEX IF NOT EXISTS idx_price_history_snapshots_scan_id
      ON price_history_snapshots(scan_id);
    CREATE INDEX IF NOT EXISTS idx_price_history_snapshots_observation_id
      ON price_history_snapshots(observation_id);
  `);
  createPrompt2BTables(db);
  db.pragma("journal_mode = WAL");
}

function createPrompt2BTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stocks (
      stock_id TEXT PRIMARY KEY,
      ticker TEXT NOT NULL,
      company_name TEXT NULL,
      exchange TEXT NULL,
      sector TEXT NULL,
      industry TEXT NULL,
      first_seen_at TEXT NULL,
      last_seen_at TEXT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_market_features (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NULL,
      stock_observation_id INTEGER NULL,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      date TEXT NOT NULL,
      open REAL NULL,
      high REAL NULL,
      low REAL NULL,
      close REAL NULL,
      volume INTEGER NULL,
      dollar_volume REAL NULL,
      market_cap REAL NULL,
      float_shares REAL NULL,
      shares_outstanding REAL NULL,
      avg_volume_30d REAL NULL,
      avg_volume_90d REAL NULL,
      avg_dollar_volume_30d REAL NULL,
      return_1d REAL NULL,
      return_2d REAL NULL,
      return_5d REAL NULL,
      return_10d REAL NULL,
      return_20d REAL NULL,
      return_60d REAL NULL,
      return_90d REAL NULL,
      gap_pct REAL NULL,
      intraday_range_pct REAL NULL,
      close_location_value REAL NULL,
      fade_from_high_pct REAL NULL,
      dist_20d_high REAL NULL,
      dist_50d_high REAL NULL,
      dist_52w_high REAL NULL,
      breakout_20d_flag INTEGER NULL,
      breakout_50d_flag INTEGER NULL,
      breakout_52w_flag INTEGER NULL,
      days_since_breakout INTEGER NULL,
      atr_14_pct REAL NULL,
      atr_percentile_90d REAL NULL,
      atr_percentile_252d REAL NULL,
      inside_day_flag INTEGER NULL,
      inside_day_count_10d INTEGER NULL,
      range_compression_ratio REAL NULL,
      bollinger_bandwidth REAL NULL,
      realized_vol_20d REAL NULL,
      realized_vol_60d REAL NULL,
      rel_strength_vs_spy_5d REAL NULL,
      rel_strength_vs_spy_20d REAL NULL,
      rel_strength_vs_spy_60d REAL NULL,
      rel_strength_vs_qqq_5d REAL NULL,
      rel_strength_vs_qqq_20d REAL NULL,
      rel_strength_vs_qqq_60d REAL NULL,
      rel_strength_vs_sector_5d REAL NULL,
      rel_strength_vs_sector_20d REAL NULL,
      rel_strength_vs_sector_60d REAL NULL,
      relative_strength_percentile REAL NULL,
      outperform_days_20d INTEGER NULL,
      volume_vs_30d REAL NULL,
      volume_vs_90d REAL NULL,
      volume_acceleration_5v20 REAL NULL,
      volume_acceleration_10v30 REAL NULL,
      up_volume_ratio_20d REAL NULL,
      volume_float_ratio REAL NULL,
      dollar_volume_marketcap REAL NULL,
      high_volume_days_10d INTEGER NULL,
      high_volume_days_20d INTEGER NULL,
      accumulation_days_20d INTEGER NULL,
      highest_volume_day_90d_flag INTEGER NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (scan_id) REFERENCES scans(id),
      FOREIGN KEY (stock_observation_id) REFERENCES stock_observations(id)
    );

    CREATE TABLE IF NOT EXISTS share_structure_features (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NULL,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      date TEXT NOT NULL,
      float_shares REAL NULL,
      shares_outstanding REAL NULL,
      insider_ownership_pct REAL NULL,
      institutional_ownership_pct REAL NULL,
      short_interest_shares REAL NULL,
      short_interest_pct_float REAL NULL,
      days_to_cover REAL NULL,
      float_turnover_20d REAL NULL,
      share_count_growth_qoq REAL NULL,
      share_count_growth_yoy REAL NULL,
      warrant_shares REAL NULL,
      warrant_overhang_pct REAL NULL,
      convertible_debt_amt REAL NULL,
      convert_price REAL NULL,
      recent_offering_flag INTEGER NULL,
      offering_last_30d_flag INTEGER NULL,
      offering_last_90d_flag INTEGER NULL,
      offering_size REAL NULL,
      days_since_last_offering INTEGER NULL,
      atm_program_flag INTEGER NULL,
      shelf_registration_flag INTEGER NULL,
      shelf_capacity_remaining REAL NULL,
      reverse_split_history_flag INTEGER NULL,
      cash REAL NULL,
      debt REAL NULL,
      cash_runway_quarters REAL NULL,
      going_concern_flag INTEGER NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (scan_id) REFERENCES scans(id)
    );

    CREATE TABLE IF NOT EXISTS fundamental_features (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      quarter TEXT NULL,
      date TEXT NULL,
      revenue REAL NULL,
      revenue_growth_yoy REAL NULL,
      revenue_growth_qoq REAL NULL,
      revenue_acceleration REAL NULL,
      gross_margin REAL NULL,
      gross_margin_change REAL NULL,
      operating_margin REAL NULL,
      ebitda_margin REAL NULL,
      eps REAL NULL,
      eps_surprise_pct REAL NULL,
      revenue_surprise_pct REAL NULL,
      analyst_revision_30d REAL NULL,
      analyst_revision_90d REAL NULL,
      backlog REAL NULL,
      backlog_growth REAL NULL,
      bookings REAL NULL,
      bookings_growth REAL NULL,
      book_to_bill_ratio REAL NULL,
      guidance_raise_flag INTEGER NULL,
      customer_count_growth REAL NULL,
      recurring_revenue_pct REAL NULL,
      ai_segment_revenue_pct REAL NULL,
      data_center_revenue_pct REAL NULL,
      power_grid_revenue_pct REAL NULL,
      cooling_revenue_pct REAL NULL,
      semiconductor_revenue_pct REAL NULL,
      robotics_revenue_pct REAL NULL,
      defense_revenue_pct REAL NULL,
      capex_growth REAL NULL,
      cash REAL NULL,
      debt REAL NULL,
      cash_burn_quarterly REAL NULL,
      cash_runway_quarters REAL NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS catalyst_events (
      event_id TEXT PRIMARY KEY,
      scan_id INTEGER NULL,
      stock_observation_id INTEGER NULL,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      event_date TEXT NULL,
      event_type TEXT NULL,
      source_type TEXT NULL,
      source TEXT NULL,
      source_name TEXT NULL,
      title TEXT NULL,
      source_url TEXT NULL,
      url TEXT NULL,
      summary TEXT NULL,
      short_excerpt TEXT NULL,
      named_customer_flag INTEGER NULL,
      customer_name TEXT NULL,
      dollar_value_disclosed INTEGER NULL,
      contract_value REAL NULL,
      contract_duration TEXT NULL,
      government_contract_flag INTEGER NULL,
      acquisition_flag INTEGER NULL,
      partnership_flag INTEGER NULL,
      capital_injection_flag INTEGER NULL,
      product_launch_flag INTEGER NULL,
      guidance_raise_flag INTEGER NULL,
      capacity_expansion_flag INTEGER NULL,
      ai_infrastructure_flag INTEGER NULL,
      data_center_flag INTEGER NULL,
      cooling_power_flag INTEGER NULL,
      semiconductor_flag INTEGER NULL,
      optical_networking_flag INTEGER NULL,
      pcb_electronics_flag INTEGER NULL,
      defense_flag INTEGER NULL,
      energy_infrastructure_flag INTEGER NULL,
      management_bullish_score REAL NULL,
      catalyst_specificity_score REAL NULL,
      narrative_strength_score REAL NULL,
      source_quality_score REAL NULL,
      business_evidence_score REAL NULL,
      follow_through_return_5d REAL NULL,
      follow_through_volume_5d REAL NULL,
      raw_json TEXT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (scan_id) REFERENCES scans(id),
      FOREIGN KEY (stock_observation_id) REFERENCES stock_observations(id)
    );

    CREATE TABLE IF NOT EXISTS filing_features (
      filing_feature_id TEXT PRIMARY KEY,
      filing_id TEXT NULL,
      scan_id INTEGER NULL,
      stock_observation_id TEXT NULL,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      filing_date TEXT NULL,
      filing_type TEXT NULL,
      accession_number TEXT NULL,
      filing_url TEXT NULL,
      ai_mentions INTEGER NULL,
      data_center_mentions INTEGER NULL,
      backlog_mentions INTEGER NULL,
      customer_mentions INTEGER NULL,
      demand_acceleration_mentions INTEGER NULL,
      supply_constraint_mentions INTEGER NULL,
      capacity_expansion_mentions INTEGER NULL,
      dilution_mentions INTEGER NULL,
      atm_mentions INTEGER NULL,
      shelf_mentions INTEGER NULL,
      warrant_mentions INTEGER NULL,
      convertible_mentions INTEGER NULL,
      going_concern_mentions INTEGER NULL,
      financing_risk_score REAL NULL,
      optimism_score REAL NULL,
      caution_score REAL NULL,
      management_confidence_score REAL NULL,
      new_risk_factor_flag INTEGER NULL,
      ai_revenue_language_flag INTEGER NULL,
      named_customer_language_flag INTEGER NULL,
      backlog_growth_language_flag INTEGER NULL,
      financing_risk_flag INTEGER NULL,
      customer_concentration_flag INTEGER NULL,
      matched_keywords TEXT NULL,
      matched_sentence TEXT NULL,
      matched_keywords_json TEXT NULL,
      matched_excerpt TEXT NULL,
      raw_json TEXT NULL,
      extraction_status TEXT NULL,
      section_name TEXT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (scan_id) REFERENCES scans(id)
    );

    CREATE TABLE IF NOT EXISTS forward_labels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NULL,
      stock_observation_id INTEGER UNIQUE,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      observation_date TEXT NOT NULL,
      forward_return_5d REAL NULL,
      forward_return_10d REAL NULL,
      forward_return_21d REAL NULL,
      forward_return_63d REAL NULL,
      max_gain_5d REAL NULL,
      max_gain_10d REAL NULL,
      max_gain_21d REAL NULL,
      max_gain_63d REAL NULL,
      max_drawdown_5d REAL NULL,
      max_drawdown_10d REAL NULL,
      max_drawdown_21d REAL NULL,
      max_drawdown_63d REAL NULL,
      days_to_peak_21d INTEGER NULL,
      days_to_peak_63d INTEGER NULL,
      days_to_failure INTEGER NULL,
      hit_25pct_flag INTEGER NULL,
      hit_50pct_flag INTEGER NULL,
      hit_100pct_flag INTEGER NULL,
      failed_minus25pct_flag INTEGER NULL,
      outperformed_qqq_21d INTEGER NULL,
      outperformed_qqq_63d INTEGER NULL,
      forward_return_vs_qqq_21d REAL NULL,
      forward_return_vs_qqq_63d REAL NULL,
      tradable_move_before_failure INTEGER NULL,
      sustained_breakout_flag INTEGER NULL,
      pump_and_dump_flag INTEGER NULL,
      gap_and_fade_label INTEGER NULL,
      outcome_status TEXT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NULL,
      FOREIGN KEY (scan_id) REFERENCES scans(id),
      FOREIGN KEY (stock_observation_id) REFERENCES stock_observations(id)
    );

    CREATE TABLE IF NOT EXISTS scoring_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NULL,
      stock_observation_id INTEGER NULL,
      ticker TEXT NOT NULL,
      date TEXT NOT NULL,
      total_score REAL NULL,
      volume_score REAL NULL,
      momentum_score REAL NULL,
      freshness_score REAL NULL,
      sec_relevance_score REAL NULL,
      confidence_score REAL NULL,
      price_strength_score REAL NULL,
      accumulation_score REAL NULL,
      volatility_structure_score REAL NULL,
      volatility_score REAL NULL,
      relative_strength_score REAL NULL,
      share_structure_score REAL NULL,
      fundamental_acceleration_score REAL NULL,
      fundamental_score REAL NULL,
      catalyst_quality_score REAL NULL,
      catalyst_score REAL NULL,
      dilution_risk_penalty REAL NULL,
      dilution_penalty REAL NULL,
      composite_experimental_score REAL NULL,
      price_strength_coverage_pct REAL NULL,
      accumulation_coverage_pct REAL NULL,
      volatility_structure_coverage_pct REAL NULL,
      relative_strength_coverage_pct REAL NULL,
      share_structure_coverage_pct REAL NULL,
      fundamental_acceleration_coverage_pct REAL NULL,
      catalyst_quality_coverage_pct REAL NULL,
      dilution_risk_coverage_pct REAL NULL,
      composite_experimental_coverage_pct REAL NULL,
      overall_score_coverage_pct REAL NULL,
      score_inputs_json TEXT NULL,
      score_components_json TEXT NULL,
      missing_inputs_json TEXT NULL,
      scoring_model_version TEXT NOT NULL DEFAULT 'current_v1',
      scoring_config_json TEXT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (scan_id) REFERENCES scans(id),
      FOREIGN KEY (stock_observation_id) REFERENCES stock_observations(id)
    );

    CREATE TABLE IF NOT EXISTS evidence_items (
      evidence_id TEXT PRIMARY KEY,
      scan_id INTEGER NULL,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      evidence_date TEXT NULL,
      source_type TEXT NULL,
      source_name TEXT NULL,
      title TEXT NULL,
      url TEXT NULL,
      author TEXT NULL,
      summary TEXT NULL,
      short_excerpt TEXT NULL,
      full_text_available INTEGER NULL,
      speaker TEXT NULL,
      quote_text TEXT NULL,
      ai_infrastructure_flag INTEGER NULL,
      data_center_flag INTEGER NULL,
      power_grid_flag INTEGER NULL,
      cooling_flag INTEGER NULL,
      semiconductor_flag INTEGER NULL,
      optical_networking_flag INTEGER NULL,
      pcb_electronics_flag INTEGER NULL,
      defense_flag INTEGER NULL,
      energy_infrastructure_flag INTEGER NULL,
      dilution_risk_flag INTEGER NULL,
      importance_score REAL NULL,
      sentiment_score REAL NULL,
      narrative_strength_score REAL NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (scan_id) REFERENCES scans(id)
    );

    CREATE TABLE IF NOT EXISTS catalyst_tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      evidence_id TEXT NULL,
      event_id TEXT NULL,
      ticker TEXT NOT NULL,
      tag TEXT NOT NULL,
      tag_strength REAL NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_stocks_ticker
      ON stocks(ticker);
    CREATE INDEX IF NOT EXISTS idx_stocks_last_seen_at
      ON stocks(last_seen_at);
    CREATE INDEX IF NOT EXISTS idx_daily_market_features_ticker_date
      ON daily_market_features(ticker, date);
    CREATE INDEX IF NOT EXISTS idx_daily_market_features_scan_id
      ON daily_market_features(scan_id);
    CREATE INDEX IF NOT EXISTS idx_daily_market_features_date
      ON daily_market_features(date);
    CREATE INDEX IF NOT EXISTS idx_daily_market_features_observation
      ON daily_market_features(stock_observation_id);
    CREATE INDEX IF NOT EXISTS idx_share_structure_features_ticker_date
      ON share_structure_features(ticker, date);
    CREATE INDEX IF NOT EXISTS idx_share_structure_features_scan_id
      ON share_structure_features(scan_id);
    CREATE INDEX IF NOT EXISTS idx_fundamental_features_ticker_quarter
      ON fundamental_features(ticker, quarter);
    CREATE INDEX IF NOT EXISTS idx_fundamental_features_ticker_date
      ON fundamental_features(ticker, date);
    CREATE INDEX IF NOT EXISTS idx_catalyst_events_ticker_event_date
      ON catalyst_events(ticker, event_date);
    CREATE INDEX IF NOT EXISTS idx_catalyst_events_event_type
      ON catalyst_events(event_type);
    CREATE INDEX IF NOT EXISTS idx_catalyst_events_source_type
      ON catalyst_events(source_type);
    CREATE INDEX IF NOT EXISTS idx_catalyst_events_scan_id
      ON catalyst_events(scan_id);
    CREATE INDEX IF NOT EXISTS idx_filing_features_ticker_filing_date
      ON filing_features(ticker, filing_date);
    CREATE INDEX IF NOT EXISTS idx_filing_features_filing_type
      ON filing_features(filing_type);
    CREATE INDEX IF NOT EXISTS idx_filing_features_scan_id
      ON filing_features(scan_id);
    CREATE INDEX IF NOT EXISTS idx_forward_labels_ticker_observation_date
      ON forward_labels(ticker, observation_date);
    CREATE INDEX IF NOT EXISTS idx_forward_labels_scan_id
      ON forward_labels(scan_id);
    CREATE INDEX IF NOT EXISTS idx_forward_labels_stock_observation_id
      ON forward_labels(stock_observation_id);
    CREATE INDEX IF NOT EXISTS idx_scoring_snapshots_ticker_date
      ON scoring_snapshots(ticker, date);
    CREATE INDEX IF NOT EXISTS idx_scoring_snapshots_scan_id
      ON scoring_snapshots(scan_id);
    CREATE INDEX IF NOT EXISTS idx_scoring_snapshots_model
      ON scoring_snapshots(scoring_model_version);
    CREATE INDEX IF NOT EXISTS idx_evidence_items_ticker_evidence_date
      ON evidence_items(ticker, evidence_date);
    CREATE INDEX IF NOT EXISTS idx_evidence_items_source_type
      ON evidence_items(source_type);
    CREATE INDEX IF NOT EXISTS idx_evidence_items_scan_id
      ON evidence_items(scan_id);
    CREATE INDEX IF NOT EXISTS idx_catalyst_tags_ticker_tag
      ON catalyst_tags(ticker, tag);
    CREATE INDEX IF NOT EXISTS idx_catalyst_tags_evidence_id
      ON catalyst_tags(evidence_id);
    CREATE INDEX IF NOT EXISTS idx_catalyst_tags_event_id
      ON catalyst_tags(event_id);
  `);
}

function columnExists(db, tableName, columnName) {
  return db.pragma(`table_info(${tableName})`).some((column) => column.name === columnName);
}

function addColumnIfMissing(db, tableName, columnName, definition) {
  if (!columnExists(db, tableName, columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

function tableExists(db, tableName) {
  return Boolean(db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table' AND name = ?
  `).get(tableName));
}

function cleanupDuplicateScoringSnapshots(db) {
  if (!tableExists(db, "scoring_snapshots")) {
    return;
  }

  const columns = db.pragma("table_info(scoring_snapshots)");
  const primaryKeyColumn = columns.find((column) => column.pk > 0);
  const keeperColumn = primaryKeyColumn?.name === "id" ? "id" : "rowid";
  db.exec(`
    DELETE FROM scoring_snapshots
    WHERE stock_observation_id IS NOT NULL
      AND scoring_model_version IS NOT NULL
      AND ${keeperColumn} NOT IN (
        SELECT MAX(${keeperColumn})
        FROM scoring_snapshots
        WHERE stock_observation_id IS NOT NULL
          AND scoring_model_version IS NOT NULL
        GROUP BY stock_observation_id, scoring_model_version
      )
  `);
}

function createCanonicalFilingFeaturesTable(db, tableName = "filing_features") {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${tableName} (
      filing_feature_id TEXT PRIMARY KEY,
      filing_id TEXT NULL,
      stock_observation_id TEXT NULL,
      scan_id INTEGER NULL,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      filing_date TEXT NULL,
      filing_type TEXT NULL,
      accession_number TEXT NULL,
      filing_url TEXT NULL,
      ai_mentions INTEGER NULL,
      data_center_mentions INTEGER NULL,
      backlog_mentions INTEGER NULL,
      customer_mentions INTEGER NULL,
      demand_acceleration_mentions INTEGER NULL,
      supply_constraint_mentions INTEGER NULL,
      capacity_expansion_mentions INTEGER NULL,
      dilution_mentions INTEGER NULL,
      atm_mentions INTEGER NULL,
      shelf_mentions INTEGER NULL,
      warrant_mentions INTEGER NULL,
      convertible_mentions INTEGER NULL,
      going_concern_mentions INTEGER NULL,
      financing_risk_score REAL NULL,
      optimism_score REAL NULL,
      caution_score REAL NULL,
      management_confidence_score REAL NULL,
      new_risk_factor_flag INTEGER NULL,
      ai_revenue_language_flag INTEGER NULL,
      named_customer_language_flag INTEGER NULL,
      backlog_growth_language_flag INTEGER NULL,
      financing_risk_flag INTEGER NULL,
      customer_concentration_flag INTEGER NULL,
      matched_keywords TEXT NULL,
      matched_sentence TEXT NULL,
      matched_keywords_json TEXT NULL,
      matched_excerpt TEXT NULL,
      raw_json TEXT NULL,
      extraction_status TEXT NULL,
      section_name TEXT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (scan_id) REFERENCES scans(id)
    );
  `);
}

function createFilingFeatureIndexes(db) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_filing_features_ticker_filing_date
      ON filing_features(ticker, filing_date);
    CREATE INDEX IF NOT EXISTS idx_filing_features_filing_type
      ON filing_features(filing_type);
    CREATE INDEX IF NOT EXISTS idx_filing_features_scan_id
      ON filing_features(scan_id);
    CREATE INDEX IF NOT EXISTS idx_filing_features_observation
      ON filing_features(stock_observation_id);
    CREATE INDEX IF NOT EXISTS idx_filing_features_status
      ON filing_features(extraction_status);
  `);
}

function migrateLegacyFilingFeaturesTable(db) {
  if (!tableExists(db, "filing_features")) {
    createCanonicalFilingFeaturesTable(db);
    createFilingFeatureIndexes(db);
    return;
  }

  const columns = db.pragma("table_info(filing_features)");
  const filingIdColumn = columns.find((column) => column.name === "filing_id");
  const hasFeatureId = columns.some((column) => column.name === "filing_feature_id");
  const filingIdIsPrimaryKey = Boolean(filingIdColumn?.pk);

  if (!filingIdIsPrimaryKey && hasFeatureId) {
    createFilingFeatureIndexes(db);
    return;
  }

  const backupName = `filing_features_legacy_${Date.now()}`;
  db.exec(`ALTER TABLE filing_features RENAME TO ${backupName}`);
  createCanonicalFilingFeaturesTable(db);

  const legacyColumns = new Set(db.pragma(`table_info(${backupName})`).map((column) => column.name));
  const valueFor = (column, fallback = "NULL") => legacyColumns.has(column) ? column : fallback;
  db.exec(`
    INSERT OR IGNORE INTO filing_features (
      filing_feature_id,
      filing_id,
      stock_observation_id,
      scan_id,
      stock_id,
      ticker,
      filing_date,
      filing_type,
      accession_number,
      filing_url,
      ai_mentions,
      data_center_mentions,
      backlog_mentions,
      customer_mentions,
      demand_acceleration_mentions,
      supply_constraint_mentions,
      capacity_expansion_mentions,
      dilution_mentions,
      atm_mentions,
      shelf_mentions,
      warrant_mentions,
      convertible_mentions,
      going_concern_mentions,
      financing_risk_score,
      optimism_score,
      caution_score,
      management_confidence_score,
      new_risk_factor_flag,
      ai_revenue_language_flag,
      named_customer_language_flag,
      backlog_growth_language_flag,
      financing_risk_flag,
      customer_concentration_flag,
      matched_keywords,
      matched_sentence,
      matched_keywords_json,
      matched_excerpt,
      raw_json,
      extraction_status,
      section_name,
      created_at
    )
    SELECT
      COALESCE(${valueFor("filing_feature_id")}, 'legacy_' || lower(hex(randomblob(16)))),
      ${valueFor("filing_id")},
      ${valueFor("stock_observation_id")},
      ${valueFor("scan_id")},
      ${valueFor("stock_id")},
      COALESCE(${valueFor("ticker")}, 'UNKNOWN'),
      ${valueFor("filing_date")},
      ${valueFor("filing_type")},
      ${valueFor("accession_number")},
      ${valueFor("filing_url")},
      ${valueFor("ai_mentions")},
      ${valueFor("data_center_mentions")},
      ${valueFor("backlog_mentions")},
      ${valueFor("customer_mentions")},
      ${valueFor("demand_acceleration_mentions")},
      ${valueFor("supply_constraint_mentions")},
      ${valueFor("capacity_expansion_mentions")},
      ${valueFor("dilution_mentions")},
      ${valueFor("atm_mentions")},
      ${valueFor("shelf_mentions")},
      ${valueFor("warrant_mentions")},
      ${valueFor("convertible_mentions")},
      ${valueFor("going_concern_mentions")},
      ${valueFor("financing_risk_score")},
      ${valueFor("optimism_score")},
      ${valueFor("caution_score")},
      ${valueFor("management_confidence_score")},
      ${valueFor("new_risk_factor_flag")},
      ${valueFor("ai_revenue_language_flag")},
      ${valueFor("named_customer_language_flag")},
      ${valueFor("backlog_growth_language_flag")},
      ${valueFor("financing_risk_flag")},
      ${valueFor("customer_concentration_flag")},
      ${valueFor("matched_keywords")},
      ${valueFor("matched_sentence")},
      COALESCE(${valueFor("matched_keywords_json")}, ${valueFor("matched_keywords")}),
      COALESCE(${valueFor("matched_excerpt")}, ${valueFor("matched_sentence")}),
      ${valueFor("raw_json")},
      COALESCE(${valueFor("extraction_status")}, 'metadata_only'),
      ${valueFor("section_name")},
      COALESCE(${valueFor("created_at")}, CURRENT_TIMESTAMP)
    FROM ${backupName}
  `);
  createFilingFeatureIndexes(db);
}

function runAdditiveMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stocks (
      stock_id TEXT PRIMARY KEY,
      ticker TEXT NOT NULL,
      company_name TEXT NULL,
      exchange TEXT NULL,
      sector TEXT NULL,
      industry TEXT NULL,
      first_seen_at TEXT NULL,
      last_seen_at TEXT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_stocks_ticker
      ON stocks(ticker);
    CREATE INDEX IF NOT EXISTS idx_stocks_last_seen_at
      ON stocks(last_seen_at);
  `);
  addColumnIfMissing(db, "scans", "trigger_source", "TEXT");
  addColumnIfMissing(db, "scans", "scan_version", "TEXT");
  addColumnIfMissing(db, "scans", "scan_type", "TEXT DEFAULT 'production'");
  addColumnIfMissing(db, "scans", "result_hash", "TEXT");
  addColumnIfMissing(db, "scans", "research_fingerprint", "TEXT");
  addColumnIfMissing(db, "scans", "qualified_survivor_count", "INTEGER");
  addColumnIfMissing(db, "scans", "dashboard_shown_count", "INTEGER");
  addColumnIfMissing(db, "scans", "total_universe_count", "INTEGER");
  addColumnIfMissing(db, "scans", "after_market_cap_count", "INTEGER");
  addColumnIfMissing(db, "scans", "after_momentum_count", "INTEGER");
  addColumnIfMissing(db, "scans", "after_volume_count", "INTEGER");
  addColumnIfMissing(db, "scans", "after_recency_count", "INTEGER");
  addColumnIfMissing(db, "scans", "config_snapshot_json", "TEXT");
  addColumnIfMissing(db, "scans", "filter_counts_json", "TEXT");
  addColumnIfMissing(db, "scans", "source_status_json", "TEXT");
  addColumnIfMissing(db, "scans", "degraded_sources_json", "TEXT");
  addColumnIfMissing(db, "scans", "error_summary_json", "TEXT");
  addColumnIfMissing(db, "scans", "raw_snapshot_paths_json", "TEXT");
  addColumnIfMissing(db, "stock_observations", "observation_date", "TEXT");
  addColumnIfMissing(db, "stock_observations", "observation_datetime", "TEXT");
  addColumnIfMissing(db, "stock_observations", "industry", "TEXT");
  addColumnIfMissing(db, "stock_observations", "matched_sector_category", "TEXT");
  addColumnIfMissing(db, "stock_observations", "sector_match_type", "TEXT");
  addColumnIfMissing(db, "stock_observations", "latest_volume", "REAL");
  addColumnIfMissing(db, "stock_observations", "avg_30d_volume", "REAL");
  addColumnIfMissing(db, "stock_observations", "move_start_date", "TEXT");
  addColumnIfMissing(db, "stock_observations", "move_age_calendar_days", "INTEGER");
  addColumnIfMissing(db, "stock_observations", "volume_score", "REAL");
  addColumnIfMissing(db, "stock_observations", "sector_relevance_score", "REAL");
  addColumnIfMissing(db, "stock_observations", "momentum_score", "REAL");
  addColumnIfMissing(db, "stock_observations", "freshness_score", "REAL");
  addColumnIfMissing(db, "stock_observations", "sec_relevance_score", "REAL");
  addColumnIfMissing(db, "stock_observations", "confidence_score", "REAL");
  addColumnIfMissing(db, "stock_observations", "source_universe", "TEXT");
  addColumnIfMissing(db, "stock_observations", "screener_profile", "TEXT");
  addColumnIfMissing(db, "stock_observations", "rank_in_scan", "INTEGER");
  addColumnIfMissing(db, "stock_observations", "displayed_on_dashboard", "INTEGER DEFAULT 0");
  addColumnIfMissing(db, "stock_observations", "source_confidence_json", "TEXT");
  addColumnIfMissing(db, "stock_observations", "degraded_source_notes", "TEXT");
  addColumnIfMissing(db, "stock_observations", "yahoo_snapshot_path", "TEXT");
  addColumnIfMissing(db, "stock_observations", "finviz_snapshot_path", "TEXT");
  addColumnIfMissing(db, "stock_observations", "alpha_vantage_snapshot_path", "TEXT");
  addColumnIfMissing(db, "stock_observations", "sec_snapshot_path", "TEXT");
  addColumnIfMissing(db, "stock_observations", "observation_tier", "TEXT");
  addColumnIfMissing(db, "stock_observations", "is_dashboard_qualified", "INTEGER DEFAULT 0");
  addColumnIfMissing(db, "stock_observations", "is_research_qualified", "INTEGER DEFAULT 0");
  addColumnIfMissing(db, "stock_observations", "is_near_miss", "INTEGER DEFAULT 0");
  addColumnIfMissing(db, "stock_observations", "failed_rules_json", "TEXT");
  addColumnIfMissing(db, "stock_observations", "passed_rules_json", "TEXT");
  addColumnIfMissing(db, "stock_observations", "near_miss_reason", "TEXT");
  addColumnIfMissing(db, "stock_observations", "research_supporting_signal_count", "INTEGER");
  addColumnIfMissing(db, "stock_observations", "avg_30d_dollar_volume", "REAL");
  addColumnIfMissing(db, "forward_labels", "outcome_status", "TEXT");
  addColumnIfMissing(db, "scoring_snapshots", "price_strength_score", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "accumulation_score", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "volatility_structure_score", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "relative_strength_score", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "share_structure_score", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "fundamental_acceleration_score", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "catalyst_quality_score", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "dilution_risk_penalty", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "composite_experimental_score", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "price_strength_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "accumulation_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "volatility_structure_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "relative_strength_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "share_structure_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "fundamental_acceleration_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "catalyst_quality_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "dilution_risk_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "composite_experimental_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "overall_score_coverage_pct", "REAL");
  addColumnIfMissing(db, "scoring_snapshots", "score_inputs_json", "TEXT");
  addColumnIfMissing(db, "scoring_snapshots", "score_components_json", "TEXT");
  addColumnIfMissing(db, "scoring_snapshots", "missing_inputs_json", "TEXT");
  addColumnIfMissing(db, "catalyst_events", "stock_observation_id", "INTEGER");
  addColumnIfMissing(db, "catalyst_events", "source", "TEXT");
  addColumnIfMissing(db, "catalyst_events", "source_url", "TEXT");
  addColumnIfMissing(db, "catalyst_events", "raw_json", "TEXT");
  migrateLegacyFilingFeaturesTable(db);
  addColumnIfMissing(db, "filing_features", "stock_observation_id", "TEXT");
  addColumnIfMissing(db, "filing_features", "matched_keywords_json", "TEXT");
  addColumnIfMissing(db, "filing_features", "matched_excerpt", "TEXT");
  addColumnIfMissing(db, "filing_features", "raw_json", "TEXT");
  addColumnIfMissing(db, "filing_features", "extraction_status", "TEXT");
  addColumnIfMissing(db, "filing_features", "filing_feature_id", "TEXT");
  createFilingFeatureIndexes(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS price_history_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stock_id TEXT NULL,
      ticker TEXT NOT NULL,
      date TEXT NOT NULL,
      open REAL NULL,
      high REAL NULL,
      low REAL NULL,
      close REAL NULL,
      adjusted_close REAL NULL,
      volume REAL NULL,
      source TEXT NOT NULL,
      scan_id INTEGER NULL,
      observation_id INTEGER NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(ticker, date, source),
      FOREIGN KEY (scan_id) REFERENCES scans(id),
      FOREIGN KEY (observation_id) REFERENCES stock_observations(id)
    );
    CREATE INDEX IF NOT EXISTS idx_scans_scan_type_timestamp
      ON scans(scan_type, timestamp, id);
    CREATE INDEX IF NOT EXISTS idx_scans_result_hash
      ON scans(result_hash);
    CREATE INDEX IF NOT EXISTS idx_scans_research_fingerprint
      ON scans(research_fingerprint);
    CREATE INDEX IF NOT EXISTS idx_price_history_snapshots_ticker_date
      ON price_history_snapshots(ticker, date);
    CREATE INDEX IF NOT EXISTS idx_price_history_snapshots_scan_id
      ON price_history_snapshots(scan_id);
    CREATE INDEX IF NOT EXISTS idx_price_history_snapshots_observation_id
      ON price_history_snapshots(observation_id);
    CREATE INDEX IF NOT EXISTS idx_catalyst_events_observation
      ON catalyst_events(stock_observation_id);
  `);
  cleanupDuplicateScoringSnapshots(db);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_scoring_snapshots_observation_model_unique
      ON scoring_snapshots(stock_observation_id, scoring_model_version)
      WHERE stock_observation_id IS NOT NULL
        AND scoring_model_version IS NOT NULL;
  `);
  createIndexIfColumnsExist(db, "stock_observations", "idx_stock_observations_observation_date", ["observation_date"]);
  createIndexIfColumnsExist(db, "daily_market_features", "idx_daily_market_features_cohort_observation", ["stock_observation_id"]);
  createIndexIfColumnsExist(db, "scoring_snapshots", "idx_scoring_snapshots_cohort_observation", ["stock_observation_id"]);
  createIndexIfColumnsExist(db, "catalyst_events", "idx_catalyst_events_cohort_observation", ["stock_observation_id"]);
  createIndexIfColumnsExist(db, "forward_labels", "idx_forward_labels_cohort_observation", ["stock_observation_id"]);
  db.prepare(`
    UPDATE scans
    SET scan_type = 'validation'
    WHERE (scan_type IS NULL OR scan_type = 'production')
      AND LOWER(COALESCE(trigger_source, '')) LIKE '%validation%'
  `).run();
  db.prepare(`
    UPDATE scans
    SET scan_type = 'test'
    WHERE (scan_type IS NULL OR scan_type = 'production')
      AND (
        LOWER(COALESCE(trigger_source, '')) LIKE '%test%'
        OR LOWER(COALESCE(trigger_source, '')) LIKE '%fixture%'
        OR LOWER(COALESCE(trigger_source, '')) LIKE '%smoke%'
      )
  `).run();
}

function connectDatabase(databasePath = DATABASE_PATH) {
  const db = openDatabase(databasePath);
  initializeDatabase(db);
  runAdditiveMigrations(db);
  return db;
}

function stringifyJson(value, fallback = null) {
  if (value === undefined) {
    return fallback;
  }
  return JSON.stringify(value ?? null);
}

function normalizeScanType(scanType = "production") {
  const normalized = String(scanType || "production").trim().toLowerCase();
  return ["production", "validation", "test"].includes(normalized) ? normalized : "production";
}

function insertScan(db, scan) {
  const result = db.prepare(`
    INSERT INTO scans (
      timestamp,
      trigger_source,
      scan_version,
      scan_type,
      result_hash,
      research_fingerprint,
      scan_settings_json,
      market_regime_placeholder,
      qualified_survivor_count,
      dashboard_shown_count,
      total_universe_count,
      after_market_cap_count,
      after_momentum_count,
      after_volume_count,
      after_recency_count,
      config_snapshot_json,
      filter_counts_json,
      source_status_json,
      degraded_sources_json,
      error_summary_json,
      raw_snapshot_paths_json
    )
    VALUES (
      @timestamp,
      @trigger_source,
      @scan_version,
      @scan_type,
      @result_hash,
      @research_fingerprint,
      @scan_settings_json,
      @market_regime_placeholder,
      @qualified_survivor_count,
      @dashboard_shown_count,
      @total_universe_count,
      @after_market_cap_count,
      @after_momentum_count,
      @after_volume_count,
      @after_recency_count,
      @config_snapshot_json,
      @filter_counts_json,
      @source_status_json,
      @degraded_sources_json,
      @error_summary_json,
      @raw_snapshot_paths_json
    )
  `).run({
    timestamp: scan.timestamp,
    trigger_source: scan.trigger_source || null,
    scan_version: scan.scan_version || null,
    scan_type: normalizeScanType(scan.scan_type),
    result_hash: scan.result_hash || null,
    research_fingerprint: scan.research_fingerprint || null,
    scan_settings_json: JSON.stringify(scan.scan_settings || {}),
    market_regime_placeholder: scan.market_regime_placeholder || null,
    qualified_survivor_count: scan.qualified_survivor_count ?? null,
    dashboard_shown_count: scan.dashboard_shown_count ?? null,
    total_universe_count: scan.total_universe_count ?? null,
    after_market_cap_count: scan.after_market_cap_count ?? null,
    after_momentum_count: scan.after_momentum_count ?? null,
    after_volume_count: scan.after_volume_count ?? null,
    after_recency_count: scan.after_recency_count ?? null,
    config_snapshot_json: stringifyJson(scan.config_snapshot, null),
    filter_counts_json: stringifyJson(scan.filter_counts, null),
    source_status_json: stringifyJson(scan.source_status, null),
    degraded_sources_json: stringifyJson(scan.degraded_sources, null),
    error_summary_json: stringifyJson(scan.error_summary, null),
    raw_snapshot_paths_json: stringifyJson(scan.raw_snapshot_paths, null)
  });

  return Number(result.lastInsertRowid);
}

function getLatestProductionScan(db) {
  return db.prepare(`
    SELECT id, timestamp, result_hash, research_fingerprint
    FROM scans
    WHERE (scan_type IS NULL OR scan_type = 'production')
    ORDER BY timestamp DESC, id DESC
    LIMIT 1
  `).get() || null;
}

function findConsecutiveDuplicateProductionScan(db, resultHash) {
  if (!resultHash) {
    return null;
  }

  const latestProductionScan = getLatestProductionScan(db);

  if (latestProductionScan?.result_hash && latestProductionScan.result_hash === resultHash) {
    return latestProductionScan;
  }

  return null;
}

function insertStockObservations(db, observations) {
  if (!observations.length) {
    return 0;
  }

  const insertObservation = db.prepare(`
    INSERT INTO stock_observations (
      scan_id,
      ticker,
      company_name,
      sector,
      industry,
      matched_sector_category,
      sector_match_type,
      market_cap,
      price,
      latest_volume,
      avg_30d_volume,
      volume_spike,
      five_day_gain_pct,
      move_start_date,
      move_age_calendar_days,
      recency_days,
      total_score,
      volume_score,
      sector_relevance_score,
      momentum_score,
      freshness_score,
      sec_relevance_score,
      confidence_score,
      score_breakdown_json,
      distance_to_52w_high_pct,
      source_universe,
      screener_profile,
      rank_in_scan,
      displayed_on_dashboard,
      source_confidence_json,
      degraded_source_notes,
      yahoo_snapshot_path,
      finviz_snapshot_path,
      alpha_vantage_snapshot_path,
      sec_snapshot_path,
      observation_tier,
      is_dashboard_qualified,
      is_research_qualified,
      is_near_miss,
      failed_rules_json,
      passed_rules_json,
      near_miss_reason,
      research_supporting_signal_count,
      avg_30d_dollar_volume,
      observation_date,
      observation_datetime,
      timestamp
    )
    VALUES (
      @scan_id,
      @ticker,
      @company_name,
      @sector,
      @industry,
      @matched_sector_category,
      @sector_match_type,
      @market_cap,
      @price,
      @latest_volume,
      @avg_30d_volume,
      @volume_spike,
      @five_day_gain_pct,
      @move_start_date,
      @move_age_calendar_days,
      @recency_days,
      @total_score,
      @volume_score,
      @sector_relevance_score,
      @momentum_score,
      @freshness_score,
      @sec_relevance_score,
      @confidence_score,
      @score_breakdown_json,
      @distance_to_52w_high_pct,
      @source_universe,
      @screener_profile,
      @rank_in_scan,
      @displayed_on_dashboard,
      @source_confidence_json,
      @degraded_source_notes,
      @yahoo_snapshot_path,
      @finviz_snapshot_path,
      @alpha_vantage_snapshot_path,
      @sec_snapshot_path,
      @observation_tier,
      @is_dashboard_qualified,
      @is_research_qualified,
      @is_near_miss,
      @failed_rules_json,
      @passed_rules_json,
      @near_miss_reason,
      @research_supporting_signal_count,
      @avg_30d_dollar_volume,
      @observation_date,
      @observation_datetime,
      @timestamp
    )
  `);

  const transaction = db.transaction((rows) => {
    rows.forEach((row) => insertObservation.run({
      observation_tier: null,
      is_dashboard_qualified: 0,
      is_research_qualified: 0,
      is_near_miss: 0,
      failed_rules_json: null,
      passed_rules_json: null,
      near_miss_reason: null,
      research_supporting_signal_count: null,
      avg_30d_dollar_volume: null,
      ...row
    }));
  });

  transaction(observations);
  return observations.length;
}

function insertScanRejections(db, rejections) {
  if (!rejections.length) {
    return 0;
  }

  const insertRejection = db.prepare(`
    INSERT INTO scan_rejections (
      scan_id,
      ticker,
      company_name,
      failed_gate_name,
      failed_reason,
      measured_value,
      required_threshold,
      timestamp
    )
    VALUES (
      @scan_id,
      @ticker,
      @company_name,
      @failed_gate_name,
      @failed_reason,
      @measured_value,
      @required_threshold,
      @timestamp
    )
  `);

  const transaction = db.transaction((rows) => {
    rows.forEach((row) => insertRejection.run(row));
  });

  transaction(rejections);
  return rejections.length;
}

function insertRows(db, tableName, columns, rows) {
  if (!rows.length) {
    return 0;
  }

  const columnList = columns.join(", ");
  const valueList = columns.map((column) => `@${column}`).join(", ");
  const insert = db.prepare(`
    INSERT INTO ${tableName} (${columnList})
    VALUES (${valueList})
  `);

  const transaction = db.transaction((items) => {
    items.forEach((row) => {
      const normalized = {};
      columns.forEach((column) => {
        normalized[column] = row[column] ?? null;
      });
      insert.run(normalized);
    });
  });

  transaction(rows);
  return rows.length;
}

const CATALYST_EVENT_COLUMNS = [
  "event_id",
  "scan_id",
  "stock_observation_id",
  "stock_id",
  "ticker",
  "event_date",
  "event_type",
  "source_type",
  "source",
  "source_name",
  "title",
  "source_url",
  "url",
  "summary",
  "short_excerpt",
  "named_customer_flag",
  "customer_name",
  "dollar_value_disclosed",
  "contract_value",
  "contract_duration",
  "government_contract_flag",
  "acquisition_flag",
  "partnership_flag",
  "capital_injection_flag",
  "product_launch_flag",
  "guidance_raise_flag",
  "capacity_expansion_flag",
  "ai_infrastructure_flag",
  "data_center_flag",
  "cooling_power_flag",
  "semiconductor_flag",
  "optical_networking_flag",
  "pcb_electronics_flag",
  "defense_flag",
  "energy_infrastructure_flag",
  "management_bullish_score",
  "catalyst_specificity_score",
  "narrative_strength_score",
  "source_quality_score",
  "business_evidence_score",
  "follow_through_return_5d",
  "follow_through_volume_5d",
  "raw_json"
];

const CATALYST_BOOLEAN_COLUMNS = new Set([
  "named_customer_flag",
  "dollar_value_disclosed",
  "government_contract_flag",
  "acquisition_flag",
  "partnership_flag",
  "capital_injection_flag",
  "product_launch_flag",
  "guidance_raise_flag",
  "capacity_expansion_flag",
  "ai_infrastructure_flag",
  "data_center_flag",
  "cooling_power_flag",
  "semiconductor_flag",
  "optical_networking_flag",
  "pcb_electronics_flag",
  "defense_flag",
  "energy_infrastructure_flag"
]);

function normalizeNullableBoolean(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (value === true || value === 1 || value === "1" || String(value).toLowerCase() === "true") {
    return 1;
  }
  if (value === false || value === 0 || value === "0" || String(value).toLowerCase() === "false") {
    return 0;
  }
  return null;
}

function normalizeCatalystEventType(eventType) {
  if (eventType === undefined || eventType === null || eventType === "") {
    return null;
  }
  const normalized = String(eventType).trim().toLowerCase();
  return CATALYST_EVENT_TYPE_SET.has(normalized) ? normalized : null;
}

function stringifyRawJson(value) {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value);
}

function normalizeCatalystLimit(limit) {
  const numeric = Number(limit);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return DEFAULT_CATALYST_EVENT_LIMIT;
  }
  return Math.min(Math.floor(numeric), MAX_CATALYST_EVENT_LIMIT);
}

function catalystMatchedTermSeed(rawJson) {
  if (!rawJson) {
    return null;
  }
  try {
    return JSON.parse(rawJson).matchedTerm ?? null;
  } catch {
    return null;
  }
}

function buildCatalystEventId(row) {
  const seed = [
    row.stock_observation_id,
    row.scan_id,
    row.ticker,
    row.event_date,
    row.event_type,
    row.source_type,
    row.source,
    row.source_url,
    catalystMatchedTermSeed(row.raw_json),
    row.raw_json,
    row.title,
    row.summary
  ].map((value) => value ?? "").join("|");
  return `cat_${createHash("sha256").update(seed).digest("hex").slice(0, 32)}`;
}

function resolveCatalystObservation(db, stockObservationId) {
  if (stockObservationId === undefined || stockObservationId === null || stockObservationId === "") {
    return null;
  }
  return db.prepare(`
    SELECT id, scan_id, ticker
    FROM stock_observations
    WHERE id = ?
  `).get(Number(stockObservationId)) || null;
}

function normalizeCatalystEvent(db, event) {
  const observation = resolveCatalystObservation(db, event.stock_observation_id ?? event.stockObservationId);
  const source = event.source ?? event.source_name ?? event.sourceName ?? null;
  const sourceUrl = event.source_url ?? event.sourceUrl ?? event.url ?? null;
  const rawJson = stringifyRawJson(event.raw_json ?? event.rawJson ?? null);
  const normalized = {};

  CATALYST_EVENT_COLUMNS.forEach((column) => {
    normalized[column] = event[column] ?? null;
  });

  normalized.scan_id = event.scan_id ?? event.scanId ?? observation?.scan_id ?? null;
  normalized.stock_observation_id = event.stock_observation_id ?? event.stockObservationId ?? observation?.id ?? null;
  normalized.stock_id = event.stock_id ?? event.stockId ?? null;
  normalized.ticker = String(event.ticker ?? observation?.ticker ?? "").trim().toUpperCase();
  if (!normalized.ticker) {
    return null;
  }
  normalized.event_date = event.event_date ?? event.eventDate ?? null;
  normalized.event_type = normalizeCatalystEventType(event.event_type ?? event.eventType);
  normalized.source_type = event.source_type ?? event.sourceType ?? null;
  normalized.source = source;
  normalized.source_name = event.source_name ?? event.sourceName ?? source;
  normalized.source_url = sourceUrl;
  normalized.url = event.url ?? sourceUrl;
  normalized.raw_json = rawJson;

  CATALYST_BOOLEAN_COLUMNS.forEach((column) => {
    normalized[column] = normalizeNullableBoolean(event[column]);
  });

  normalized.event_id = event.event_id ?? event.eventId ?? buildCatalystEventId(normalized);
  return normalized;
}

function insertCatalystEvents(db, events) {
  const rows = Array.isArray(events) ? events : [];
  if (!rows.length) {
    return 0;
  }

  const columnList = CATALYST_EVENT_COLUMNS.join(", ");
  const valueList = CATALYST_EVENT_COLUMNS.map((column) => `@${column}`).join(", ");
  const insert = db.prepare(`
    INSERT OR IGNORE INTO catalyst_events (${columnList})
    VALUES (${valueList})
  `);

  const transaction = db.transaction((items) => {
    let written = 0;
    items.forEach((event) => {
      const normalized = normalizeCatalystEvent(db, event || {});
      if (!normalized) {
        return;
      }
      written += insert.run(normalized).changes;
    });
    return written;
  });

  return transaction(rows);
}

const FILING_FEATURE_COLUMNS = [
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
  "created_at",
  "matched_keywords",
  "matched_sentence"
];

function buildFilingFeatureId(row) {
  const seed = [
    row.stock_observation_id ?? row.stockObservationId ?? "",
    row.filing_id ?? row.filingId ?? ""
  ].join("|");
  return `filefeat_${createHash("sha256").update(seed).digest("hex").slice(0, 32)}`;
}

function normalizeFilingFeature(row = {}) {
  const normalized = {};
  FILING_FEATURE_COLUMNS.forEach((column) => {
    normalized[column] = row[column] ?? null;
  });

  normalized.filing_id = row.filing_id ?? row.filingId ?? null;
  normalized.stock_observation_id = row.stock_observation_id ?? row.stockObservationId ?? null;
  normalized.scan_id = row.scan_id ?? row.scanId ?? null;
  normalized.stock_id = row.stock_id ?? row.stockId ?? null;
  normalized.ticker = String(row.ticker || "").trim().toUpperCase();
  normalized.created_at = row.created_at ?? row.createdAt ?? formatIsoTimestamp();
  normalized.filing_feature_id = row.filing_feature_id ?? row.filingFeatureId ?? buildFilingFeatureId(normalized);
  normalized.matched_keywords_json = stringifyRawJson(row.matched_keywords_json ?? row.matchedKeywordsJson ?? null);
  normalized.raw_json = stringifyRawJson(row.raw_json ?? row.rawJson ?? null);
  normalized.matched_keywords = stringifyRawJson(row.matched_keywords ?? row.matchedKeywords ?? null);
  normalized.matched_sentence = row.matched_sentence ?? row.matchedSentence ?? row.matched_excerpt ?? null;

  if (!normalized.ticker || !normalized.filing_id || !normalized.stock_observation_id) {
    return null;
  }

  return normalized;
}

function insertFilingFeatures(db, features) {
  const rows = Array.isArray(features) ? features : [];
  if (!rows.length) {
    return { attemptedRows: 0, insertedRows: 0 };
  }

  const columnList = FILING_FEATURE_COLUMNS.join(", ");
  const valueList = FILING_FEATURE_COLUMNS.map((column) => `@${column}`).join(", ");
  const insert = db.prepare(`
    INSERT OR IGNORE INTO filing_features (${columnList})
    VALUES (${valueList})
  `);

  const transaction = db.transaction((items) => {
    let insertedRows = 0;
    let attemptedRows = 0;
    items.forEach((feature) => {
      const normalized = normalizeFilingFeature(feature || {});
      if (!normalized) {
        return;
      }
      attemptedRows += 1;
      insertedRows += insert.run(normalized).changes;
    });
    return { attemptedRows, insertedRows };
  });

  return transaction(rows);
}

function listCatalystEvents(db, options = {}) {
  const filters = [];
  const params = {
    limit: normalizeCatalystLimit(options.limit)
  };

  if (options.ticker) {
    filters.push("ticker = @ticker");
    params.ticker = String(options.ticker).trim().toUpperCase();
  }
  if (options.scanId !== undefined && options.scanId !== null) {
    filters.push("scan_id = @scanId");
    params.scanId = Number(options.scanId);
  }
  if (options.stockObservationId !== undefined && options.stockObservationId !== null) {
    filters.push("stock_observation_id = @stockObservationId");
    params.stockObservationId = Number(options.stockObservationId);
  }
  if (options.eventType) {
    filters.push("event_type = @eventType");
    params.eventType = normalizeCatalystEventType(options.eventType);
  }

  const whereClause = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
  return db.prepare(`
    SELECT *
    FROM catalyst_events
    ${whereClause}
    ORDER BY event_date DESC, created_at DESC, event_id DESC
    LIMIT @limit
  `).all(params);
}

const DAILY_MARKET_FEATURE_COLUMNS = [
  "scan_id",
  "stock_observation_id",
  "stock_id",
  "ticker",
  "date",
  "open",
  "high",
  "low",
  "close",
  "volume",
  "dollar_volume",
  "market_cap",
  "float_shares",
  "shares_outstanding",
  "avg_volume_30d",
  "avg_volume_90d",
  "avg_dollar_volume_30d",
  "return_1d",
  "return_2d",
  "return_5d",
  "return_10d",
  "return_20d",
  "return_60d",
  "return_90d",
  "gap_pct",
  "intraday_range_pct",
  "close_location_value",
  "fade_from_high_pct",
  "dist_20d_high",
  "dist_50d_high",
  "dist_52w_high",
  "breakout_20d_flag",
  "breakout_50d_flag",
  "breakout_52w_flag",
  "days_since_breakout",
  "atr_14_pct",
  "atr_percentile_90d",
  "atr_percentile_252d",
  "inside_day_flag",
  "inside_day_count_10d",
  "range_compression_ratio",
  "bollinger_bandwidth",
  "realized_vol_20d",
  "realized_vol_60d",
  "rel_strength_vs_spy_5d",
  "rel_strength_vs_spy_20d",
  "rel_strength_vs_spy_60d",
  "rel_strength_vs_qqq_5d",
  "rel_strength_vs_qqq_20d",
  "rel_strength_vs_qqq_60d",
  "rel_strength_vs_sector_5d",
  "rel_strength_vs_sector_20d",
  "rel_strength_vs_sector_60d",
  "relative_strength_percentile",
  "outperform_days_20d",
  "volume_vs_30d",
  "volume_vs_90d",
  "volume_acceleration_5v20",
  "volume_acceleration_10v30",
  "up_volume_ratio_20d",
  "volume_float_ratio",
  "dollar_volume_marketcap",
  "high_volume_days_10d",
  "high_volume_days_20d",
  "accumulation_days_20d",
  "highest_volume_day_90d_flag"
];

const SCORING_SNAPSHOT_COLUMNS = [
  "scan_id",
  "stock_observation_id",
  "ticker",
  "date",
  "total_score",
  "volume_score",
  "momentum_score",
  "freshness_score",
  "sec_relevance_score",
  "confidence_score",
  "price_strength_score",
  "accumulation_score",
  "volatility_structure_score",
  "volatility_score",
  "relative_strength_score",
  "share_structure_score",
  "fundamental_acceleration_score",
  "fundamental_score",
  "catalyst_quality_score",
  "catalyst_score",
  "dilution_risk_penalty",
  "dilution_penalty",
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
  "missing_inputs_json",
  "scoring_model_version",
  "scoring_config_json"
];

const FORWARD_LABEL_COLUMNS = [
  "scan_id",
  "stock_observation_id",
  "stock_id",
  "ticker",
  "observation_date",
  "forward_return_5d",
  "forward_return_10d",
  "forward_return_21d",
  "forward_return_63d",
  "max_gain_5d",
  "max_gain_10d",
  "max_gain_21d",
  "max_gain_63d",
  "max_drawdown_5d",
  "max_drawdown_10d",
  "max_drawdown_21d",
  "max_drawdown_63d",
  "days_to_peak_21d",
  "days_to_peak_63d",
  "days_to_failure",
  "hit_25pct_flag",
  "hit_50pct_flag",
  "hit_100pct_flag",
  "failed_minus25pct_flag",
  "outperformed_qqq_21d",
  "outperformed_qqq_63d",
  "forward_return_vs_qqq_21d",
  "forward_return_vs_qqq_63d",
  "tradable_move_before_failure",
  "sustained_breakout_flag",
  "pump_and_dump_flag",
  "gap_and_fade_label",
  "outcome_status",
  "updated_at"
];

const PRICE_HISTORY_SNAPSHOT_COLUMNS = [
  "stock_id",
  "ticker",
  "date",
  "open",
  "high",
  "low",
  "close",
  "adjusted_close",
  "volume",
  "source",
  "scan_id",
  "observation_id"
];

function upsertPriceHistorySnapshots(db, rows) {
  if (!rows.length) {
    return 0;
  }

  const columnList = PRICE_HISTORY_SNAPSHOT_COLUMNS.join(", ");
  const valueList = PRICE_HISTORY_SNAPSHOT_COLUMNS.map((column) => `@${column}`).join(", ");
  const updateList = [
    "stock_id = COALESCE(excluded.stock_id, price_history_snapshots.stock_id)",
    "open = excluded.open",
    "high = excluded.high",
    "low = excluded.low",
    "close = excluded.close",
    "adjusted_close = COALESCE(excluded.adjusted_close, price_history_snapshots.adjusted_close)",
    "volume = excluded.volume",
    "scan_id = COALESCE(excluded.scan_id, price_history_snapshots.scan_id)",
    "observation_id = COALESCE(excluded.observation_id, price_history_snapshots.observation_id)"
  ].join(", ");
  const upsert = db.prepare(`
    INSERT INTO price_history_snapshots (${columnList})
    VALUES (${valueList})
    ON CONFLICT(ticker, date, source) DO UPDATE SET
      ${updateList}
  `);

  const transaction = db.transaction((items) => {
    let written = 0;
    items.forEach((row) => {
      const normalized = {};
      PRICE_HISTORY_SNAPSHOT_COLUMNS.forEach((column) => {
        normalized[column] = row[column] ?? null;
      });
      normalized.ticker = String(normalized.ticker || "").trim().toUpperCase();
      normalized.source = String(normalized.source || "yahoo").trim().toLowerCase();
      normalized.date = String(normalized.date || "").slice(0, 10);

      if (normalized.ticker && normalized.date && normalized.source) {
        upsert.run(normalized);
        written += 1;
      }
    });
    return written;
  });

  return transaction(rows);
}

function insertDailyMarketFeatures(db, rows) {
  if (!rows.length) {
    return 0;
  }

  const columnList = DAILY_MARKET_FEATURE_COLUMNS.join(", ");
  const valueList = DAILY_MARKET_FEATURE_COLUMNS.map((column) => `@${column}`).join(", ");
  const insert = db.prepare(`
    INSERT INTO daily_market_features (${columnList})
    VALUES (${valueList})
  `);
  const deleteForObservation = db.prepare(`
    DELETE FROM daily_market_features
    WHERE stock_observation_id = ?
  `);

  const transaction = db.transaction((items) => {
    const observationIds = Array.from(new Set(items
      .map((row) => row.stock_observation_id)
      .filter((id) => id !== null && id !== undefined)));
    observationIds.forEach((id) => deleteForObservation.run(id));

    items.forEach((row) => {
      const normalized = {};
      DAILY_MARKET_FEATURE_COLUMNS.forEach((column) => {
        normalized[column] = row[column] ?? null;
      });
      insert.run(normalized);
    });
  });

  transaction(rows);
  return rows.length;
}

function insertScoringSnapshots(db, rows) {
  if (!rows.length) {
    return 0;
  }

  const columnList = SCORING_SNAPSHOT_COLUMNS.join(", ");
  const valueList = SCORING_SNAPSHOT_COLUMNS.map((column) => `@${column}`).join(", ");
  const updateList = SCORING_SNAPSHOT_COLUMNS
    .filter((column) => column !== "stock_observation_id" && column !== "scoring_model_version")
    .map((column) => `${column} = excluded.${column}`)
    .join(", ");
  const upsert = db.prepare(`
    INSERT INTO scoring_snapshots (${columnList})
    VALUES (${valueList})
    ON CONFLICT(stock_observation_id, scoring_model_version)
    WHERE stock_observation_id IS NOT NULL
      AND scoring_model_version IS NOT NULL
    DO UPDATE SET
      ${updateList}
  `);

  const transaction = db.transaction((items) => {
    items.forEach((row) => {
      const normalized = {};
      SCORING_SNAPSHOT_COLUMNS.forEach((column) => {
        normalized[column] = row[column] ?? null;
      });
      upsert.run(normalized);
    });
  });

  transaction(rows);
  return rows.length;
}

function upsertForwardLabels(db, labels) {
  if (!labels.length) {
    return 0;
  }

  const columnList = FORWARD_LABEL_COLUMNS.join(", ");
  const valueList = FORWARD_LABEL_COLUMNS.map((column) => `@${column}`).join(", ");
  const updateList = FORWARD_LABEL_COLUMNS
    .filter((column) => column !== "stock_observation_id")
    .map((column) => `${column} = excluded.${column}`)
    .join(", ");
  const upsert = db.prepare(`
    INSERT INTO forward_labels (${columnList})
    VALUES (${valueList})
    ON CONFLICT(stock_observation_id) DO UPDATE SET
      ${updateList}
  `);

  const transaction = db.transaction((items) => {
    items.forEach((row) => {
      const normalized = {};
      FORWARD_LABEL_COLUMNS.forEach((column) => {
        normalized[column] = row[column] ?? null;
      });
      upsert.run(normalized);
    });
  });

  transaction(labels);
  return labels.length;
}

function listObservationRowsForScan(db, scanId) {
  return db.prepare(`
    SELECT *
    FROM stock_observations
    WHERE scan_id = ?
    ORDER BY id ASC
  `).all(scanId);
}

function getObservationsNeedingOutcomeUpdate(db, options = {}) {
  const limit = options.limit || 200;
  const refreshIntervalHours = options.refreshIntervalHours || OUTCOME_REFRESH_INTERVAL_HOURS;
  const cutoff = formatIsoTimestamp(new Date(Date.now() - refreshIntervalHours * 3_600_000));

  return db.prepare(`
    SELECT
      observation.id,
      observation.scan_id,
      observation.ticker,
      observation.price,
      observation.observation_date,
      observation.observation_datetime,
      outcome.outcome_last_updated
    FROM stock_observations observation
    LEFT JOIN future_outcomes outcome
      ON outcome.observation_id = observation.id
    LEFT JOIN forward_labels label
      ON label.stock_observation_id = observation.id
    WHERE outcome.outcome_last_updated IS NULL
      OR outcome.outcome_last_updated < @cutoff
      OR label.stock_observation_id IS NULL
      OR label.updated_at IS NULL
      OR label.updated_at < @cutoff
      OR (
        label.outcome_status = 'partial'
        AND label.forward_return_21d IS NULL
        AND (
          label.max_gain_21d IS NOT NULL
          OR label.max_drawdown_21d IS NOT NULL
        )
      )
      OR (
        label.outcome_status = 'pending'
        AND (
          label.forward_return_5d IS NOT NULL
          OR label.forward_return_10d IS NOT NULL
          OR label.forward_return_21d IS NOT NULL
          OR label.forward_return_63d IS NOT NULL
          OR label.max_gain_21d IS NOT NULL
          OR label.max_gain_63d IS NOT NULL
          OR label.max_drawdown_21d IS NOT NULL
          OR label.max_drawdown_63d IS NOT NULL
          OR label.days_to_peak_63d IS NOT NULL
          OR label.days_to_failure IS NOT NULL
          OR label.hit_25pct_flag IS NOT NULL
          OR label.hit_50pct_flag IS NOT NULL
          OR label.hit_100pct_flag IS NOT NULL
          OR label.failed_minus25pct_flag IS NOT NULL
          OR label.outperformed_qqq_21d IS NOT NULL
          OR label.tradable_move_before_failure IS NOT NULL
          OR label.sustained_breakout_flag IS NOT NULL
          OR label.pump_and_dump_flag IS NOT NULL
        )
      )
    ORDER BY observation.observation_datetime ASC
    LIMIT @limit
  `).all({ cutoff, limit });
}

function upsertFutureOutcome(db, outcome) {
  db.prepare(`
    INSERT INTO future_outcomes (
      observation_id,
      ticker,
      return_1w,
      return_1m,
      return_3m,
      max_future_gain_pct,
      max_drawdown_pct,
      outcome_last_updated
    )
    VALUES (
      @observation_id,
      @ticker,
      @return_1w,
      @return_1m,
      @return_3m,
      @max_future_gain_pct,
      @max_drawdown_pct,
      @outcome_last_updated
    )
    ON CONFLICT(observation_id) DO UPDATE SET
      ticker = excluded.ticker,
      return_1w = COALESCE(excluded.return_1w, future_outcomes.return_1w),
      return_1m = COALESCE(excluded.return_1m, future_outcomes.return_1m),
      return_3m = COALESCE(excluded.return_3m, future_outcomes.return_3m),
      max_future_gain_pct = COALESCE(excluded.max_future_gain_pct, future_outcomes.max_future_gain_pct),
      max_drawdown_pct = COALESCE(excluded.max_drawdown_pct, future_outcomes.max_drawdown_pct),
      outcome_last_updated = excluded.outcome_last_updated
  `).run(outcome);

}

function listScans(db, options = {}) {
  const limit = Math.min(Number(options.limit || 50), 250);
  return db.prepare(`
    SELECT
      id,
      timestamp,
      trigger_source,
      scan_version,
      qualified_survivor_count,
      dashboard_shown_count,
      total_universe_count,
      source_status_json,
      filter_counts_json
    FROM scans
    ORDER BY timestamp DESC, id DESC
    LIMIT @limit
  `).all({ limit });
}

function getScanById(db, scanId) {
  return db.prepare(`
    SELECT *
    FROM scans
    WHERE id = ?
  `).get(scanId);
}

function listScanObservations(db, scanId) {
  const ctes = buildResearchObservationJoins(db);
  return db.prepare(`
    ${ctes}
    SELECT
      observation.*,
      outcome.return_1w,
      outcome.return_1m,
      outcome.return_3m,
      outcome.max_future_gain_pct,
      outcome.max_drawdown_pct,
      outcome.outcome_last_updated,
      daily.volume_vs_30d,
      daily.return_20d,
      daily.rel_strength_vs_qqq_20d,
      daily.close_location_value,
      daily.atr_14_pct,
      COALESCE(share.float_shares, daily.float_shares) AS float_shares,
      scoring.v1_composite_score,
      COALESCE(catalyst.catalyst_count, 0) AS catalyst_count,
      COALESCE(filing.filing_feature_count, 0) AS filing_feature_count
    FROM stock_observations observation
    LEFT JOIN future_outcomes outcome
      ON outcome.observation_id = observation.id
    LEFT JOIN daily_feature daily
      ON daily.observation_id = observation.id
    LEFT JOIN scoring_snapshot scoring
      ON scoring.observation_id = observation.id
    LEFT JOIN share_structure share
      ON share.observation_id = observation.id
    LEFT JOIN catalyst_counts catalyst
      ON catalyst.observation_id = observation.id
    LEFT JOIN filing_counts filing
      ON filing.observation_id = observation.id
    WHERE observation.scan_id = ?
    ORDER BY observation.rank_in_scan ASC, observation.total_score DESC
  `).all(scanId);
}

function getTickerHistory(db, ticker) {
  return db.prepare(`
    SELECT
      observation.*,
      scan.timestamp AS scan_timestamp,
      scan.trigger_source,
      COALESCE(scan.scan_type, 'production') AS scan_type,
      outcome.return_1w,
      outcome.return_1m,
      outcome.return_3m,
      outcome.max_future_gain_pct,
      outcome.max_drawdown_pct,
      outcome.outcome_last_updated
    FROM stock_observations observation
    JOIN scans scan
      ON scan.id = observation.scan_id
    LEFT JOIN future_outcomes outcome
      ON outcome.observation_id = observation.id
    WHERE observation.ticker = @ticker
      AND (scan.scan_type IS NULL OR scan.scan_type = 'production')
    ORDER BY observation.observation_datetime DESC
  `).all({ ticker: String(ticker || "").toUpperCase() });
}

function normalizeTickerInput(ticker) {
  return String(ticker || "").trim().toUpperCase();
}

function getTableRowsForTicker(db, tableName, ticker, options = {}) {
  if (!tableExists(db, tableName)) {
    return [];
  }

  const columns = getTableColumnSet(db, tableName);
  if (!columns.has("ticker")) {
    return [];
  }

  const orderColumns = (options.orderColumns || []).filter((column) => columns.has(column));
  const orderClause = orderColumns.length
    ? `ORDER BY ${orderColumns.map((column) => `${column} ASC`).join(", ")}`
    : "";
  const limitClause = options.limit ? "LIMIT @limit" : "";

  return db.prepare(`
    SELECT *
    FROM ${tableName}
    WHERE ticker = @ticker
    ${orderClause}
    ${limitClause}
  `).all({
    ticker,
    limit: options.limit || undefined
  });
}

function addCalendarDays(dateValue, days) {
  const date = new Date(`${dateValue}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getPriceHistorySnapshotsForTicker(db, ticker, observations) {
  if (!tableExists(db, "price_history_snapshots")) {
    return [];
  }

  const columns = getTableColumnSet(db, "price_history_snapshots");
  if (!columns.has("ticker") || !columns.has("date")) {
    return [];
  }

  const observationDates = observations
    .map((row) => row.observation_date || row.observation_datetime || row.timestamp)
    .filter(Boolean)
    .map((value) => String(value).slice(0, 10))
    .sort();
  if (!observationDates.length) {
    return getTableRowsForTicker(db, "price_history_snapshots", ticker, {
      orderColumns: ["date", "id"]
    });
  }

  const windowStart = addCalendarDays(observationDates[0], -90);
  const windowEnd = addCalendarDays(observationDates[observationDates.length - 1], 90);
  if (!windowStart || !windowEnd) {
    return getTableRowsForTicker(db, "price_history_snapshots", ticker, {
      orderColumns: ["date", "id"]
    });
  }

  return db.prepare(`
    SELECT *
    FROM price_history_snapshots
    WHERE ticker = @ticker
      AND date >= @windowStart
      AND date <= @windowEnd
    ORDER BY date ASC, ${columns.has("id") ? "id ASC" : "rowid ASC"}
  `).all({ ticker, windowStart, windowEnd });
}

function getFiniteNumericValues(rows, key) {
  return rows
    .map((row) => row?.[key])
    .filter((value) => value !== null && value !== undefined && value !== "")
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
}

function maxFinite(rows, key) {
  const values = rows
    ? getFiniteNumericValues(rows, key)
    : [];
  return values.length ? Math.max(...values) : null;
}

function minFinite(rows, key) {
  const values = rows
    ? getFiniteNumericValues(rows, key)
    : [];
  return values.length ? Math.min(...values) : null;
}

function buildTickerSummary({
  observations,
  dailyMarketFeatures,
  scoringSnapshots,
  forwardLabels,
  catalystEvents,
  filingFeatures,
  priceHistorySnapshots
}) {
  const orderedObservations = [...observations].sort((left, right) => {
    const leftDate = left.observation_date || left.observation_datetime || left.timestamp || "";
    const rightDate = right.observation_date || right.observation_datetime || right.timestamp || "";
    return String(leftDate).localeCompare(String(rightDate));
  });
  const firstObservation = orderedObservations[0] || null;
  const latestObservation = orderedObservations[orderedObservations.length - 1] || null;
  const highestV1CompositeScore = maxFinite(scoringSnapshots, "composite_experimental_score");
  const displayScoreFallback = highestV1CompositeScore === null
    ? maxFinite(observations, "total_score")
    : null;

  return {
    firstSeenDate: firstObservation?.observation_date || firstObservation?.observation_datetime || null,
    latestSeenDate: latestObservation?.observation_date || latestObservation?.observation_datetime || null,
    appearances: observations.length,
    isSingleAppearance: observations.length === 1,
    bestMaxGain63d: maxFinite(forwardLabels, "max_gain_63d"),
    worstMaxDrawdown63d: minFinite(forwardLabels, "max_drawdown_63d"),
    highestV1CompositeScore,
    displayScoreFallback,
    displayScoreFallbackLabel: displayScoreFallback === null ? null : "Fallback scanner total_score; no v1 composite score available",
    catalystCount: catalystEvents.length,
    filingFeatureCount: filingFeatures.length,
    priceHistoryRowCount: priceHistorySnapshots.length,
    dailyMarketFeatureRowCount: dailyMarketFeatures.length,
    scoringSnapshotRowCount: scoringSnapshots.length,
    forwardLabelRowCount: forwardLabels.length
  };
}

function listRejections(db, options = {}) {
  const limit = Math.min(Number(options.limit || 200), 1000);
  const scanId = options.scanId ? Number(options.scanId) : null;
  if (scanId) {
    return db.prepare(`
      SELECT *
      FROM scan_rejections
      WHERE scan_id = @scanId
      ORDER BY id DESC
      LIMIT @limit
    `).all({ scanId, limit });
  }

  return db.prepare(`
    SELECT *
    FROM scan_rejections
    ORDER BY id DESC
    LIMIT @limit
  `).all({ limit });
}

function listOutcomes(db, options = {}) {
  const limit = Math.min(Number(options.limit || 200), 1000);
  return db.prepare(`
    SELECT
      outcome.*,
      observation.observation_datetime,
      observation.total_score,
      observation.rank_in_scan
    FROM future_outcomes outcome
    LEFT JOIN stock_observations observation
      ON observation.id = outcome.observation_id
    ORDER BY outcome.outcome_last_updated DESC
    LIMIT @limit
  `).all({ limit });
}

function countTableRows(db, tableName, whereClause = "") {
  if (!tableExists(db, tableName)) {
    return 0;
  }
  return db.prepare(`SELECT COUNT(*) AS count FROM ${tableName} ${whereClause}`).get().count;
}

function getDebugDbStats(db, databasePath = DATABASE_PATH) {
  const latestScan = db.prepare(`
    SELECT timestamp
    FROM scans
    ORDER BY timestamp DESC, id DESC
    LIMIT 1
  `).get();

  return {
    scans_count: countTableRows(db, "scans"),
    stock_observations_count: countTableRows(db, "stock_observations"),
    future_outcomes_count: countTableRows(db, "future_outcomes"),
    price_history_snapshots_count: countTableRows(db, "price_history_snapshots"),
    daily_market_features_count: countTableRows(db, "daily_market_features"),
    forward_labels_count: countTableRows(db, "forward_labels"),
    scoring_snapshots_count: countTableRows(db, "scoring_snapshots"),
    latest_scan_timestamp: latestScan?.timestamp || null,
    database_path: databasePath
  };
}

function listResearchScans(db, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit || 50), 1), 250);
  const includeNonProduction = options.includeNonProduction === true || String(options.include_non_production) === "true";
  const whereClause = includeNonProduction ? "" : "WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')";
  return db.prepare(`
    SELECT
      scan.id,
      scan.timestamp,
      scan.trigger_source,
      scan.scan_version,
      COALESCE(scan.scan_type, 'production') AS scan_type,
      scan.result_hash,
      scan.total_universe_count,
      scan.qualified_survivor_count,
      scan.dashboard_shown_count,
      COUNT(observation.id) AS observations_count,
      AVG(observation.total_score) AS average_score
    FROM scans scan
    LEFT JOIN stock_observations observation
      ON observation.scan_id = scan.id
    ${whereClause}
    GROUP BY scan.id
    ORDER BY scan.timestamp DESC, scan.id DESC
    LIMIT @limit
  `).all({ limit });
}

const RESEARCH_OBSERVATION_SORTS = {
  observation_datetime: "observation.observation_datetime",
  ticker: "observation.ticker",
  company: "observation.company_name",
  total_score: "observation.total_score",
  v1_composite_score: "scoring.v1_composite_score",
  volume_spike: "observation.volume_spike",
  volume_vs_30d: "daily.volume_vs_30d",
  volume_vs_90d: "daily.volume_vs_90d",
  five_day_gain_pct: "observation.five_day_gain_pct",
  return_5d: "daily.return_5d",
  return_20d: "daily.return_20d",
  rel_strength_vs_qqq_20d: "daily.rel_strength_vs_qqq_20d",
  close_location_value: "daily.close_location_value",
  atr_14_pct: "daily.atr_14_pct",
  range_compression_ratio: "daily.range_compression_ratio",
  float_shares: "COALESCE(share.float_shares, daily.float_shares)",
  short_interest_pct_float: "share.short_interest_pct_float",
  catalyst_count: "COALESCE(catalyst.catalyst_count, 0)",
  filing_feature_count: "COALESCE(filing.filing_feature_count, 0)",
  market_cap: "observation.market_cap",
  price: "observation.price",
  move_age_calendar_days: "observation.move_age_calendar_days",
  distance_to_52w_high_pct: "observation.distance_to_52w_high_pct",
  return_1w: "outcome.return_1w",
  return_1m: "outcome.return_1m",
  return_3m: "outcome.return_3m",
  max_future_gain_pct: "outcome.max_future_gain_pct",
  max_drawdown_pct: "outcome.max_drawdown_pct"
};

function normalizeResearchLimit(value, defaultLimit = 100, maxLimit = 500) {
  if (value === null || value === undefined || value === "") {
    return defaultLimit;
  }
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return defaultLimit;
  }
  return Math.min(Math.floor(numericValue), maxLimit);
}

function normalizeResearchOffset(value) {
  if (value === null || value === undefined || value === "") {
    return 0;
  }
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue < 0) {
    return 0;
  }
  return Math.floor(numericValue);
}

function getTableColumnSet(db, tableName) {
  if (!tableExists(db, tableName)) {
    return new Set();
  }
  return new Set(db.pragma(`table_info(${tableName})`).map((column) => column.name));
}

function columnExpression(columns, alias, columnName) {
  return columns.has(columnName) ? `${alias}.${columnName}` : "NULL";
}

function aggregateExpression(columns, alias, columnName, aggregate = "AVG") {
  return columns.has(columnName) ? `${aggregate}(${alias}.${columnName})` : "NULL";
}

function createIndexIfColumnsExist(db, tableName, indexName, columns) {
  if (!tableExists(db, tableName)) {
    return;
  }
  const availableColumns = getTableColumnSet(db, tableName);
  if (!columns.every((column) => availableColumns.has(column))) {
    return;
  }
  db.exec(`CREATE INDEX IF NOT EXISTS ${indexName} ON ${tableName}(${columns.join(", ")})`);
}

const COHORT_MARKET_CAP_BUCKETS = Object.freeze([
  "all",
  "micro",
  "small",
  "mid",
  "under_300m",
  "300m_1b",
  "1b_3b",
  "over_3b"
]);

const COHORT_FLOAT_BUCKETS = Object.freeze([
  "all",
  "under_20m",
  "20m_50m",
  "50m_100m",
  "over_100m",
  "unknown"
]);

const COHORT_HORIZONS = Object.freeze(["21d", "63d"]);
const COHORT_WINNER_THRESHOLDS = Object.freeze([25, 50, 100]);
const COHORT_LOSER_MODES = Object.freeze(["below_winner_threshold", "failed_minus25pct"]);

function cohortMetric({
  key,
  label,
  category,
  source,
  column = key,
  type = "numeric",
  aggregation = "median",
  higherIsBetter = null,
  formatHint = type,
  description = ""
}) {
  return {
    key,
    label,
    category,
    source,
    column,
    type,
    aggregation,
    higherIsBetter,
    formatHint,
    description
  };
}

const COHORT_METRIC_REGISTRY = Object.freeze([
  cohortMetric({ key: "return_20d", label: "20D Return", category: "Price / Momentum", source: "daily", type: "percent", higherIsBetter: true, description: "Historical 20-day return at observation time." }),
  cohortMetric({ key: "return_60d", label: "60D Return", category: "Price / Momentum", source: "daily", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "gap_pct", label: "Gap %", category: "Price / Momentum", source: "daily", type: "percent", higherIsBetter: null }),
  cohortMetric({ key: "fade_from_high_pct", label: "Fade From High %", category: "Price / Momentum", source: "daily", type: "percent", higherIsBetter: false }),
  cohortMetric({ key: "close_location_value", label: "Close Location Value", category: "Price / Momentum", source: "daily", type: "numeric", higherIsBetter: true }),

  cohortMetric({ key: "rel_strength_vs_qqq_20d", label: "Relative Strength vs QQQ 20D", category: "Relative Strength", source: "daily", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "rel_strength_vs_spy_20d", label: "Relative Strength vs SPY 20D", category: "Relative Strength", source: "daily", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "rel_strength_vs_sector_20d", label: "Relative Strength vs Sector 20D", category: "Relative Strength", source: "daily", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "outperform_days_20d", label: "Outperform Days 20D", category: "Relative Strength", source: "daily", type: "count", higherIsBetter: true }),

  cohortMetric({ key: "volume_vs_30d", label: "Volume vs 30D", category: "Volume / Accumulation", source: "daily", type: "numeric", formatHint: "multiplier", higherIsBetter: true }),
  cohortMetric({ key: "volume_vs_90d", label: "Volume vs 90D", category: "Volume / Accumulation", source: "daily", type: "numeric", formatHint: "multiplier", higherIsBetter: true }),
  cohortMetric({ key: "dollar_volume", label: "Dollar Volume", category: "Volume / Accumulation", source: "daily", type: "numeric", formatHint: "currency_compact", higherIsBetter: true }),
  cohortMetric({ key: "volume_acceleration_5v20", label: "Volume Acceleration 5v20", category: "Volume / Accumulation", source: "daily", type: "numeric", higherIsBetter: true }),
  cohortMetric({ key: "high_volume_days_20d", label: "High Volume Days 20D", category: "Volume / Accumulation", source: "daily", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "accumulation_days_20d", label: "Accumulation Days 20D", category: "Volume / Accumulation", source: "daily", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "up_volume_ratio_20d", label: "Up Volume Ratio 20D", category: "Volume / Accumulation", source: "daily", type: "rate", higherIsBetter: true }),
  cohortMetric({ key: "volume_float_ratio", label: "Volume / Float Ratio", category: "Volume / Accumulation", source: "daily", type: "rate", higherIsBetter: true }),

  cohortMetric({ key: "atr_14_pct", label: "ATR 14 %", category: "Volatility / Compression", source: "daily", type: "percent", higherIsBetter: null }),
  cohortMetric({ key: "atr_percentile_252d", label: "ATR Percentile 252D", category: "Volatility / Compression", source: "daily", type: "percent", higherIsBetter: null }),
  cohortMetric({ key: "range_compression_ratio", label: "Range Compression Ratio", category: "Volatility / Compression", source: "daily", type: "numeric", higherIsBetter: false }),
  cohortMetric({ key: "realized_vol_20d", label: "Realized Vol 20D", category: "Volatility / Compression", source: "daily", type: "percent", higherIsBetter: null }),
  cohortMetric({ key: "bollinger_bandwidth", label: "Bollinger Bandwidth", category: "Volatility / Compression", source: "daily", type: "numeric", higherIsBetter: false }),
  cohortMetric({ key: "inside_day_flag", label: "Inside Day Rate", category: "Volatility / Compression", source: "daily", type: "boolean_rate", aggregation: "rate", higherIsBetter: null }),

  cohortMetric({ key: "float_shares", label: "Float Shares", category: "Share Structure / Liquidity", source: "derived", column: "float_shares", type: "numeric", formatHint: "compact", higherIsBetter: false }),
  cohortMetric({ key: "shares_outstanding", label: "Shares Outstanding", category: "Share Structure / Liquidity", source: "derived", column: "shares_outstanding", type: "numeric", formatHint: "compact", higherIsBetter: false }),
  cohortMetric({ key: "short_interest_pct_float", label: "Short Interest % Float", category: "Share Structure / Liquidity", source: "share", type: "percent", higherIsBetter: null }),
  cohortMetric({ key: "days_to_cover", label: "Days To Cover", category: "Share Structure / Liquidity", source: "share", type: "numeric", higherIsBetter: null }),
  cohortMetric({ key: "float_turnover_20d", label: "Float Turnover 20D", category: "Share Structure / Liquidity", source: "share", type: "rate", higherIsBetter: true }),
  cohortMetric({ key: "dollar_volume_marketcap", label: "Dollar Volume / Market Cap", category: "Share Structure / Liquidity", source: "daily", type: "rate", higherIsBetter: true }),

  cohortMetric({ key: "recent_offering_flag", label: "Recent Offering Rate", category: "Dilution / Financing Risk", source: "share", type: "boolean_rate", aggregation: "rate", higherIsBetter: false }),
  cohortMetric({ key: "atm_program_flag", label: "ATM Program Rate", category: "Dilution / Financing Risk", source: "share", type: "boolean_rate", aggregation: "rate", higherIsBetter: false }),
  cohortMetric({ key: "shelf_registration_flag", label: "Shelf Registration Rate", category: "Dilution / Financing Risk", source: "share", type: "boolean_rate", aggregation: "rate", higherIsBetter: false }),
  cohortMetric({ key: "dilution_mentions", label: "Dilution Mentions", category: "Dilution / Financing Risk", source: "filing", type: "count", higherIsBetter: false }),
  cohortMetric({ key: "going_concern_mentions", label: "Going Concern Mentions", category: "Dilution / Financing Risk", source: "filing", type: "count", higherIsBetter: false }),
  cohortMetric({ key: "financing_risk_score", label: "Financing Risk Score", category: "Dilution / Financing Risk", source: "filing", type: "score", higherIsBetter: false }),

  cohortMetric({ key: "catalyst_specificity_score", label: "Catalyst Specificity Score", category: "Catalysts / Filing Language", source: "catalyst", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "narrative_strength_score", label: "Narrative Strength Score", category: "Catalysts / Filing Language", source: "catalyst", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "catalyst_count", label: "Catalyst Count", category: "Catalysts / Filing Language", source: "catalyst", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "named_customer_flag", label: "Named Customer Rate", category: "Catalysts / Filing Language", source: "catalyst", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),
  cohortMetric({ key: "dollar_value_disclosed", label: "Dollar Value Disclosed Rate", category: "Catalysts / Filing Language", source: "catalyst", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),
  cohortMetric({ key: "government_contract_flag", label: "Government Contract Rate", category: "Catalysts / Filing Language", source: "catalyst", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),
  cohortMetric({ key: "capacity_expansion_flag", label: "Capacity Expansion Rate", category: "Catalysts / Filing Language", source: "catalyst", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),
  cohortMetric({ key: "ai_infrastructure_flag", label: "AI Infrastructure Rate", category: "Catalysts / Filing Language", source: "catalyst", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),
  cohortMetric({ key: "data_center_flag", label: "Data Center Rate", category: "Catalysts / Filing Language", source: "catalyst", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),

  cohortMetric({ key: "ai_mentions", label: "AI Mentions", category: "Catalysts / Filing Language", source: "filing", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "data_center_mentions", label: "Data Center Mentions", category: "Catalysts / Filing Language", source: "filing", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "backlog_mentions", label: "Backlog Mentions", category: "Catalysts / Filing Language", source: "filing", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "customer_mentions", label: "Customer Mentions", category: "Catalysts / Filing Language", source: "filing", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "demand_acceleration_mentions", label: "Demand Acceleration Mentions", category: "Catalysts / Filing Language", source: "filing", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "supply_constraint_mentions", label: "Supply Constraint Mentions", category: "Catalysts / Filing Language", source: "filing", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "capacity_expansion_mentions", label: "Capacity Expansion Mentions", category: "Catalysts / Filing Language", source: "filing", type: "count", higherIsBetter: true }),
  cohortMetric({ key: "ai_revenue_language_flag", label: "AI Revenue Language Rate", category: "Catalysts / Filing Language", source: "filing", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),
  cohortMetric({ key: "named_customer_language_flag", label: "Named Customer Language Rate", category: "Catalysts / Filing Language", source: "filing", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),
  cohortMetric({ key: "backlog_growth_language_flag", label: "Backlog Growth Language Rate", category: "Catalysts / Filing Language", source: "filing", type: "boolean_rate", aggregation: "rate", higherIsBetter: true }),

  cohortMetric({ key: "composite_experimental_score", label: "Composite Experimental Score", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "composite_experimental_coverage_pct", label: "Composite Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "price_strength_score", label: "Price Strength Score", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "accumulation_score", label: "Accumulation Score", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "volatility_structure_score", label: "Volatility Structure Score", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "relative_strength_score", label: "Relative Strength Score", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "share_structure_score", label: "Share Structure Score", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "fundamental_acceleration_score", label: "Fundamental Acceleration Score", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "catalyst_quality_score", label: "Catalyst Quality Score", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: true }),
  cohortMetric({ key: "dilution_risk_penalty", label: "Dilution Risk Penalty", category: "V1 Experimental Scoring", source: "scoring", type: "score", higherIsBetter: false }),
  cohortMetric({ key: "price_strength_coverage_pct", label: "Price Strength Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "accumulation_coverage_pct", label: "Accumulation Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "volatility_structure_coverage_pct", label: "Volatility Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "relative_strength_coverage_pct", label: "Relative Strength Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "share_structure_coverage_pct", label: "Share Structure Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "fundamental_acceleration_coverage_pct", label: "Fundamental Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "catalyst_quality_coverage_pct", label: "Catalyst Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true }),
  cohortMetric({ key: "dilution_risk_coverage_pct", label: "Dilution Risk Coverage %", category: "V1 Experimental Scoring", source: "scoring", type: "percent", higherIsBetter: true })
]);

function listCohortMetricRegistry() {
  return COHORT_METRIC_REGISTRY.map((metric) => ({ ...metric }));
}

function getAvailableCohortColumns(db) {
  return {
    observation: getTableColumnSet(db, "stock_observations"),
    forward: getTableColumnSet(db, "forward_labels"),
    daily: getTableColumnSet(db, "daily_market_features"),
    share: getTableColumnSet(db, "share_structure_features"),
    scoring: getTableColumnSet(db, "scoring_snapshots"),
    catalyst: getTableColumnSet(db, "catalyst_events"),
    filing: getTableColumnSet(db, "filing_features")
  };
}

function safeNumericValue(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function safeMedian(values) {
  const numericValues = values.map(safeNumericValue).filter((value) => value !== null).sort((left, right) => left - right);
  if (!numericValues.length) {
    return null;
  }
  const middle = Math.floor(numericValues.length / 2);
  return numericValues.length % 2
    ? numericValues[middle]
    : (numericValues[middle - 1] + numericValues[middle]) / 2;
}

function safeAverage(values) {
  const numericValues = values.map(safeNumericValue).filter((value) => value !== null);
  if (!numericValues.length) {
    return null;
  }
  return numericValues.reduce((sum, value) => sum + value, 0) / numericValues.length;
}

function safeBooleanRate(values) {
  const booleanValues = values
    .map((value) => {
      if (value === null || value === undefined || value === "") return null;
      if (value === true || value === 1 || value === "1") return 1;
      if (value === false || value === 0 || value === "0") return 0;
      const numeric = Number(value);
      return Number.isFinite(numeric) ? (numeric !== 0 ? 1 : 0) : null;
    })
    .filter((value) => value !== null);
  if (!booleanValues.length) {
    return { rate: null, trueCount: 0, nonNullCount: 0 };
  }
  const trueCount = booleanValues.reduce((sum, value) => sum + value, 0);
  return {
    rate: trueCount / booleanValues.length,
    trueCount,
    nonNullCount: booleanValues.length
  };
}

function normalizeCohortParams(params = {}) {
  const horizon = COHORT_HORIZONS.includes(String(params.horizon)) ? String(params.horizon) : "63d";
  const threshold = Number(params.winnerThresholdPct);
  const winnerThresholdPct = COHORT_WINNER_THRESHOLDS.includes(threshold) ? threshold : 50;
  const loserMode = COHORT_LOSER_MODES.includes(String(params.loserMode)) ? String(params.loserMode) : "below_winner_threshold";
  const marketCapBucket = COHORT_MARKET_CAP_BUCKETS.includes(String(params.marketCapBucket || "all"))
    ? String(params.marketCapBucket || "all")
    : "all";
  const floatBucket = COHORT_FLOAT_BUCKETS.includes(String(params.floatBucket || "all"))
    ? String(params.floatBucket || "all")
    : "all";
  const minCohortSize = Math.max(1, Math.min(100, Math.trunc(Number(params.minCohortSize) || 3)));
  const includeRows = params.includeRows === true || String(params.includeRows).toLowerCase() === "true";
  const limitRows = Math.max(1, Math.min(10_000, Math.trunc(Number(params.limitRows) || 5_000)));
  const catalystType = String(params.catalystType || "all").trim() || "all";
  return {
    horizon,
    winnerThresholdPct,
    loserMode,
    marketCapBucket,
    floatBucket,
    catalystType,
    minCohortSize,
    includeRows,
    limitRows
  };
}

function getMetricAvailability(metric, columns) {
  if (metric.source === "derived") {
    return (
      columns.daily.has(metric.column) ||
      columns.share.has(metric.column) ||
      columns.observation.has(metric.column)
    );
  }
  if (metric.source === "catalyst" && metric.key === "catalyst_count") {
    return tableColumnSetHasAny(columns.catalyst);
  }
  return Boolean(columns[metric.source]?.has(metric.column));
}

function tableColumnSetHasAny(columnSet) {
  return columnSet instanceof Set && columnSet.size > 0;
}

function getMarketCapBucket(value) {
  const marketCap = safeNumericValue(value);
  if (marketCap === null) return "unknown";
  if (marketCap < 300_000_000) return "under_300m";
  if (marketCap < 1_000_000_000) return "300m_1b";
  if (marketCap < 3_000_000_000) return "1b_3b";
  return "over_3b";
}

function matchesMarketCapBucket(value, bucket) {
  if (!bucket || bucket === "all") return true;
  const marketCap = safeNumericValue(value);
  if (marketCap === null) return false;
  if (bucket === "micro") return marketCap < 300_000_000;
  if (bucket === "small") return marketCap >= 300_000_000 && marketCap < 2_000_000_000;
  if (bucket === "mid") return marketCap >= 2_000_000_000 && marketCap < 10_000_000_000;
  if (bucket === "under_300m") return marketCap < 300_000_000;
  if (bucket === "300m_1b") return marketCap >= 300_000_000 && marketCap < 1_000_000_000;
  if (bucket === "1b_3b") return marketCap >= 1_000_000_000 && marketCap < 3_000_000_000;
  if (bucket === "over_3b") return marketCap >= 3_000_000_000;
  return true;
}

function matchesFloatBucket(value, bucket) {
  if (!bucket || bucket === "all") return true;
  const floatShares = safeNumericValue(value);
  if (bucket === "unknown") return floatShares === null;
  if (floatShares === null) return false;
  if (bucket === "under_20m") return floatShares < 20_000_000;
  if (bucket === "20m_50m") return floatShares >= 20_000_000 && floatShares < 50_000_000;
  if (bucket === "50m_100m") return floatShares >= 50_000_000 && floatShares < 100_000_000;
  if (bucket === "over_100m") return floatShares >= 100_000_000;
  return true;
}

const FORWARD_CONVENTION_COLUMNS = Object.freeze([
  "max_gain_5d",
  "max_gain_10d",
  "max_gain_21d",
  "max_gain_63d",
  "forward_return_5d",
  "forward_return_10d",
  "forward_return_21d",
  "forward_return_63d"
]);

function detectForwardLabelConvention(rows, thresholdPct, warnings) {
  const numericValues = rows
    .flatMap((row) => FORWARD_CONVENTION_COLUMNS.map((column) => safeNumericValue(row[column])))
    .filter((value) => value !== null);
  const meaningfulValues = numericValues.filter((value) => Math.abs(value) > 0);
  const wholeMagnitudeValues = meaningfulValues.filter((value) => Math.abs(value) > 2);
  const thresholdMagnitudeValues = meaningfulValues.filter((value) => [25, 50, 100].includes(Math.abs(value)));
  const fractionMagnitudeValues = meaningfulValues.filter((value) => Math.abs(value) <= 1.5);
  const decimalFractionValues = meaningfulValues.filter((value) => Math.abs(value) > 0 && Math.abs(value) < 1 && !Number.isInteger(value));

  if (!numericValues.length) {
    pushWarning(warnings, "Forward label threshold convention could not be detected; defaulting to whole-percent.", {
      thresholdConvention: "whole_percent",
      thresholdConventionConfidence: "low"
    });
    return {
      convention: "whole_percent",
      thresholdValue: thresholdPct,
      confidence: "low",
      note: "No completed forward label gain or return values were available; defaulting to whole-percent thresholds."
    };
  }

  if (wholeMagnitudeValues.length || thresholdMagnitudeValues.length) {
    const hasFractionSignals = decimalFractionValues.length > 0;
    if (hasFractionSignals) {
      pushWarning(warnings, "Forward label values contain both whole-percent and fractional signals; using whole-percent thresholds.", {
        thresholdConvention: "whole_percent",
        thresholdConventionConfidence: "medium",
        wholePercentSignals: wholeMagnitudeValues.length + thresholdMagnitudeValues.length,
        fractionSignals: decimalFractionValues.length
      });
    }
    return {
      convention: "whole_percent",
      thresholdValue: thresholdPct,
      confidence: hasFractionSignals ? "medium" : "high",
      note: "Forward gains appear stored as whole percentages."
    };
  }

  const hasEnoughValues = numericValues.length >= 4 && meaningfulValues.length >= 3;
  const mostlyFractionSized = meaningfulValues.length > 0 && fractionMagnitudeValues.length / meaningfulValues.length >= 0.75;
  const hasDecimalFractionEvidence = decimalFractionValues.length > 0;

  if (hasEnoughValues && mostlyFractionSized && hasDecimalFractionEvidence) {
    return {
      convention: "fraction",
      thresholdValue: thresholdPct / 100,
      confidence: "high",
      note: "Forward gains appear stored as fractions."
    };
  }

  pushWarning(warnings, "Forward label threshold convention is ambiguous; defaulting to whole-percent.", {
    thresholdConvention: "whole_percent",
    thresholdConventionConfidence: "low",
    sampledValueCount: numericValues.length,
    nonZeroValueCount: meaningfulValues.length
  });
  return {
    convention: "whole_percent",
    thresholdValue: thresholdPct,
    confidence: "low",
    note: "Forward label values were ambiguous; defaulting to whole-percent thresholds."
  };
}

function buildCohortJoinConditions(columns, alias, options = {}) {
  const conditions = [];
  const observationIdColumn = options.observationIdColumn || "stock_observation_id";
  const dateColumn = options.dateColumn || "date";
  if (columns.has(observationIdColumn)) {
    const cast = options.castObservationIdToText ? "CAST" : null;
    conditions.push(cast
      ? `CAST(${alias}.${observationIdColumn} AS TEXT) = CAST(observation.id AS TEXT)`
      : `${alias}.${observationIdColumn} = observation.id`);
  }
  if (columns.has("scan_id") && columns.has("ticker") && columns.has(dateColumn)) {
    const unlinked = columns.has(observationIdColumn) ? `${alias}.${observationIdColumn} IS NULL AND` : "";
    conditions.push(`(
      ${unlinked}
      ${alias}.scan_id = observation.scan_id
      AND ${alias}.ticker = observation.ticker
      AND ${alias}.${dateColumn} = observation.observation_date
    )`);
  }
  return conditions;
}

function buildOneRowFeatureCte({ cteName, rankedName, tableName, alias, columns, selectedColumns, joinConditions, orderDateColumn = "date" }) {
  const selectColumns = selectedColumns.map((column) => `${columnExpression(columns, alias, column)} AS ${column}`).join(",\n        ");
  const nullColumns = selectedColumns.map((column) => `NULL AS ${column}`).join(",\n        ");
  if (!joinConditions.length) {
    return `
    ${cteName} AS (
      SELECT
        NULL AS observation_id,
        ${nullColumns}
      WHERE 0
    )`;
  }
  return `
    ${rankedName} AS (
      SELECT
        observation.id AS observation_id,
        ${selectColumns},
        ROW_NUMBER() OVER (
          PARTITION BY observation.id
          ORDER BY
            CASE WHEN ${columns.has("stock_observation_id") ? `${alias}.stock_observation_id = observation.id` : "0"} THEN 0 ELSE 1 END,
            ${columns.has(orderDateColumn) ? `${alias}.${orderDateColumn} DESC,` : ""}
            ${columns.has("id") ? `${alias}.id` : `${alias}.rowid`} DESC
        ) AS row_number
      FROM stock_observations observation
      JOIN ${tableName} ${alias}
        ON (${joinConditions.join(" OR ")})
    ),
    ${cteName} AS (
      SELECT *
      FROM ${rankedName}
      WHERE row_number = 1
    )`;
}

function buildCohortComparisonCtes(columns) {
  const dailyColumns = [...new Set(COHORT_METRIC_REGISTRY.filter((metric) => metric.source === "daily").map((metric) => metric.column).concat(["float_shares", "shares_outstanding"]))];
  const shareColumns = [...new Set(COHORT_METRIC_REGISTRY.filter((metric) => metric.source === "share").map((metric) => metric.column).concat(["float_shares", "shares_outstanding"]))];
  const scoringColumns = [...new Set(COHORT_METRIC_REGISTRY.filter((metric) => metric.source === "scoring").map((metric) => metric.column))];
  const catalystColumns = [...new Set(COHORT_METRIC_REGISTRY.filter((metric) => metric.source === "catalyst" && metric.key !== "catalyst_count").map((metric) => metric.column))];
  const filingColumns = [...new Set(COHORT_METRIC_REGISTRY.filter((metric) => metric.source === "filing").map((metric) => metric.column))];

  const dailyCte = buildOneRowFeatureCte({
    cteName: "cohort_daily",
    rankedName: "cohort_daily_ranked",
    tableName: "daily_market_features",
    alias: "daily_row",
    columns: columns.daily,
    selectedColumns: dailyColumns,
    joinConditions: buildCohortJoinConditions(columns.daily, "daily_row")
  });

  const shareJoinConditions = [];
  if (columns.share.has("ticker")) {
    const scanFallback = columns.share.has("scan_id") ? "AND share_row.scan_id = observation.scan_id" : "";
    const dateEligibility = columns.share.has("date")
      ? "AND share_row.date <= observation.observation_date"
      : scanFallback;
    shareJoinConditions.push(`share_row.ticker = observation.ticker ${dateEligibility}`);
  }
  const shareCte = buildOneRowFeatureCte({
    cteName: "cohort_share",
    rankedName: "cohort_share_ranked",
    tableName: "share_structure_features",
    alias: "share_row",
    columns: columns.share,
    selectedColumns: shareColumns,
    joinConditions: shareJoinConditions
  });

  const scoringCte = buildOneRowFeatureCte({
    cteName: "cohort_scoring",
    rankedName: "cohort_scoring_ranked",
    tableName: "scoring_snapshots",
    alias: "scoring_row",
    columns: columns.scoring,
    selectedColumns: scoringColumns,
    joinConditions: buildCohortJoinConditions(columns.scoring, "scoring_row")
  });

  const forwardJoinConditions = buildCohortJoinConditions(columns.forward, "label", {
    dateColumn: "observation_date"
  });
  const forwardCte = forwardJoinConditions.length ? `
    cohort_forward_ranked AS (
      SELECT
        observation.id AS observation_id,
        ${columnExpression(columns.forward, "label", "forward_return_5d")} AS forward_return_5d,
        ${columnExpression(columns.forward, "label", "forward_return_10d")} AS forward_return_10d,
        ${columnExpression(columns.forward, "label", "forward_return_21d")} AS forward_return_21d,
        ${columnExpression(columns.forward, "label", "forward_return_63d")} AS forward_return_63d,
        ${columnExpression(columns.forward, "label", "max_gain_5d")} AS max_gain_5d,
        ${columnExpression(columns.forward, "label", "max_gain_10d")} AS max_gain_10d,
        ${columnExpression(columns.forward, "label", "max_gain_21d")} AS max_gain_21d,
        ${columnExpression(columns.forward, "label", "max_gain_63d")} AS max_gain_63d,
        ${columnExpression(columns.forward, "label", "failed_minus25pct_flag")} AS failed_minus25pct_flag,
        ${columnExpression(columns.forward, "label", "outcome_status")} AS outcome_status,
        ROW_NUMBER() OVER (
          PARTITION BY observation.id
          ORDER BY
            CASE WHEN ${columns.forward.has("stock_observation_id") ? "label.stock_observation_id = observation.id" : "0"} THEN 0 ELSE 1 END,
            ${columns.forward.has("updated_at") ? "label.updated_at DESC," : ""}
            ${columns.forward.has("id") ? "label.id" : "label.rowid"} DESC
        ) AS row_number
      FROM stock_observations observation
      JOIN forward_labels label
        ON (${forwardJoinConditions.join(" OR ")})
    ),
    cohort_forward AS (
      SELECT *
      FROM cohort_forward_ranked
      WHERE row_number = 1
    )` : `
    cohort_forward AS (
      SELECT
        NULL AS observation_id,
        NULL AS forward_return_5d,
        NULL AS forward_return_10d,
        NULL AS forward_return_21d,
        NULL AS forward_return_63d,
        NULL AS max_gain_5d,
        NULL AS max_gain_10d,
        NULL AS max_gain_21d,
        NULL AS max_gain_63d,
        NULL AS failed_minus25pct_flag,
        NULL AS outcome_status
      WHERE 0
    )`;

  const catalystJoinConditions = [];
  if (columns.catalyst.has("stock_observation_id")) {
    catalystJoinConditions.push("event.stock_observation_id = observation.id");
  }
  if (columns.catalyst.has("scan_id") && columns.catalyst.has("ticker")) {
    const unlinked = columns.catalyst.has("stock_observation_id") ? "event.stock_observation_id IS NULL AND" : "";
    catalystJoinConditions.push(`(${unlinked} event.scan_id = observation.scan_id AND event.ticker = observation.ticker)`);
  }
  const catalystSelects = catalystColumns.map((column) => {
    const metric = COHORT_METRIC_REGISTRY.find((item) => item.source === "catalyst" && item.column === column);
    const aggregate = metric?.type === "boolean_rate" ? "MAX" : "AVG";
    return `${aggregateExpression(columns.catalyst, "event", column, aggregate)} AS ${column}`;
  });
  const catalystCte = catalystJoinConditions.length ? `
    cohort_catalyst AS (
      SELECT
        observation.id AS observation_id,
        COUNT(DISTINCT ${columns.catalyst.has("event_id") ? "event.event_id" : "event.rowid"}) AS catalyst_count,
        ${columns.catalyst.has("event_type") ? "GROUP_CONCAT(DISTINCT event.event_type)" : "NULL"} AS catalyst_types,
        ${catalystSelects.join(",\n        ")}
      FROM stock_observations observation
      JOIN catalyst_events event
        ON (${catalystJoinConditions.join(" OR ")})
      GROUP BY observation.id
    )` : `
    cohort_catalyst AS (
      SELECT
        NULL AS observation_id,
        0 AS catalyst_count,
        NULL AS catalyst_types,
        ${catalystColumns.map((column) => `NULL AS ${column}`).join(",\n        ")}
      WHERE 0
    )`;

  const filingJoinConditions = buildCohortJoinConditions(columns.filing, "filing_row", {
    dateColumn: "filing_date",
    castObservationIdToText: true
  });
  if (columns.filing.has("scan_id") && columns.filing.has("ticker")) {
    filingJoinConditions.push(`(
      ${columns.filing.has("stock_observation_id") ? "filing_row.stock_observation_id IS NULL AND" : ""}
      filing_row.scan_id = observation.scan_id
      AND filing_row.ticker = observation.ticker
    )`);
  }
  const filingSelects = filingColumns.map((column) => {
    const metric = COHORT_METRIC_REGISTRY.find((item) => item.source === "filing" && item.column === column);
    const aggregate = metric?.type === "boolean_rate" ? "MAX" : "AVG";
    return `${aggregateExpression(columns.filing, "filing_row", column, aggregate)} AS ${column}`;
  });
  const filingCte = filingJoinConditions.length ? `
    cohort_filing AS (
      SELECT
        observation.id AS observation_id,
        COUNT(DISTINCT ${columns.filing.has("filing_feature_id") ? "filing_row.filing_feature_id" : "filing_row.rowid"}) AS filing_feature_count,
        ${filingSelects.join(",\n        ")}
      FROM stock_observations observation
      JOIN filing_features filing_row
        ON (${filingJoinConditions.join(" OR ")})
      GROUP BY observation.id
    )` : `
    cohort_filing AS (
      SELECT
        NULL AS observation_id,
        0 AS filing_feature_count,
        ${filingColumns.map((column) => `NULL AS ${column}`).join(",\n        ")}
      WHERE 0
    )`;

  return `
    WITH
    ${dailyCte},
    ${shareCte},
    ${scoringCte},
    ${forwardCte},
    ${catalystCte},
    ${filingCte}
  `;
}

function buildCohortSelectList() {
  const metricSelections = COHORT_METRIC_REGISTRY.map((metric) => {
    if (metric.source === "daily") return `daily.${metric.column} AS ${metric.key}`;
    if (metric.source === "share") return `share.${metric.column} AS ${metric.key}`;
    if (metric.source === "scoring") return `scoring.${metric.column} AS ${metric.key}`;
    if (metric.source === "catalyst") return `COALESCE(catalyst.${metric.column}, ${metric.key === "catalyst_count" ? "0" : "NULL"}) AS ${metric.key}`;
    if (metric.source === "filing") return `filing.${metric.column} AS ${metric.key}`;
    if (metric.key === "float_shares") return "COALESCE(share.float_shares, daily.float_shares) AS float_shares";
    if (metric.key === "shares_outstanding") return "COALESCE(share.shares_outstanding, daily.shares_outstanding) AS shares_outstanding";
    return `NULL AS ${metric.key}`;
  });

  return [
    "observation.id AS observation_id",
    "observation.scan_id",
    "observation.ticker",
    "observation.company_name",
    "observation.observation_date",
    "observation.market_cap",
    "label.forward_return_5d",
    "label.forward_return_10d",
    "label.forward_return_21d",
    "label.forward_return_63d",
    "label.max_gain_5d",
    "label.max_gain_10d",
    "label.max_gain_21d",
    "label.max_gain_63d",
    "label.failed_minus25pct_flag",
    "label.outcome_status",
    "catalyst.catalyst_types",
    "COALESCE(catalyst.catalyst_count, 0) AS catalyst_count_filter",
    ...metricSelections
  ].join(",\n      ");
}

function getAvailableCatalystTypes(db) {
  if (!tableExists(db, "catalyst_events") || !columnExists(db, "catalyst_events", "event_type")) {
    return ["all"];
  }
  const types = db.prepare(`
    SELECT DISTINCT event_type
    FROM catalyst_events
    WHERE event_type IS NOT NULL AND TRIM(event_type) <> ''
    ORDER BY event_type ASC
  `).all().map((row) => row.event_type);
  return ["all", ...types];
}

function buildMetricStats(rows, metric, cohortKey) {
  const values = rows.map((row) => row[metric.key]);
  const numericValues = values.map(safeNumericValue).filter((value) => value !== null);
  if (metric.type === "boolean_rate" || metric.aggregation === "rate") {
    const rate = safeBooleanRate(values);
    return {
      count: rate.nonNullCount,
      median: rate.rate,
      average: rate.rate,
      min: numericValues.length ? Math.min(...numericValues) : null,
      max: numericValues.length ? Math.max(...numericValues) : null,
      trueCount: rate.trueCount,
      nonNullCount: rate.nonNullCount,
      cohort: cohortKey
    };
  }
  return {
    count: numericValues.length,
    median: safeMedian(values),
    average: safeAverage(values),
    min: numericValues.length ? Math.min(...numericValues) : null,
    max: numericValues.length ? Math.max(...numericValues) : null,
    cohort: cohortKey
  };
}

function buildMetricResult(metric, availability, winners, losers, minCohortSize) {
  const winner = buildMetricStats(winners, metric, "winner");
  const loser = buildMetricStats(losers, metric, "loser");
  const difference = winner.median !== null && loser.median !== null ? winner.median - loser.median : null;
  const differencePct = difference !== null && loser.median !== null && loser.median !== 0
    ? difference / Math.abs(loser.median)
    : null;
  const hasLowSample = winner.count < minCohortSize || loser.count < minCohortSize;
  const available = Boolean(availability && winner.count > 0 && loser.count > 0);
  let note = "";
  if (!availability) {
    note = "Column unavailable or optional source table is missing.";
  } else if (!available) {
    note = "Column available, but one cohort has no non-null values.";
  } else if (hasLowSample) {
    note = "Low sample size for this metric.";
  }
  return {
    ...metric,
    winner,
    loser,
    difference,
    differencePct,
    available,
    hasLowSample,
    note
  };
}

function buildCohortCharts(metrics, minCohortSize) {
  const topMedianDifferences = metrics
    .filter((metric) => metric.available && !metric.hasLowSample && metric.winner.count >= minCohortSize && metric.loser.count >= minCohortSize)
    .filter((metric) => metric.winner.median !== null && metric.loser.median !== null && metric.type !== "boolean_rate")
    .sort((left, right) => Math.abs(right.difference || 0) - Math.abs(left.difference || 0))
    .slice(0, 8)
    .map((metric) => ({
      key: metric.key,
      label: metric.label,
      category: metric.category,
      type: metric.type,
      winnerMedian: metric.winner.median,
      loserMedian: metric.loser.median,
      difference: metric.difference
    }));

  const categoryMap = new Map();
  metrics.forEach((metric) => {
    const current = categoryMap.get(metric.category) || { category: metric.category, availableMetrics: 0, lowSampleMetrics: 0, totalMetrics: 0 };
    current.totalMetrics += 1;
    if (metric.available) current.availableMetrics += 1;
    if (metric.hasLowSample) current.lowSampleMetrics += 1;
    categoryMap.set(metric.category, current);
  });

  return {
    topMedianDifferences,
    categorySummary: [...categoryMap.values()]
  };
}

function getCohortWarningCode(message) {
  return String(message).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64) || "warning";
}

function pushWarning(warnings, message, detail = {}) {
  warnings.push({
    code: getCohortWarningCode(message),
    message,
    ...detail
  });
}

function buildCohortComparison(db, params = {}) {
  const normalized = normalizeCohortParams(params);
  const warnings = [];
  const columns = getAvailableCohortColumns(db);
  const availableCatalystTypes = getAvailableCatalystTypes(db);
  const missingTables = Object.entries({
    forward_labels: columns.forward,
    daily_market_features: columns.daily,
    share_structure_features: columns.share,
    scoring_snapshots: columns.scoring,
    catalyst_events: columns.catalyst,
    filing_features: columns.filing
  }).filter(([, columnSet]) => !tableColumnSetHasAny(columnSet)).map(([tableName]) => tableName);

  missingTables.forEach((tableName) => {
    if (tableName !== "forward_labels") {
      pushWarning(warnings, `${tableName} is unavailable; related cohort metrics will be marked unavailable.`, { table: tableName });
    }
  });

  if (normalized.catalystType !== "all" && !availableCatalystTypes.includes(normalized.catalystType)) {
    pushWarning(warnings, `Catalyst filter '${normalized.catalystType}' is unavailable; returning an empty filtered cohort.`, {
      catalystType: normalized.catalystType
    });
  }

  const duplicateRows = db.prepare(`
    SELECT ticker, observation_date, scan_id, COUNT(*) AS count
    FROM stock_observations
    GROUP BY ticker, observation_date, scan_id
    HAVING COUNT(*) > 1
    LIMIT 5
  `).all();
  if (duplicateRows.length) {
    pushWarning(warnings, "Legacy duplicate observations were detected for the same ticker/date/scan; distinct stock_observation_id is used when available.", {
      duplicateExamples: duplicateRows
    });
  }

  const ctes = buildCohortComparisonCtes(columns);
  const selectList = buildCohortSelectList();
  const rows = db.prepare(`
    ${ctes}
    SELECT
      ${selectList}
    FROM stock_observations observation
    JOIN scans scan
      ON scan.id = observation.scan_id
    LEFT JOIN cohort_forward label
      ON label.observation_id = observation.id
    LEFT JOIN cohort_daily daily
      ON daily.observation_id = observation.id
    LEFT JOIN cohort_share share
      ON share.observation_id = observation.id
    LEFT JOIN cohort_scoring scoring
      ON scoring.observation_id = observation.id
    LEFT JOIN cohort_catalyst catalyst
      ON catalyst.observation_id = observation.id
    LEFT JOIN cohort_filing filing
      ON filing.observation_id = observation.id
    WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    ORDER BY observation.observation_date DESC, observation.id DESC
    LIMIT @limitRows
  `).all({ limitRows: normalized.limitRows });

  const horizonGainColumn = normalized.horizon === "21d" ? "max_gain_21d" : "max_gain_63d";
  const completedRows = rows.filter((row) => safeNumericValue(row[horizonGainColumn]) !== null);
  const convention = detectForwardLabelConvention(completedRows, normalized.winnerThresholdPct, warnings);
  const rowTotal = db.prepare(`
    SELECT COUNT(*) AS count
    FROM stock_observations observation
    JOIN scans scan ON scan.id = observation.scan_id
    WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
  `).get().count;
  if (rowTotal > normalized.limitRows) {
    pushWarning(warnings, "Cohort input was capped by limitRows; raise limitRows for broader debugging if needed.", {
      totalObservations: rowTotal,
      limitRows: normalized.limitRows
    });
  }

  const classified = rows.map((row) => {
    const gain = safeNumericValue(row[horizonGainColumn]);
    const isCompleted = gain !== null;
    const isWinner = isCompleted && gain >= convention.thresholdValue;
    const failedFlag = row.failed_minus25pct_flag === 1 || row.failed_minus25pct_flag === true || row.failed_minus25pct_flag === "1";
    const isLoser = isCompleted && (normalized.loserMode === "failed_minus25pct" ? failedFlag : !isWinner);
    const floatShares = safeNumericValue(row.float_shares);
    const catalystTypes = String(row.catalyst_types || "").split(",").filter(Boolean);
    const matchesCatalyst = normalized.catalystType === "all" || catalystTypes.includes(normalized.catalystType);
    const matchesFilters =
      matchesMarketCapBucket(row.market_cap, normalized.marketCapBucket) &&
      matchesFloatBucket(floatShares, normalized.floatBucket) &&
      matchesCatalyst;
    return {
      ...row,
      selectedMaxGain: gain,
      isCompleted,
      isWinner,
      isLoser,
      matchesFilters,
      marketCapBucket: getMarketCapBucket(row.market_cap)
    };
  });

  const completedCount = classified.filter((row) => row.isCompleted).length;
  const excludedIncompleteLabels = classified.length - completedCount;
  const filteredCompleted = classified.filter((row) => row.isCompleted && row.matchesFilters);
  const excludedByFilters = completedCount - filteredCompleted.length;
  const winners = filteredCompleted.filter((row) => row.isWinner);
  const losers = filteredCompleted.filter((row) => row.isLoser && !row.isWinner);

  if (winners.length < normalized.minCohortSize || losers.length < normalized.minCohortSize) {
    pushWarning(warnings, "One or both cohorts are below the configured minimum sample size.", {
      winnerCount: winners.length,
      loserCount: losers.length,
      minCohortSize: normalized.minCohortSize
    });
  }

  const metricAvailability = new Map(COHORT_METRIC_REGISTRY.map((metric) => [
    metric.key,
    getMetricAvailability(metric, columns)
  ]));
  const metrics = COHORT_METRIC_REGISTRY.map((metric) => (
    buildMetricResult(metric, metricAvailability.get(metric.key), winners, losers, normalized.minCohortSize)
  ));

  const nullHeavyMetrics = metrics
    .filter((metric) => metric.available)
    .filter((metric) => {
      const totalCohortRows = winners.length + losers.length;
      const totalMetricRows = metric.winner.count + metric.loser.count;
      return totalCohortRows >= normalized.minCohortSize * 2 && totalMetricRows / totalCohortRows < 0.35;
    })
    .slice(0, 8)
    .map((metric) => metric.key);
  if (nullHeavyMetrics.length) {
    pushWarning(warnings, "Some metrics are null-heavy and should be treated cautiously.", {
      metrics: nullHeavyMetrics
    });
  }

  const metricsByCategory = new Map();
  metrics.forEach((metric) => {
    const list = metricsByCategory.get(metric.category) || [];
    list.push(metric);
    metricsByCategory.set(metric.category, list);
  });
  const sortedMetrics = [...metricsByCategory.values()].flatMap((categoryMetrics) => (
    categoryMetrics.sort((left, right) => Math.abs(right.difference || 0) - Math.abs(left.difference || 0))
  ));

  const summary = {
    eligibleObservations: filteredCompleted.length,
    winnerCount: winners.length,
    loserCount: losers.length,
    excludedIncompleteLabels,
    excludedByFilters,
    minCohortSize: normalized.minCohortSize,
    isInsufficient: winners.length < normalized.minCohortSize || losers.length < normalized.minCohortSize,
    message: winners.length < normalized.minCohortSize || losers.length < normalized.minCohortSize
      ? "Not enough completed forward labels yet for this comparison."
      : "Completed historical labels are available for this comparison.",
    thresholdConvention: convention.convention,
    thresholdValue: convention.thresholdValue,
    thresholdConventionConfidence: convention.confidence,
    thresholdConventionNote: convention.note
  };

  return {
    ok: true,
    params: {
      horizon: normalized.horizon,
      winnerThresholdPct: normalized.winnerThresholdPct,
      loserMode: normalized.loserMode,
      marketCapBucket: normalized.marketCapBucket,
      floatBucket: normalized.floatBucket,
      catalystType: normalized.catalystType,
      minCohortSize: normalized.minCohortSize,
      limitRows: normalized.limitRows
    },
    warnings,
    summary,
    metrics: sortedMetrics,
    charts: buildCohortCharts(sortedMetrics, normalized.minCohortSize),
    availableFilters: {
      horizons: [...COHORT_HORIZONS],
      winnerThresholds: [...COHORT_WINNER_THRESHOLDS],
      loserModes: [...COHORT_LOSER_MODES],
      marketCapBuckets: [...COHORT_MARKET_CAP_BUCKETS],
      floatBuckets: [...COHORT_FLOAT_BUCKETS],
      catalystTypes: availableCatalystTypes
    },
    metadata: {
      thresholdConvention: convention.convention,
      thresholdValue: convention.thresholdValue,
      thresholdConventionConfidence: convention.confidence,
      missingOptionalTables: missingTables.filter((tableName) => tableName !== "forward_labels"),
      scannedRows: rows.length,
      completedRows: completedCount
    },
    sampleRows: normalized.includeRows
      ? filteredCompleted.slice(0, Math.min(100, normalized.limitRows)).map((row) => ({
        observation_id: row.observation_id,
        scan_id: row.scan_id,
        ticker: row.ticker,
        observation_date: row.observation_date,
        market_cap: row.market_cap,
        float_shares: row.float_shares,
        selectedMaxGain: row.selectedMaxGain,
        isWinner: row.isWinner,
        isLoser: row.isLoser
      }))
      : []
  };
}

function buildResearchObservationJoins(db) {
  const dailyColumns = getTableColumnSet(db, "daily_market_features");
  const scoringColumns = getTableColumnSet(db, "scoring_snapshots");
  const shareColumns = getTableColumnSet(db, "share_structure_features");
  const forwardColumns = getTableColumnSet(db, "forward_labels");
  const catalystColumns = getTableColumnSet(db, "catalyst_events");
  const filingColumns = getTableColumnSet(db, "filing_features");

  const dailyJoinConditions = [];
  if (dailyColumns.has("stock_observation_id")) {
    dailyJoinConditions.push("feature.stock_observation_id = observation.id");
  }
  if (dailyColumns.has("scan_id") && dailyColumns.has("ticker") && dailyColumns.has("date")) {
    const unlinkedDailyCondition = dailyColumns.has("stock_observation_id") ? "feature.stock_observation_id IS NULL AND" : "";
    dailyJoinConditions.push(`
      (
        ${unlinkedDailyCondition}
        feature.scan_id = observation.scan_id
        AND feature.ticker = observation.ticker
        AND feature.date = observation.observation_date
      )
    `);
  }

  const scoringJoinConditions = [];
  if (scoringColumns.has("stock_observation_id")) {
    scoringJoinConditions.push("snapshot.stock_observation_id = observation.id");
  }
  if (scoringColumns.has("scan_id") && scoringColumns.has("ticker") && scoringColumns.has("date")) {
    const unlinkedScoringCondition = scoringColumns.has("stock_observation_id") ? "snapshot.stock_observation_id IS NULL AND" : "";
    scoringJoinConditions.push(`
      (
        ${unlinkedScoringCondition}
        snapshot.scan_id = observation.scan_id
        AND snapshot.ticker = observation.ticker
        AND snapshot.date = observation.observation_date
      )
    `);
  }

  const shareJoinConditions = [];
  if (shareColumns.has("ticker")) {
    const scanFallback = shareColumns.has("scan_id") ? "AND share_row.scan_id = observation.scan_id" : "";
    const dateEligibility = shareColumns.has("date")
      ? "AND share_row.date <= observation.observation_date"
      : scanFallback;
    shareJoinConditions.push(`
      share_row.ticker = observation.ticker
      ${dateEligibility}
    `);
  }

  const forwardJoinConditions = [];
  if (forwardColumns.has("stock_observation_id")) {
    forwardJoinConditions.push("label.stock_observation_id = observation.id");
  }
  if (forwardColumns.has("scan_id") && forwardColumns.has("ticker") && forwardColumns.has("observation_date")) {
    const unlinkedForwardCondition = forwardColumns.has("stock_observation_id") ? "label.stock_observation_id IS NULL AND" : "";
    forwardJoinConditions.push(`
      (
        ${unlinkedForwardCondition}
        label.scan_id = observation.scan_id
        AND label.ticker = observation.ticker
        AND label.observation_date = observation.observation_date
      )
    `);
  }

  const catalystJoinConditions = [];
  if (catalystColumns.has("stock_observation_id")) {
    catalystJoinConditions.push("event.stock_observation_id = observation.id");
  }
  if (catalystColumns.has("scan_id") && catalystColumns.has("ticker")) {
    const unlinkedCatalystCondition = catalystColumns.has("stock_observation_id") ? "event.stock_observation_id IS NULL AND" : "";
    catalystJoinConditions.push(`
      (
        ${unlinkedCatalystCondition}
        event.scan_id = observation.scan_id
        AND event.ticker = observation.ticker
      )
    `);
  }

  const filingJoinConditions = [];
  if (filingColumns.has("stock_observation_id")) {
    filingJoinConditions.push("CAST(feature.stock_observation_id AS TEXT) = CAST(observation.id AS TEXT)");
  }
  if (filingColumns.has("scan_id") && filingColumns.has("ticker")) {
    const unlinkedFilingCondition = filingColumns.has("stock_observation_id") ? "feature.stock_observation_id IS NULL AND" : "";
    filingJoinConditions.push(`
      (
        ${unlinkedFilingCondition}
        feature.scan_id = observation.scan_id
        AND feature.ticker = observation.ticker
      )
    `);
  }

  const dailyCte = dailyJoinConditions.length ? `
    daily_ranked AS (
      SELECT
        observation.id AS observation_id,
        ${columnExpression(dailyColumns, "feature", "date")} AS feature_date,
        ${columnExpression(dailyColumns, "feature", "volume_vs_30d")} AS volume_vs_30d,
        ${columnExpression(dailyColumns, "feature", "volume_vs_90d")} AS volume_vs_90d,
        ${columnExpression(dailyColumns, "feature", "return_5d")} AS return_5d,
        ${columnExpression(dailyColumns, "feature", "return_20d")} AS return_20d,
        ${columnExpression(dailyColumns, "feature", "rel_strength_vs_qqq_20d")} AS rel_strength_vs_qqq_20d,
        ${columnExpression(dailyColumns, "feature", "close_location_value")} AS close_location_value,
        ${columnExpression(dailyColumns, "feature", "accumulation_days_20d")} AS accumulation_days_20d,
        ${columnExpression(dailyColumns, "feature", "atr_14_pct")} AS atr_14_pct,
        ${columnExpression(dailyColumns, "feature", "range_compression_ratio")} AS range_compression_ratio,
        ${columnExpression(dailyColumns, "feature", "float_shares")} AS float_shares,
        ROW_NUMBER() OVER (
          PARTITION BY observation.id
          ORDER BY
            CASE WHEN ${dailyColumns.has("stock_observation_id") ? "feature.stock_observation_id = observation.id" : "0"} THEN 0 ELSE 1 END,
            ${dailyColumns.has("date") ? "feature.date DESC," : ""}
            ${dailyColumns.has("id") ? "feature.id" : "feature.rowid"} DESC
        ) AS row_number
      FROM stock_observations observation
      JOIN daily_market_features feature
        ON (${dailyJoinConditions.join(" OR ")})
    ),
    daily_feature AS (
      SELECT *
      FROM daily_ranked
      WHERE row_number = 1
    )` : `
    daily_feature AS (
      SELECT
        NULL AS observation_id,
        NULL AS feature_date,
        NULL AS volume_vs_30d,
        NULL AS volume_vs_90d,
        NULL AS return_5d,
        NULL AS return_20d,
        NULL AS rel_strength_vs_qqq_20d,
        NULL AS close_location_value,
        NULL AS accumulation_days_20d,
        NULL AS atr_14_pct,
        NULL AS range_compression_ratio,
        NULL AS float_shares
      WHERE 0
    )`;

  const scoringCte = scoringJoinConditions.length ? `
    scoring_ranked AS (
      SELECT
        observation.id AS observation_id,
        ${columnExpression(scoringColumns, "snapshot", "date")} AS scoring_date,
        ${columnExpression(scoringColumns, "snapshot", "composite_experimental_score")} AS v1_composite_score,
        ${columnExpression(scoringColumns, "snapshot", "overall_score_coverage_pct")} AS v1_score_coverage_pct,
        ${columnExpression(scoringColumns, "snapshot", "scoring_model_version")} AS scoring_model_version,
        ROW_NUMBER() OVER (
          PARTITION BY observation.id
          ORDER BY
            CASE
              WHEN ${scoringColumns.has("scoring_model_version") ? "LOWER(COALESCE(snapshot.scoring_model_version, '')) LIKE '%v1%'" : "0"} THEN 0
              WHEN ${scoringColumns.has("scoring_model_version") ? "LOWER(COALESCE(snapshot.scoring_model_version, '')) LIKE '%experimental%'" : "0"} THEN 1
              WHEN ${scoringColumns.has("scoring_model_version") ? "LOWER(COALESCE(snapshot.scoring_model_version, '')) = 'current_v1'" : "0"} THEN 2
              ELSE 3
            END,
            CASE WHEN ${scoringColumns.has("composite_experimental_score") ? "snapshot.composite_experimental_score IS NOT NULL" : "0"} THEN 0 ELSE 1 END,
            ${scoringColumns.has("date") ? "snapshot.date DESC," : ""}
            ${scoringColumns.has("id") ? "snapshot.id" : "snapshot.rowid"} DESC
        ) AS row_number
      FROM stock_observations observation
      JOIN scoring_snapshots snapshot
        ON (${scoringJoinConditions.join(" OR ")})
    ),
    scoring_snapshot AS (
      SELECT *
      FROM scoring_ranked
      WHERE row_number = 1
    )` : `
    scoring_snapshot AS (
      SELECT
        NULL AS observation_id,
        NULL AS scoring_date,
        NULL AS v1_composite_score,
        NULL AS v1_score_coverage_pct,
        NULL AS scoring_model_version
      WHERE 0
    )`;

  const shareCte = shareJoinConditions.length ? `
    share_ranked AS (
      SELECT
        observation.id AS observation_id,
        ${columnExpression(shareColumns, "share_row", "date")} AS share_feature_date,
        ${columnExpression(shareColumns, "share_row", "float_shares")} AS float_shares,
        ${columnExpression(shareColumns, "share_row", "short_interest_pct_float")} AS short_interest_pct_float,
        ${columnExpression(shareColumns, "share_row", "recent_offering_flag")} AS recent_offering_flag,
        ${columnExpression(shareColumns, "share_row", "atm_program_flag")} AS atm_program_flag,
        ${columnExpression(shareColumns, "share_row", "shelf_registration_flag")} AS shelf_registration_flag,
        ROW_NUMBER() OVER (
          PARTITION BY observation.id
          ORDER BY
            CASE WHEN ${shareColumns.has("scan_id") ? "share_row.scan_id = observation.scan_id" : "0"} THEN 0 ELSE 1 END,
            CASE WHEN ${shareColumns.has("date") ? "share_row.date <= observation.observation_date" : "0"} THEN 0 ELSE 1 END,
            ${shareColumns.has("date") ? "share_row.date DESC," : ""}
            ${shareColumns.has("id") ? "share_row.id" : "share_row.rowid"} DESC
        ) AS row_number
      FROM stock_observations observation
      JOIN share_structure_features share_row
        ON (${shareJoinConditions.join(" OR ")})
    ),
    share_structure AS (
      SELECT *
      FROM share_ranked
      WHERE row_number = 1
    )` : `
    share_structure AS (
      SELECT
        NULL AS observation_id,
        NULL AS share_feature_date,
        NULL AS float_shares,
        NULL AS short_interest_pct_float,
        NULL AS recent_offering_flag,
        NULL AS atm_program_flag,
        NULL AS shelf_registration_flag
      WHERE 0
    )`;

  const forwardCte = forwardJoinConditions.length ? `
    forward_ranked AS (
      SELECT
        observation.id AS observation_id,
        ${columnExpression(forwardColumns, "label", "forward_return_5d")} AS forward_return_5d,
        ${columnExpression(forwardColumns, "label", "forward_return_10d")} AS forward_return_10d,
        ${columnExpression(forwardColumns, "label", "forward_return_21d")} AS forward_return_21d,
        ${columnExpression(forwardColumns, "label", "forward_return_63d")} AS forward_return_63d,
        ${columnExpression(forwardColumns, "label", "max_gain_21d")} AS max_gain_21d,
        ${columnExpression(forwardColumns, "label", "max_gain_63d")} AS max_gain_63d,
        ${columnExpression(forwardColumns, "label", "max_drawdown_21d")} AS max_drawdown_21d,
        ${columnExpression(forwardColumns, "label", "max_drawdown_63d")} AS max_drawdown_63d,
        ${columnExpression(forwardColumns, "label", "hit_25pct_flag")} AS hit_25pct_flag,
        ${columnExpression(forwardColumns, "label", "hit_50pct_flag")} AS hit_50pct_flag,
        ${columnExpression(forwardColumns, "label", "hit_100pct_flag")} AS hit_100pct_flag,
        ${columnExpression(forwardColumns, "label", "failed_minus25pct_flag")} AS failed_minus25pct_flag,
        ${columnExpression(forwardColumns, "label", "sustained_breakout_flag")} AS sustained_breakout_flag,
        ${columnExpression(forwardColumns, "label", "pump_and_dump_flag")} AS pump_and_dump_flag,
        ${columnExpression(forwardColumns, "label", "outcome_status")} AS forward_outcome_status,
        ROW_NUMBER() OVER (
          PARTITION BY observation.id
          ORDER BY
            CASE WHEN ${forwardColumns.has("stock_observation_id") ? "label.stock_observation_id = observation.id" : "0"} THEN 0 ELSE 1 END,
            ${forwardColumns.has("updated_at") ? "label.updated_at DESC," : ""}
            ${forwardColumns.has("id") ? "label.id" : "label.rowid"} DESC
        ) AS row_number
      FROM stock_observations observation
      JOIN forward_labels label
        ON (${forwardJoinConditions.join(" OR ")})
    ),
    forward_label AS (
      SELECT *
      FROM forward_ranked
      WHERE row_number = 1
    )` : `
    forward_label AS (
      SELECT
        NULL AS observation_id,
        NULL AS forward_return_5d,
        NULL AS forward_return_10d,
        NULL AS forward_return_21d,
        NULL AS forward_return_63d,
        NULL AS max_gain_21d,
        NULL AS max_gain_63d,
        NULL AS max_drawdown_21d,
        NULL AS max_drawdown_63d,
        NULL AS hit_25pct_flag,
        NULL AS hit_50pct_flag,
        NULL AS hit_100pct_flag,
        NULL AS failed_minus25pct_flag,
        NULL AS sustained_breakout_flag,
        NULL AS pump_and_dump_flag,
        NULL AS forward_outcome_status
      WHERE 0
    )`;

  const catalystCte = catalystJoinConditions.length ? `
    catalyst_counts AS (
      SELECT
        observation.id AS observation_id,
        COUNT(DISTINCT ${catalystColumns.has("event_id") ? "event.event_id" : "event.rowid"}) AS catalyst_count
      FROM stock_observations observation
      JOIN catalyst_events event
        ON (${catalystJoinConditions.join(" OR ")})
      GROUP BY observation.id
    )` : `
    catalyst_counts AS (
      SELECT NULL AS observation_id, 0 AS catalyst_count
      WHERE 0
    )`;

  const filingCte = filingJoinConditions.length ? `
    filing_counts AS (
      SELECT
        observation.id AS observation_id,
        COUNT(DISTINCT ${filingColumns.has("filing_feature_id") ? "feature.filing_feature_id" : "feature.rowid"}) AS filing_feature_count
      FROM stock_observations observation
      JOIN filing_features feature
        ON (${filingJoinConditions.join(" OR ")})
      GROUP BY observation.id
    )` : `
    filing_counts AS (
      SELECT NULL AS observation_id, 0 AS filing_feature_count
      WHERE 0
    )`;

  return `
    WITH
    ${dailyCte},
    ${scoringCte},
    ${shareCte},
    ${forwardCte},
    ${catalystCte},
    ${filingCte}
  `;
}

function listResearchObservations(db, options = {}) {
  const filters = [];
  const params = {
    limit: normalizeResearchLimit(options.limit),
    offset: normalizeResearchOffset(options.offset)
  };
  if (!(options.includeNonProduction === true || String(options.include_non_production) === "true")) {
    filters.push("(scan.scan_type IS NULL OR scan.scan_type = 'production')");
  }

  if (options.ticker) {
    filters.push("observation.ticker = @ticker");
    params.ticker = String(options.ticker).trim().toUpperCase();
  }
  if (options.date_from) {
    filters.push("observation.observation_date >= @date_from");
    params.date_from = String(options.date_from);
  }
  if (options.date_to) {
    filters.push("observation.observation_date <= @date_to");
    params.date_to = String(options.date_to);
  }
  [
    ["min_score", "observation.total_score"],
    ["min_volume_spike", "observation.volume_spike"],
    ["min_five_day_gain", "observation.five_day_gain_pct"],
    ["min_market_cap", "observation.market_cap"],
    ["min_v1_composite_score", "scoring.v1_composite_score"],
    ["min_volume_vs_30d", "daily.volume_vs_30d"]
  ].forEach(([key, column]) => {
    const value = Number(options[key]);
    if (Number.isFinite(value)) {
      filters.push(`${column} >= @${key}`);
      params[key] = value;
    }
  });
  const maxMarketCap = Number(options.max_market_cap);
  if (Number.isFinite(maxMarketCap)) {
    filters.push("observation.market_cap <= @max_market_cap");
    params.max_market_cap = maxMarketCap;
  }

  const sortColumn = RESEARCH_OBSERVATION_SORTS[options.sort] || RESEARCH_OBSERVATION_SORTS.observation_datetime;
  const direction = String(options.direction || "desc").toLowerCase() === "asc" ? "ASC" : "DESC";
  const whereClause = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
  const ctes = buildResearchObservationJoins(db);
  const fromClause = `
    FROM stock_observations observation
    JOIN scans scan
      ON scan.id = observation.scan_id
    LEFT JOIN future_outcomes outcome
      ON outcome.observation_id = observation.id
    LEFT JOIN daily_feature daily
      ON daily.observation_id = observation.id
    LEFT JOIN scoring_snapshot scoring
      ON scoring.observation_id = observation.id
    LEFT JOIN share_structure share
      ON share.observation_id = observation.id
    LEFT JOIN forward_label label
      ON label.observation_id = observation.id
    LEFT JOIN catalyst_counts catalyst
      ON catalyst.observation_id = observation.id
    LEFT JOIN filing_counts filing
      ON filing.observation_id = observation.id
  `;

  const rows = db.prepare(`
    ${ctes}
    SELECT
      observation.*,
      scan.timestamp AS scan_timestamp,
      scan.trigger_source,
      COALESCE(scan.scan_type, 'production') AS scan_type,
      outcome.return_1w,
      outcome.return_1m,
      outcome.return_3m,
      outcome.max_future_gain_pct,
      outcome.max_drawdown_pct,
      outcome.outcome_last_updated,
      daily.feature_date,
      daily.volume_vs_30d,
      daily.volume_vs_90d,
      daily.return_5d,
      daily.return_20d,
      daily.rel_strength_vs_qqq_20d,
      daily.close_location_value,
      daily.accumulation_days_20d,
      daily.atr_14_pct,
      daily.range_compression_ratio,
      COALESCE(share.float_shares, daily.float_shares) AS float_shares,
      share.share_feature_date,
      share.short_interest_pct_float,
      share.recent_offering_flag,
      share.atm_program_flag,
      share.shelf_registration_flag,
      scoring.scoring_date,
      scoring.v1_composite_score,
      scoring.v1_score_coverage_pct,
      scoring.scoring_model_version,
      COALESCE(catalyst.catalyst_count, 0) AS catalyst_count,
      COALESCE(filing.filing_feature_count, 0) AS filing_feature_count,
      label.forward_return_5d,
      label.forward_return_10d,
      label.forward_return_21d,
      label.forward_return_63d,
      label.max_gain_21d,
      label.max_gain_63d,
      label.max_drawdown_21d,
      label.max_drawdown_63d,
      label.hit_25pct_flag,
      label.hit_50pct_flag,
      label.hit_100pct_flag,
      label.failed_minus25pct_flag,
      label.sustained_breakout_flag,
      label.pump_and_dump_flag,
      label.forward_outcome_status
    ${fromClause}
    ${whereClause}
    ORDER BY ${sortColumn} ${direction}, observation.id DESC
    LIMIT @limit OFFSET @offset
  `).all(params);

  const total = db.prepare(`
    ${ctes}
    SELECT COUNT(*) AS count
    ${fromClause}
    ${whereClause}
  `).get(params).count;

  return { rows, total, limit: params.limit, offset: params.offset };
}

function getResearchTickerDetail(db, ticker) {
  const normalizedTicker = normalizeTickerInput(ticker);
  const history = getTickerHistory(db, normalizedTicker).sort((left, right) => {
    const leftDate = left.observation_date || left.observation_datetime || left.timestamp || "";
    const rightDate = right.observation_date || right.observation_datetime || right.timestamp || "";
    return String(leftDate).localeCompare(String(rightDate));
  });
  const scoringSnapshots = getTableRowsForTicker(db, "scoring_snapshots", normalizedTicker, {
    orderColumns: ["date", "id"]
  });
  const dailyMarketFeatures = getTableRowsForTicker(db, "daily_market_features", normalizedTicker, {
    orderColumns: ["date", "id"]
  });
  const forwardLabels = getTableRowsForTicker(db, "forward_labels", normalizedTicker, {
    orderColumns: ["observation_date", "id"]
  });
  const catalystEvents = getTableRowsForTicker(db, "catalyst_events", normalizedTicker, {
    orderColumns: ["event_date", "created_at"]
  });
  const filingFeatures = getTableRowsForTicker(db, "filing_features", normalizedTicker, {
    orderColumns: ["filing_date", "created_at"]
  });
  const priceHistorySnapshots = getPriceHistorySnapshotsForTicker(db, normalizedTicker, history);
  const futureOutcomes = tableExists(db, "future_outcomes")
    ? db.prepare(`
      SELECT outcome.*
      FROM future_outcomes outcome
      JOIN stock_observations observation
        ON observation.id = outcome.observation_id
      WHERE observation.ticker = ?
      ORDER BY outcome.outcome_last_updated ASC
    `).all(normalizedTicker)
    : [];
  const summary = buildTickerSummary({
    observations: history,
    dailyMarketFeatures,
    scoringSnapshots,
    forwardLabels,
    catalystEvents,
    filingFeatures,
    priceHistorySnapshots
  });
  const dataQuality = {
    hasObservations: history.length > 0,
    hasPriceHistory: priceHistorySnapshots.length > 0,
    hasPriceHistoryTable: tableExists(db, "price_history_snapshots"),
    hasDailyMarketFeatures: dailyMarketFeatures.length > 0,
    hasScoringSnapshots: scoringSnapshots.length > 0,
    hasCatalysts: catalystEvents.length > 0,
    hasFilings: filingFeatures.length > 0,
    hasForwardLabels: forwardLabels.length > 0,
    hasFutureOutcomes: futureOutcomes.length > 0
  };

  return {
    ticker: normalizedTicker,
    stock_observations: history,
    daily_market_features: dailyMarketFeatures,
    scoring_snapshots: scoringSnapshots,
    forward_labels: forwardLabels,
    catalyst_events: catalystEvents,
    filing_features: filingFeatures,
    price_history_snapshots: priceHistorySnapshots,
    future_outcomes: futureOutcomes,
    summary,
    data_quality: dataQuality,
    history,
    latestObservation: history[history.length - 1] || null,
    scoreEvolution: scoringSnapshots,
    dailyMarketFeatures,
    futureOutcomes,
    forwardLabels,
    catalystEvents,
    filingFeatures,
    priceHistorySnapshots,
    evidenceItems: getTableRowsForTicker(db, "evidence_items", normalizedTicker, {
      orderColumns: ["evidence_date", "created_at"]
    })
  };
}

function getResearchScanDetail(db, scanId) {
  const scan = getScanById(db, scanId);
  if (!scan) {
    return {
      scan: null,
      observations: []
    };
  }

  return {
    scan,
    observations: listScanObservations(db, scanId),
    dailyMarketFeatureCount: countTableRows(db, "daily_market_features", `WHERE scan_id = ${Number(scanId)}`),
    scoringSnapshotCount: countTableRows(db, "scoring_snapshots", `WHERE scan_id = ${Number(scanId)}`),
    forwardLabelCount: countTableRows(db, "forward_labels", `WHERE scan_id = ${Number(scanId)}`),
    catalystEventCount: countTableRows(db, "catalyst_events", `WHERE scan_id = ${Number(scanId)}`)
  };
}

function getResearchDbSummary(db) {
  const totals = {
    scans: db.prepare("SELECT COUNT(*) AS count FROM scans WHERE (scan_type IS NULL OR scan_type = 'production')").get().count,
    observations: db.prepare(`
      SELECT COUNT(*) AS count
      FROM stock_observations observation
      JOIN scans scan
        ON scan.id = observation.scan_id
      WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    `).get().count,
    completedOutcomes: db.prepare(`
      SELECT COUNT(*) AS count
      FROM future_outcomes outcome
      JOIN stock_observations observation
        ON observation.id = outcome.observation_id
      JOIN scans scan
        ON scan.id = observation.scan_id
      WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
        AND (outcome.return_1w IS NOT NULL OR outcome.return_1m IS NOT NULL OR outcome.return_3m IS NOT NULL)
    `).get().count,
    rejections: db.prepare(`
      SELECT COUNT(*) AS count
      FROM scan_rejections rejection
      JOIN scans scan
        ON scan.id = rejection.scan_id
      WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    `).get().count,
    dailyMarketFeatures: db.prepare(`
      SELECT COUNT(*) AS count
      FROM daily_market_features feature
      JOIN scans scan
        ON scan.id = feature.scan_id
      WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    `).get().count,
    priceHistorySnapshots: db.prepare(`
      SELECT COUNT(*) AS count
      FROM price_history_snapshots snapshot
      JOIN scans scan
        ON scan.id = snapshot.scan_id
      WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    `).get().count,
    forwardLabels: db.prepare(`
      SELECT COUNT(*) AS count
      FROM forward_labels label
      JOIN scans scan
        ON scan.id = label.scan_id
      WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    `).get().count,
    scoringSnapshots: db.prepare(`
      SELECT COUNT(*) AS count
      FROM scoring_snapshots snapshot
      JOIN scans scan
        ON scan.id = snapshot.scan_id
      WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    `).get().count
  };

  const latestScan = db.prepare(`
    SELECT id, timestamp, qualified_survivor_count, dashboard_shown_count
    FROM scans
    WHERE (scan_type IS NULL OR scan_type = 'production')
    ORDER BY timestamp DESC, id DESC
    LIMIT 1
  `).get() || null;

  const repeatedTickers = db.prepare(`
    SELECT observation.ticker, COUNT(*) AS appearances
    FROM stock_observations observation
    JOIN scans scan
      ON scan.id = observation.scan_id
    WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    GROUP BY ticker
    ORDER BY appearances DESC, ticker ASC
    LIMIT 10
  `).all();

  const rejectionsByGate = db.prepare(`
    SELECT failed_gate_name, COUNT(*) AS count
    FROM scan_rejections rejection
    JOIN scans scan
      ON scan.id = rejection.scan_id
    WHERE (scan.scan_type IS NULL OR scan.scan_type = 'production')
    GROUP BY failed_gate_name
    ORDER BY count DESC
  `).all();

  return {
    totals,
    latestScan,
    repeatedTickers,
    rejectionsByGate
  };
}

function deleteScanCascade(db, scanId) {
  const normalizedScanId = Number(scanId);
  const transaction = db.transaction((id) => {
    const scan = db.prepare("SELECT id FROM scans WHERE id = ?").get(id);
    if (!scan) {
      return {
        scanDeleted: 0,
        observationsDeleted: 0,
        outcomesDeleted: 0,
        rejectionsDeleted: 0,
        forwardLabelsDeleted: 0,
        priceHistorySnapshotsDeleted: 0,
        dailyMarketFeaturesDeleted: 0,
        scoringSnapshotsDeleted: 0
      };
    }

    const tagEventsDeleted = tableExists(db, "catalyst_tags") && tableExists(db, "catalyst_events")
      ? db.prepare(`
        DELETE FROM catalyst_tags
        WHERE event_id IN (
          SELECT event_id
          FROM catalyst_events
          WHERE scan_id = ?
            OR stock_observation_id IN (
              SELECT id
              FROM stock_observations
              WHERE scan_id = ?
            )
        )
      `).run(id, id).changes
      : 0;

    const tagEvidenceDeleted = tableExists(db, "catalyst_tags") && tableExists(db, "evidence_items")
      ? db.prepare(`
        DELETE FROM catalyst_tags
        WHERE evidence_id IN (
          SELECT evidence_id
          FROM evidence_items
          WHERE scan_id = ?
        )
      `).run(id).changes
      : 0;

    const forwardLabelsDeleted = tableExists(db, "forward_labels")
      ? db.prepare(`
        DELETE FROM forward_labels
        WHERE scan_id = ?
          OR stock_observation_id IN (
            SELECT id
            FROM stock_observations
            WHERE scan_id = ?
          )
      `).run(id, id).changes
      : 0;

    const outcomesDeleted = db.prepare(`
      DELETE FROM future_outcomes
      WHERE observation_id IN (
        SELECT id
        FROM stock_observations
        WHERE scan_id = ?
      )
    `).run(id).changes;

    const dailyMarketFeaturesDeleted = tableExists(db, "daily_market_features")
      ? db.prepare("DELETE FROM daily_market_features WHERE scan_id = ?").run(id).changes
      : 0;

    const priceHistorySnapshotsDeleted = tableExists(db, "price_history_snapshots")
      ? db.prepare(`
        DELETE FROM price_history_snapshots
        WHERE scan_id = ?
          OR observation_id IN (
            SELECT id
            FROM stock_observations
            WHERE scan_id = ?
          )
      `).run(id, id).changes
      : 0;

    const shareStructureFeaturesDeleted = tableExists(db, "share_structure_features")
      ? db.prepare("DELETE FROM share_structure_features WHERE scan_id = ?").run(id).changes
      : 0;

    const scoringSnapshotsDeleted = tableExists(db, "scoring_snapshots")
      ? db.prepare("DELETE FROM scoring_snapshots WHERE scan_id = ?").run(id).changes
      : 0;

    const filingFeaturesDeleted = tableExists(db, "filing_features")
      ? db.prepare("DELETE FROM filing_features WHERE scan_id = ?").run(id).changes
      : 0;

    const catalystEventsDeleted = tableExists(db, "catalyst_events")
      ? db.prepare(`
        DELETE FROM catalyst_events
        WHERE scan_id = ?
          OR stock_observation_id IN (
            SELECT id
            FROM stock_observations
            WHERE scan_id = ?
          )
      `).run(id, id).changes
      : 0;

    const evidenceItemsDeleted = tableExists(db, "evidence_items")
      ? db.prepare("DELETE FROM evidence_items WHERE scan_id = ?").run(id).changes
      : 0;

    const rejectionsDeleted = db.prepare(`
      DELETE FROM scan_rejections
      WHERE scan_id = ?
    `).run(id).changes;

    const observationsDeleted = db.prepare(`
      DELETE FROM stock_observations
      WHERE scan_id = ?
    `).run(id).changes;

    const scanDeleted = db.prepare(`
      DELETE FROM scans
      WHERE id = ?
    `).run(id).changes;

    return {
      scanDeleted,
      observationsDeleted,
      outcomesDeleted,
      rejectionsDeleted,
      forwardLabelsDeleted,
      priceHistorySnapshotsDeleted,
      dailyMarketFeaturesDeleted,
      shareStructureFeaturesDeleted,
      scoringSnapshotsDeleted,
      filingFeaturesDeleted,
      catalystEventsDeleted,
      evidenceItemsDeleted,
      catalystTagsDeleted: tagEventsDeleted + tagEvidenceDeleted
    };
  });

  return transaction(normalizedScanId);
}

module.exports = {
  OUTCOME_REFRESH_INTERVAL_HOURS,
  CATALYST_EVENT_TYPES,
  openDatabase,
  initializeDatabase,
  createPrompt2BTables,
  runAdditiveMigrations,
  connectDatabase,
  normalizeScanType,
  insertScan,
  getLatestProductionScan,
  findConsecutiveDuplicateProductionScan,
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
  getObservationsNeedingOutcomeUpdate,
  upsertFutureOutcome,
  listScans,
  listResearchScans,
  listResearchObservations,
  listCohortMetricRegistry,
  getAvailableCohortColumns,
  buildCohortComparison,
  safeMedian,
  safeAverage,
  safeBooleanRate,
  getResearchTickerDetail,
  getResearchScanDetail,
  getScanById,
  listScanObservations,
  getTickerHistory,
  listRejections,
  listOutcomes,
  getDebugDbStats,
  getResearchDbSummary,
  deleteScanCascade
};
