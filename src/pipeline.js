/**
 * This file orchestrates the end-to-end morning research scan by fetching the universe, enriching quotes, applying hard filters, scoring survivors, and persisting the final dashboard payload and daily artifacts.
 */

const fs = require("fs/promises");
const path = require("path");
const { createHash, randomUUID } = require("crypto");
const {
  APP_TIMEZONE,
  CACHE_DIR,
  RAW_CACHE_DIR,
  ALPHA_VANTAGE_API_KEY,
  MARKET_CAP_MIN,
  MARKET_CAP_MAX,
  PIPELINE_RUN_NOTICE_MIN_RESULTS,
  FIVE_DAY_LOOKBACK_TRADING_DAYS,
  THIRTY_DAY_AVG_LOOKBACK,
  NORMALIZED_CHART_LOOKBACK_DAYS,
  SPARKLINE_LOOKBACK_DAYS,
  DETAIL_CHART_LOOKBACK_DAYS,
  SEC_RELEVANCE_TERMS,
  ALPHA_VANTAGE_MAX_REQUESTS_PER_DAY,
  FIVE_DAY_GAIN_MIN_PCT,
  VOLUME_SPIKE_MIN,
  RECENCY_GATE_CALENDAR_DAYS,
  TOP_STOCK_COUNT,
  SCAN_VERSION,
  FINVIZ_SCREENERS,
  ALPHA_MARKET_CAP_MATCH_TOLERANCE_RATIO,
  SEC_RELEVANCE_RESULT_LIMIT,
  SEC_FILING_FEATURE_TEXT_FETCH_LIMIT,
  SEC_RECENT_FORMS_LOOKBACK,
  YAHOO_CANDIDATE_CONCURRENCY,
  SEC_ENRICHMENT_CONCURRENCY,
  SCORE_WEIGHTS,
  SECTOR_WHITELIST,
  RESEARCH_MARKET_CAP_MIN,
  RESEARCH_MARKET_CAP_MAX,
  RESEARCH_VOLUME_SPIKE_MIN,
  RESEARCH_FIVE_DAY_GAIN_MIN_PCT,
  RESEARCH_RECENCY_GATE_CALENDAR_DAYS,
  RESEARCH_MIN_PRICE,
  RESEARCH_MIN_AVG_DOLLAR_VOLUME,
  RESEARCH_MIN_SUPPORTING_SIGNALS
} = require("./config");
const { APP_NAME, APP_DESCRIPTION } = require("./constants");
const {
  ensureRuntimeDirectories,
  saveDailyResults,
  saveLatestResults,
  loadLatestResults,
  createRunId
} = require("./cacheStore");
const { logInfo, logError } = require("./logger");
const {
  fetchFinvizUniverse,
  fetchYahooQuoteSummary,
  fetchYahooHistory,
  fetchAlphaFundamentals,
  fetchAlphaEarnings,
  fetchSecCompanyTickers,
  fetchSecSubmissions,
  fetchSecFilingsRelevance,
  fetchSecFilingText
} = require("./fetcher");
const { normalizeSectorLabel } = require("./sectorMap");
const { buildStockLinks } = require("./linkBuilder");
const { rankStocks, scoreStock } = require("./scorer");
const { evaluateResearchQualification } = require("./researchQualification");
const {
  connectDatabase,
  insertScan,
  getLatestProductionScan,
  insertStockObservations,
  insertScanRejections,
  insertCatalystEvents,
  insertFilingFeatures,
  upsertPriceHistorySnapshots,
  insertDailyMarketFeatures,
  insertScoringSnapshots,
  upsertForwardLabels,
  listObservationRowsForScan
} = require("./db");
const {
  buildDailyMarketFeatureRows,
  buildScoringSnapshotRow,
  buildForwardLabelPlaceholder,
  buildSecDerivedCatalystEvents
} = require("./researchFeatures");
const {
  buildSecFilingFeatureRows,
  extractSecHitMetadata
} = require("./secFilingFeatures");
const { average, roundTo } = require("./utils/math");
const { calendarDayDiff, formatDateKey, formatIsoTimestamp } = require("./utils/dates");

const MANUAL_RUN_HEARTBEAT_PATH = path.join(CACHE_DIR, "last-manual-run.txt");
const NON_PRODUCTION_TRIGGER_PATTERN = /(validation|test|fixture|smoke)/i;
const VOLATILE_SCAN_HASH_KEYS = new Set([
  "id",
  "scanId",
  "scan_id",
  "runId",
  "requestId",
  "createdAt",
  "created_at",
  "updatedAt",
  "updated_at",
  "timestamp",
  "startedAt",
  "lastUpdated",
  "duration",
  "durationMs",
  "scanDurationMs",
  "log",
  "logs",
  "rawSnapshotPaths",
  "raw_snapshot_paths",
  "raw_snapshot_paths_json",
  "yahoo_snapshot_path",
  "finviz_snapshot_path",
  "alpha_vantage_snapshot_path",
  "sec_snapshot_path"
]);

function classifyScanType(trigger) {
  const normalizedTrigger = String(trigger || "").toLowerCase();
  if (normalizedTrigger.includes("validation")) {
    return "validation";
  }
  if (NON_PRODUCTION_TRIGGER_PATTERN.test(normalizedTrigger)) {
    return "test";
  }
  return "production";
}

function normalizeForResultHash(value) {
  if (Array.isArray(value)) {
    return value.map(normalizeForResultHash);
  }
  if (value && typeof value === "object") {
    return Object.keys(value)
      .filter((key) => !VOLATILE_SCAN_HASH_KEYS.has(key))
      .sort()
      .reduce((normalized, key) => {
        const nested = normalizeForResultHash(value[key]);
        if (nested !== undefined) {
          normalized[key] = nested;
        }
        return normalized;
      }, {});
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (value === undefined) {
    return undefined;
  }
  return value;
}

function computeScanResultHash(payload) {
  const normalized = normalizeForResultHash(payload);
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

function normalizeFingerprintNumber(value, decimals = 4) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? roundTo(numeric, decimals) : null;
}

function scoreComponent(stock, row, stockKey, rowKey) {
  return normalizeFingerprintNumber(
    stock?.score?.subScores?.[stockKey] ??
    stock?.[stockKey] ??
    row?.[rowKey]
  );
}

function normalizeResearchFingerprintRow(stock = {}, row = {}) {
  const ticker = String(stock.ticker || row.ticker || "").trim().toUpperCase();
  const normalizedSector = typeof stock.normalizedSector === "string"
    ? stock.normalizedSector
    : stock.normalizedSector?.label;
  const normalizedCategory = typeof stock.normalizedSector === "string"
    ? stock.normalizedSector
    : stock.normalizedSector?.category;
  const stock52wDistance = stock.distanceTo52WeekHighPct ??
    stock.distance_to_52w_high_pct ??
    calculateDistanceTo52WeekHighPct(stock);
  const normalized = {
    ticker,
    company: stock.companyName || stock.company_name || row.company_name || null,
    category: stock.matchedSectorCategory || stock.matched_sector_category || normalizedCategory || row.matched_sector_category || null,
    sector: normalizedSector || stock.sector || stock.sourceSector || row.sector || null,
    price: normalizeFingerprintNumber(stock.latestClose ?? stock.latestQuotePrice ?? stock.price ?? row.price),
    market_cap: normalizeFingerprintNumber(stock.marketCap ?? stock.market_cap ?? row.market_cap, 2),
    volume_spike: normalizeFingerprintNumber(stock.volumeSpike ?? stock.volume_spike ?? row.volume_spike),
    five_day_gain_pct: normalizeFingerprintNumber(stock.fiveDayReturnPct ?? stock.five_day_gain_pct ?? row.five_day_gain_pct),
    move_age_calendar_days: normalizeFingerprintNumber(stock.moveAgeCalendarDays ?? stock.move_age_calendar_days ?? row.move_age_calendar_days, 0),
    recency_days: normalizeFingerprintNumber(stock.recencyDays ?? stock.recency_days ?? row.recency_days, 0),
    total_score: normalizeFingerprintNumber(stock.score?.compositeScore ?? stock.total_score ?? row.total_score),
    volume_score: scoreComponent(stock, row, "volumeScore", "volume_score"),
    sector_relevance_score: scoreComponent(stock, row, "sectorRelevanceScore", "sector_relevance_score"),
    momentum_score: scoreComponent(stock, row, "momentumScore", "momentum_score"),
    freshness_score: scoreComponent(stock, row, "freshnessScore", "freshness_score"),
    sec_relevance_score: scoreComponent(stock, row, "filingScore", "sec_relevance_score"),
    confidence_score: scoreComponent(stock, row, "dataConfidenceScore", "confidence_score"),
    distance_to_52w_high_pct: normalizeFingerprintNumber(
      stock52wDistance ?? row.distance_to_52w_high_pct
    )
  };

  return Object.fromEntries(Object.entries(normalized).map(([key, value]) => [
    key,
    value === undefined || value === "" ? null : value
  ]));
}

function buildResearchFingerprintRows(observationStocks = [], observationRows = null) {
  const rowByTicker = new Map((observationRows || []).map((row) => [String(row.ticker || "").toUpperCase(), row]));
  return observationStocks
    .map((stock) => normalizeResearchFingerprintRow(stock, rowByTicker.get(String(stock.ticker || "").toUpperCase()) || {}))
    .filter((row) => row.ticker)
    .sort((left, right) => left.ticker.localeCompare(right.ticker));
}

function buildResearchFingerprintRowsFromObservationRows(observationRows = []) {
  return observationRows
    .map((row) => normalizeResearchFingerprintRow({}, row))
    .filter((row) => row.ticker)
    .sort((left, right) => left.ticker.localeCompare(right.ticker));
}

function computeResearchFingerprint(rows) {
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

function sameFingerprintRows(leftRows, rightRows) {
  return JSON.stringify(leftRows) === JSON.stringify(rightRows);
}

async function writeScanHeartbeat({ timestamp, pid, trigger, requestId }) {
  const contents = [
    `timestamp=${timestamp}`,
    `PID=${pid}`,
    `trigger=${trigger}`,
    `requestId=${requestId}`
  ].join("\n");

  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(MANUAL_RUN_HEARTBEAT_PATH, `${contents}\n`, "utf8");
}

function sliceRecent(historyRows, count) {
  return historyRows.slice(Math.max(0, historyRows.length - count));
}

function buildNormalizedSeries(historyRows, count) {
  const rows = sliceRecent(historyRows, count);
  if (!rows.length) {
    return [];
  }

  const baseline = rows[0].close || 1;

  return rows.map((row) => ({
    date: row.date,
    close: row.close,
    normalized: roundTo((row.close / baseline) * 100, 2),
    percentFromBaseline: roundTo(((row.close / baseline) - 1) * 100, 2)
  }));
}

function buildRecentFiveDayTable(historyRows) {
  return sliceRecent(historyRows, FIVE_DAY_LOOKBACK_TRADING_DAYS).map((row, index, rows) => {
    const previousClose = index === 0 ? row.close : rows[index - 1].close;
    return {
      date: row.date,
      close: roundTo(row.close, 2),
      volume: row.volume,
      dayChangePct: roundTo((((row.close / previousClose) - 1) || 0) * 100, 2)
    };
  });
}

function computeDerivedMetrics(historyRows) {
  const latestClose = historyRows.at(-1)?.close || 0;
  const latestVolume = historyRows.at(-1)?.volume || 0;
  const closeFiveDaysAgo = historyRows.at(-(FIVE_DAY_LOOKBACK_TRADING_DAYS + 1))?.close || 0;
  const trailingThirtyVolumes = historyRows
    .slice(Math.max(0, historyRows.length - (THIRTY_DAY_AVG_LOOKBACK + 1)), historyRows.length - 1)
    .map((row) => row.volume);
  const avg30dVolume = average(trailingThirtyVolumes);
  const fiveDayReturnPct = closeFiveDaysAgo > 0 ? ((latestClose / closeFiveDaysAgo) - 1) * 100 : 0;
  const latestDate = historyRows.at(-1)?.date || null;

  const moveStartCandidate = [...historyRows]
    .reverse()
    .find((row) => row.close <= latestClose / 1.2);
  const moveStartDate = moveStartCandidate?.date || latestDate;
  const moveAgeCalendarDays = moveStartDate && latestDate ? calendarDayDiff(moveStartDate, latestDate) : Number.MAX_SAFE_INTEGER;

  const recentFiveRows = sliceRecent(historyRows, FIVE_DAY_LOOKBACK_TRADING_DAYS + 1);
  const upDaysLast5 = recentFiveRows.slice(1).reduce((count, row, index) => {
    const previousClose = recentFiveRows[index].close;
    return count + (row.close > previousClose ? 1 : 0);
  }, 0);

  return {
    latestClose: roundTo(latestClose, 2),
    latestVolume,
    avg30dVolume: roundTo(avg30dVolume, 2),
    volumeSpike: avg30dVolume > 0 ? roundTo(latestVolume / avg30dVolume, 2) : 0,
    fiveDayReturnPct: roundTo(fiveDayReturnPct, 2),
    moveStartDate,
    moveAgeCalendarDays,
    upDaysLast5
  };
}

function buildMarketCapCrosscheck(alphaFundamentals, yahooMarketCap) {
  const alphaMarketCap = Number(alphaFundamentals?.MarketCapitalization || 0);
  if (!alphaMarketCap || !yahooMarketCap) {
    return false;
  }

  const gapRatio = Math.abs(alphaMarketCap - yahooMarketCap) / yahooMarketCap;
  return gapRatio <= ALPHA_MARKET_CAP_MATCH_TOLERANCE_RATIO;
}

function buildSecTickerLookup(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return new Map(
    rows.map((row) => [
      String(row[2] || "").toUpperCase(),
      {
        cik: row[0],
        companyName: row[1],
        exchange: row[3]
      }
    ])
  );
}

function calculateDistanceTo52WeekHighPct(stock) {
  if (!stock.fiftyTwoWeekHigh || stock.fiftyTwoWeekHigh <= 0 || !stock.latestClose) {
    return null;
  }

  return roundTo(((stock.fiftyTwoWeekHigh - stock.latestClose) / stock.fiftyTwoWeekHigh) * 100, 2);
}

async function listFilesRecursive(directoryPath) {
  let entries = [];
  try {
    entries = await fs.readdir(directoryPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listFilesRecursive(entryPath));
    } else {
      files.push(entryPath);
    }
  }
  return files;
}

async function collectRawSnapshotPaths(runId) {
  const files = await listFilesRecursive(RAW_CACHE_DIR);
  return files
    .filter((filePath) => path.basename(filePath).startsWith(runId))
    .reduce((snapshotPaths, filePath) => {
      const source = path.basename(path.dirname(filePath));
      if (!snapshotPaths[source]) {
        snapshotPaths[source] = [];
      }
      snapshotPaths[source].push(path.relative(path.dirname(RAW_CACHE_DIR), filePath));
      return snapshotPaths;
    }, {});
}

function findTickerSnapshotPath(rawSnapshotPaths, source, ticker) {
  const tickerPattern = String(ticker || "").toLowerCase();
  const paths = rawSnapshotPaths?.[source] || [];
  return paths.find((snapshotPath) => path.basename(snapshotPath).toLowerCase().includes(tickerPattern)) || null;
}

function buildScanSettings({ trigger, forceUniverseRefresh }) {
  return {
    trigger,
    forceUniverseRefresh,
    marketCapMin: MARKET_CAP_MIN,
    marketCapMax: MARKET_CAP_MAX,
    fiveDayGainMinPct: FIVE_DAY_GAIN_MIN_PCT,
    volumeSpikeMin: VOLUME_SPIKE_MIN,
    sectorRelevanceWeight: SCORE_WEIGHTS.sectorRelevanceMax,
    recencyGateCalendarDays: RECENCY_GATE_CALENDAR_DAYS,
    topStockCount: TOP_STOCK_COUNT,
    scanVersion: SCAN_VERSION,
    screeners: FINVIZ_SCREENERS.map((screener) => screener.name),
    researchMarketCapMin: RESEARCH_MARKET_CAP_MIN,
    researchMarketCapMax: RESEARCH_MARKET_CAP_MAX,
    researchVolumeSpikeMin: RESEARCH_VOLUME_SPIKE_MIN,
    researchFiveDayGainMinPct: RESEARCH_FIVE_DAY_GAIN_MIN_PCT,
    researchRecencyGateCalendarDays: RESEARCH_RECENCY_GATE_CALENDAR_DAYS,
    researchMinPrice: RESEARCH_MIN_PRICE,
    researchMinAvgDollarVolume: RESEARCH_MIN_AVG_DOLLAR_VOLUME,
    researchMinSupportingSignals: RESEARCH_MIN_SUPPORTING_SIGNALS
  };
}

function mapStockObservation({
  stock,
  scanId,
  observationDate,
  observationDatetime,
  sourceUniverse,
  screenerProfile,
  sourceHealth,
  rawSnapshotPaths
}) {
  const subScores = stock.score?.subScores || {};
  const degradedSources = Object.entries(sourceHealth || {})
    .filter(([, state]) => state === "degraded" || state === "stale-cache")
    .map(([source]) => source);
  const sectorMatchType = SECTOR_WHITELIST.includes(stock.normalizedSector) ? "weighted_preferred" : "weak_adjacent";

  return {
    scan_id: scanId,
    ticker: stock.ticker,
    company_name: stock.companyName || null,
    sector: stock.normalizedSector || null,
    industry: stock.sourceIndustry || null,
    matched_sector_category: stock.normalizedSector || null,
    sector_match_type: sectorMatchType,
    market_cap: stock.marketCap || null,
    price: stock.latestClose || stock.latestQuotePrice || null,
    latest_volume: stock.latestVolume || null,
    avg_30d_volume: stock.avg30dVolume || null,
    volume_spike: stock.volumeSpike || null,
    five_day_gain_pct: stock.fiveDayReturnPct || null,
    move_start_date: stock.moveStartDate || null,
    move_age_calendar_days: stock.moveAgeCalendarDays ?? null,
    recency_days: stock.moveAgeCalendarDays ?? null,
    total_score: stock.score?.compositeScore || 0,
    volume_score: subScores.volumeScore || 0,
    sector_relevance_score: subScores.sectorRelevanceScore || 0,
    momentum_score: subScores.momentumScore || 0,
    freshness_score: subScores.freshnessScore || 0,
    sec_relevance_score: subScores.filingScore || 0,
    confidence_score: subScores.dataConfidenceScore || 0,
    score_breakdown_json: JSON.stringify(subScores),
    distance_to_52w_high_pct: calculateDistanceTo52WeekHighPct(stock),
    source_universe: sourceUniverse,
    screener_profile: screenerProfile,
    rank_in_scan: stock.rankInScan || null,
    displayed_on_dashboard: stock.displayedOnDashboard ? 1 : 0,
    source_confidence_json: JSON.stringify({
      alphaMatchedYahooMarketCap: Boolean(stock.alphaMatchedYahooMarketCap),
      alphaReturnedEarningsData: Boolean(stock.alphaReturnedEarningsData),
      sectorConfirmedAcrossSources: Boolean(stock.sectorConfirmedAcrossSources)
    }),
    degraded_source_notes: degradedSources.length ? degradedSources.join(",") : null,
    yahoo_snapshot_path: findTickerSnapshotPath(rawSnapshotPaths, "yahoo", stock.ticker),
    finviz_snapshot_path: null,
    alpha_vantage_snapshot_path: findTickerSnapshotPath(rawSnapshotPaths, "alpha-vantage", stock.ticker),
    sec_snapshot_path: findTickerSnapshotPath(rawSnapshotPaths, "sec", stock.ticker),
    observation_tier: stock.researchAssessment?.observationTier || (stock.displayedOnDashboard ? "dashboard" : null),
    is_dashboard_qualified: stock.researchAssessment?.isDashboardQualified ? 1 : 0,
    is_research_qualified: stock.researchAssessment?.isResearchQualified ? 1 : 0,
    is_near_miss: stock.researchAssessment?.isNearMiss ? 1 : 0,
    failed_rules_json: JSON.stringify(stock.researchAssessment?.failedRules || []),
    passed_rules_json: JSON.stringify(stock.researchAssessment?.passedRules || []),
    near_miss_reason: stock.researchAssessment?.nearMissReason || null,
    research_supporting_signal_count: stock.researchAssessment?.researchSupportingSignalCount ?? null,
    avg_30d_dollar_volume: stock.researchAssessment?.avg30dDollarVolume ?? null,
    observation_date: observationDate,
    observation_datetime: observationDatetime,
    timestamp: observationDatetime
  };
}

function buildResearchObservationsForPersistence(enrichedCandidates, dashboardQualifiedStocks = []) {
  const dashboardTickers = new Set(dashboardQualifiedStocks.map((stock) => stock.ticker));
  return enrichedCandidates
    .filter((stock) => !dashboardTickers.has(stock.ticker))
    .map((stock) => {
      const score = stock.score || scoreStock(stock);
      const researchAssessment = evaluateResearchQualification({
        ...stock,
        score
      });
      return {
        ...stock,
        score,
        researchAssessment
      };
    })
    .filter((stock) =>
      stock.researchAssessment.observationTier === "research" ||
      stock.researchAssessment.observationTier === "near_miss"
    );
}

function markQualifiedForPersistence(qualifiedStocks, topStockCount = TOP_STOCK_COUNT) {
  return qualifiedStocks.map((stock, index) => {
    const rankInScan = index + 1;
    return {
      ...stock,
      rankInScan,
      displayedOnDashboard: rankInScan <= topStockCount
    };
  });
}

function buildGateRejection(stock, gateName, failedReason, measuredValue, requiredThreshold, timestamp) {
  return {
    ticker: stock.ticker,
    company_name: stock.companyName || null,
    failed_gate_name: gateName,
    failed_reason: failedReason,
    measured_value: Number.isFinite(Number(measuredValue)) ? Number(measuredValue) : null,
    required_threshold: String(requiredThreshold),
    timestamp
  };
}

function buildPriceHistorySnapshotRows(stocks = [], {
  scanId = null,
  observationByTicker = new Map(),
  source = "yahoo"
} = {}) {
  return stocks.flatMap((stock) => {
    const ticker = String(stock?.ticker || "").trim().toUpperCase();
    const historyRows = Array.isArray(stock?.history90d) ? stock.history90d : [];
    const observation = observationByTicker.get(ticker) || null;

    if (!ticker || !historyRows.length) {
      return [];
    }

    return historyRows
      .map((row) => {
        const date = row?.date ? String(row.date).slice(0, 10) : "";
        const open = Number(row?.open);
        const high = Number(row?.high);
        const low = Number(row?.low);
        const close = Number(row?.close);
        const adjustedClose = Number(row?.adjustedClose ?? row?.adjClose ?? row?.adjusted_close);
        const volume = Number(row?.volume);

        if (!date || [open, high, low, close, volume].some((value) => !Number.isFinite(value))) {
          return null;
        }

        return {
          stock_id: null,
          ticker,
          date,
          open,
          high,
          low,
          close,
          adjusted_close: Number.isFinite(adjustedClose) ? adjustedClose : null,
          volume,
          source,
          scan_id: scanId,
          observation_id: observation?.id || null
        };
      })
      .filter(Boolean);
  });
}

function shouldPreserveLatestCacheForEmptyRun({
  resultsPayload,
  previousLatest
}) {
  const previousStocks = Array.isArray(previousLatest?.stocks) ? previousLatest.stocks : [];
  if (!previousStocks.length || resultsPayload.stocks.length > 0) {
    return false;
  }

  return true;
}

function buildPreservedLatestPayload(previousLatest, attemptedResultsPayload) {
  return {
    ...previousLatest,
    sourceHealth: attemptedResultsPayload.sourceHealth,
    preservedLatestCache: true,
    preservedFromRunId: previousLatest.runId || null,
    lastAttemptedRun: {
      runId: attemptedResultsPayload.runId,
      startedAt: attemptedResultsPayload.startedAt,
      lastUpdated: attemptedResultsPayload.lastUpdated,
      trigger: attemptedResultsPayload.trigger,
      sourceHealth: attemptedResultsPayload.sourceHealth,
      filterCounts: attemptedResultsPayload.filterCounts,
      notice: attemptedResultsPayload.notice
    },
    notice: [
      "Latest dashboard preserved from the last non-empty successful scan because the newest scan produced no dashboard cards.",
      previousLatest.notice || ""
    ].filter(Boolean).join(" ")
  };
}

async function persistPrompt2BResearchTables({
  db,
  scanId,
  scanSettings,
  observationStocks,
  benchmarkHistories = {},
  logError
}) {
  const observationRows = listObservationRowsForScan(db, scanId);
  const observationByTicker = new Map(observationRows.map((row) => [row.ticker, row]));
  const dailyMarketFeatureRows = [];
  const scoringSnapshotRows = [];
  const forwardLabelRows = [];
  const catalystEventRows = [];
  const filingFeatureRows = [];

  for (const stock of observationStocks) {
    const observation = observationByTicker.get(stock.ticker);
    if (!observation) {
      continue;
    }

    try {
      dailyMarketFeatureRows.push(
        ...buildDailyMarketFeatureRows(stock, {
          scanId,
          stockObservationId: observation.id,
          observationDate: observation.observation_date,
          benchmarkHistories
        })
      );
    } catch (error) {
      await logError("SQLite Prompt 2B daily market feature calculation failed; skipping ticker.", error, {
        scanId,
        ticker: stock.ticker,
        stockObservationId: observation.id
      });
    }

    try {
      const scoringSnapshotRow = buildScoringSnapshotRow(stock, observation, scanSettings, {
        benchmarkHistories
      });
      scoringSnapshotRows.push(scoringSnapshotRow);
      const missingInputs = scoringSnapshotRow.missing_inputs_json
        ? JSON.parse(scoringSnapshotRow.missing_inputs_json)
        : null;
      if (missingInputs?.error === "v1_experimental_scoring_failed") {
        await logError(
          "SQLite Prompt 2B v1 experimental scoring failed; inserted base scoring snapshot row.",
          new Error(missingInputs.errorMessage || "v1 experimental scoring failed"),
          {
            scanId,
            ticker: stock.ticker,
            stockObservationId: observation.id
          }
        );
      }
    } catch (error) {
      await logError("SQLite Prompt 2B scoring snapshot row construction failed; skipping ticker.", error, {
        scanId,
        ticker: stock.ticker,
        stockObservationId: observation.id
      });
    }
    forwardLabelRows.push(buildForwardLabelPlaceholder(observation));
    try {
      catalystEventRows.push(...buildSecDerivedCatalystEvents(stock, observation));
    } catch (error) {
      await logError("SQLite catalyst event construction failed; skipping ticker.", error, {
        scanId,
        ticker: stock.ticker,
        stockObservationId: observation.id
      });
    }

    try {
      filingFeatureRows.push(...buildSecFilingFeatureRows({
        stock,
        observation,
        scanId
      }));
    } catch (error) {
      await logError("SQLite SEC filing feature construction failed; skipping ticker.", error, {
        scanId,
        ticker: stock.ticker,
        stockObservationId: observation.id
      });
    }
  }

  const summary = {
    dailyMarketFeaturesWritten: 0,
    scoringSnapshotsWritten: 0,
    forwardLabelsWritten: 0,
    catalystEventsWritten: 0,
    filingFeaturesAttempted: 0,
    filingFeaturesWritten: 0
  };

  try {
    summary.dailyMarketFeaturesWritten = insertDailyMarketFeatures(db, dailyMarketFeatureRows);
  } catch (error) {
    await logError("SQLite Prompt 2B daily market feature insert failed; continuing.", error, {
      scanId,
      rows: dailyMarketFeatureRows.length
    });
  }

  try {
    summary.scoringSnapshotsWritten = insertScoringSnapshots(db, scoringSnapshotRows);
  } catch (error) {
    await logError("SQLite Prompt 2B scoring snapshot insert failed; continuing.", error, {
      scanId,
      rows: scoringSnapshotRows.length
    });
  }

  try {
    summary.forwardLabelsWritten = upsertForwardLabels(db, forwardLabelRows);
  } catch (error) {
    await logError("SQLite Prompt 2B forward label insert failed; continuing.", error, {
      scanId,
      rows: forwardLabelRows.length
    });
  }

  try {
    summary.catalystEventsWritten = insertCatalystEvents(db, catalystEventRows);
  } catch (error) {
    await logError("SQLite catalyst event insert failed; continuing.", error, {
      scanId,
      rows: catalystEventRows.length
    });
  }

  try {
    const filingFeatureSummary = insertFilingFeatures(db, filingFeatureRows);
    summary.filingFeaturesAttempted = filingFeatureSummary.attemptedRows;
    summary.filingFeaturesWritten = filingFeatureSummary.insertedRows;
  } catch (error) {
    await logError("SQLite SEC filing feature insert failed; continuing.", error, {
      scanId,
      rows: filingFeatureRows.length
    });
  }

  return summary;
}

async function persistScanObservations({
  scanSettings,
  trigger,
  observationDate,
  observationDatetime,
  sourceUniverse,
  screenerProfile,
  observationStocks,
  dashboardShownCount,
  filterCounts,
  sourceHealth,
  rawSnapshotPaths,
  rejections,
  priceHistoryStocks = [],
  benchmarkHistories = {},
  logError,
  databasePath = null
}) {
  let db = null;
  let scanId = null;
  let observationsWritten = 0;
  let rejectionsWritten = 0;
  let prompt2BWriteSummary = {
    dailyMarketFeaturesWritten: 0,
    scoringSnapshotsWritten: 0,
    forwardLabelsWritten: 0,
    catalystEventsWritten: 0,
    filingFeaturesAttempted: 0,
    filingFeaturesWritten: 0
  };
  let priceHistorySnapshotsWritten = 0;
  const scanType = classifyScanType(trigger);
  const resultHash = computeScanResultHash({
    scan_version: SCAN_VERSION,
    scan_settings: scanSettings,
    qualified_survivor_count: filterCounts.dashboardQualifiedCount ?? 0,
    dashboard_shown_count: dashboardShownCount,
    total_universe_count: filterCounts.universe,
    after_market_cap_count: filterCounts.afterMarketCap,
    after_momentum_count: filterCounts.afterMomentum,
    after_volume_count: filterCounts.afterVolume,
    after_recency_count: filterCounts.afterRecency,
    filter_counts: filterCounts,
    source_status: sourceHealth,
    degraded_sources: Object.entries(sourceHealth)
      .filter(([, state]) => state === "degraded" || state === "stale-cache")
      .map(([source, state]) => ({ source, state })),
    observation_stocks: observationStocks,
    rejections
  });
  const researchFingerprintRows = buildResearchFingerprintRows(observationStocks);
  const researchFingerprint = computeResearchFingerprint(researchFingerprintRows);

  try {
    db = databasePath ? connectDatabase(databasePath) : connectDatabase();
  } catch (error) {
    await logError("SQLite initialization failed; continuing with JSON cache/results.", error, {
      observationStocks: observationStocks.length
    });
    return { scanId: null, observationsWritten, rejectionsWritten };
  }

  try {
    let duplicateScan = null;
    if (scanType === "production") {
      try {
        const latestProductionScan = getLatestProductionScan(db);
        if (latestProductionScan?.research_fingerprint) {
          duplicateScan = latestProductionScan.research_fingerprint === researchFingerprint
            ? latestProductionScan
            : null;
        } else if (latestProductionScan) {
          const previousObservationRows = listObservationRowsForScan(db, latestProductionScan.id);
          const previousFingerprintRows = buildResearchFingerprintRowsFromObservationRows(previousObservationRows);
          duplicateScan = sameFingerprintRows(previousFingerprintRows, researchFingerprintRows)
            ? latestProductionScan
            : null;
        }
      } catch (error) {
        await logError("Research duplicate comparison failed; continuing with SQLite persistence.", error, {
          observationStocks: observationStocks.length
        });
      }
    }

    if (duplicateScan) {
      await logInfo("Research persistence skipped: duplicate of previous scan", {
        duplicateOfScanId: duplicateScan.id,
        researchFingerprint
      });
      db.close();
      return {
        scanId: duplicateScan.id,
        observationsWritten,
        rejectionsWritten,
        duplicateSkipped: true,
        duplicateOfScanId: duplicateScan.id,
        resultHash,
        researchFingerprint,
        priceHistorySnapshotsWritten,
        ...prompt2BWriteSummary
      };
    }

    scanId = insertScan(db, {
      timestamp: observationDatetime,
      trigger_source: trigger,
      scan_version: SCAN_VERSION,
      scan_type: scanType,
      result_hash: resultHash,
      research_fingerprint: researchFingerprint,
      scan_settings: scanSettings,
      market_regime_placeholder: null,
      qualified_survivor_count: filterCounts.dashboardQualifiedCount ?? 0,
      dashboard_shown_count: dashboardShownCount,
      total_universe_count: filterCounts.universe,
      after_market_cap_count: filterCounts.afterMarketCap,
      after_momentum_count: filterCounts.afterMomentum,
      after_volume_count: filterCounts.afterVolume,
      after_recency_count: filterCounts.afterRecency,
      config_snapshot: scanSettings,
      filter_counts: filterCounts,
      source_status: sourceHealth,
      degraded_sources: Object.entries(sourceHealth)
        .filter(([, state]) => state === "degraded" || state === "stale-cache")
        .map(([source, state]) => ({ source, state })),
      error_summary: [],
      raw_snapshot_paths: rawSnapshotPaths
    });
  } catch (error) {
    await logError("SQLite scan row insert failed; continuing with JSON cache/results.", error, {
      observationStocks: observationStocks.length
    });
    db.close();
    return { scanId: null, observationsWritten, rejectionsWritten };
  }

  try {
    const rows = observationStocks.map((stock) =>
      mapStockObservation({
        stock,
        scanId,
        observationDate,
        observationDatetime,
        sourceUniverse,
        screenerProfile,
        sourceHealth,
        rawSnapshotPaths
      })
    );
    observationsWritten = insertStockObservations(db, rows);
  } catch (error) {
    await logError("SQLite stock observation insert failed; continuing with JSON cache/results.", error, {
      scanId,
      observationStocks: observationStocks.length
    });
  }

  try {
    rejectionsWritten = insertScanRejections(
      db,
      rejections.map((rejection) => ({
        ...rejection,
        scan_id: scanId
      }))
    );
  } catch (error) {
    await logError("SQLite scan rejection insert failed; continuing with JSON cache/results.", error, {
      scanId,
      rejections: rejections.length
    });
  }

  try {
    if (observationsWritten > 0) {
      prompt2BWriteSummary = await persistPrompt2BResearchTables({
        db,
        scanId,
        scanSettings,
        observationStocks,
        benchmarkHistories,
        logError
      });
    }
  } catch (error) {
    await logError("SQLite Prompt 2B research persistence failed; continuing with completed scan.", error, {
      scanId,
      observationStocks: observationStocks.length
    });
  }

  try {
    const observationRows = observationsWritten > 0 ? listObservationRowsForScan(db, scanId) : [];
    const observationByTicker = new Map(observationRows.map((row) => [String(row.ticker || "").toUpperCase(), row]));
    const priceHistoryRows = buildPriceHistorySnapshotRows(priceHistoryStocks, {
      scanId,
      observationByTicker,
      source: "yahoo"
    });
    priceHistorySnapshotsWritten = upsertPriceHistorySnapshots(db, priceHistoryRows);
  } catch (error) {
    await logError("SQLite raw price history insert failed; continuing with completed scan.", error, {
      scanId,
      priceHistoryStocks: priceHistoryStocks.length
    });
  } finally {
    db.close();
  }

  return {
    scanId,
    observationsWritten,
    rejectionsWritten,
    duplicateSkipped: false,
    resultHash,
    researchFingerprint,
    priceHistorySnapshotsWritten,
    ...prompt2BWriteSummary
  };
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      try {
        results[currentIndex] = await mapper(items[currentIndex], currentIndex);
      } catch {
        results[currentIndex] = null;
      }
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.allSettled(Array.from({ length: workerCount }, () => worker()));

  return results;
}

async function buildSecFilingFeatureSources(secHits = [], { runId, ticker, logError }) {
  const hits = Array.isArray(secHits) ? secHits : [];
  const limit = Math.max(0, Math.min(SEC_RELEVANCE_RESULT_LIMIT, SEC_FILING_FEATURE_TEXT_FETCH_LIMIT));
  const sources = [];

  for (const hit of hits.slice(0, limit)) {
    const metadata = extractSecHitMetadata(hit);
    if (!metadata.filing_url) {
      sources.push({ hit, filingText: null, fetchError: null });
      continue;
    }

    try {
      const filingText = await fetchSecFilingText(metadata.filing_url, {
        runId,
        name: `${ticker}-${metadata.accession_number || metadata.filing_id}-filing-text`
      });
      sources.push({ hit, filingText, fetchError: null });
    } catch (error) {
      await logError("SEC filing text fetch failed; continuing with metadata-only filing feature.", error, {
        runId,
        ticker,
        filingUrl: metadata.filing_url,
        accessionNumber: metadata.accession_number,
        recoverable: true,
        pipelineWillExit: false
      });
      sources.push({ hit, filingText: null, fetchError: error });
    }
  }

  hits.slice(limit).forEach((hit) => {
    sources.push({ hit, filingText: null, fetchError: null });
  });

  return sources;
}

async function enrichCandidateFromYahoo(candidate, runId) {
  const quoteSummary = await fetchYahooQuoteSummary(candidate.ticker, { runId });
  const history = await fetchYahooHistory(candidate.ticker, { runId });

  const profile = quoteSummary?.assetProfile || {};
  const price = quoteSummary?.price || {};
  const summaryDetail = quoteSummary?.summaryDetail || {};
  const defaultKeyStatistics = quoteSummary?.defaultKeyStatistics || {};

  const normalizedSector = normalizeSectorLabel({
    sector: candidate.sector,
    industry: candidate.industry,
    companyName: candidate.companyName,
    businessSummary: profile.longBusinessSummary,
    profileSector: profile.sector
  });

  return {
    ticker: candidate.ticker,
    companyName: price.longName || price.shortName || candidate.companyName,
    sourceSector: candidate.sector,
    sourceIndustry: candidate.industry,
    normalizedSector,
    marketCap: Number(price.marketCap || defaultKeyStatistics.marketCap || 0),
    floatShares: Number(defaultKeyStatistics.floatShares || 0) || null,
    sharesOutstanding: Number(defaultKeyStatistics.sharesOutstanding || price.sharesOutstanding || 0) || null,
    fiftyTwoWeekHigh: Number(summaryDetail.fiftyTwoWeekHigh || 0),
    history90d: sliceRecent(history, DETAIL_CHART_LOOKBACK_DAYS),
    sparkline7d: buildNormalizedSeries(history, SPARKLINE_LOOKBACK_DAYS),
    normalized30d: buildNormalizedSeries(history, NORMALIZED_CHART_LOOKBACK_DAYS),
    businessSummary: profile.longBusinessSummary || "",
    profileSector: profile.sector || "",
    priceCurrency: price.currency || "USD",
    latestQuotePrice: Number(price.regularMarketPrice || 0),
    links: buildStockLinks(candidate.ticker)
  };
}

async function fetchBenchmarkHistories(runId) {
  const entries = await Promise.allSettled([
    fetchYahooHistory("SPY", { runId }),
    fetchYahooHistory("QQQ", { runId })
  ]);
  const benchmarks = { spy: [], qqq: [] };

  if (entries[0].status === "fulfilled") {
    benchmarks.spy = entries[0].value;
  } else {
    await logError("Benchmark history fetch failed for SPY; continuing without SPY relative strength.", entries[0].reason, {
      runId,
      ticker: "SPY"
    });
  }

  if (entries[1].status === "fulfilled") {
    benchmarks.qqq = entries[1].value;
  } else {
    await logError("Benchmark history fetch failed for QQQ; continuing without QQQ relative strength.", entries[1].reason, {
      runId,
      ticker: "QQQ"
    });
  }

  return benchmarks;
}

async function runPipeline({
  trigger = "manual",
  forceUniverseRefresh = false,
  requestId = randomUUID(),
  onPipelineEntered = null
} = {}) {
  console.log("==============================");
  console.log("PIPELINE EXECUTION STARTED");
  console.log(new Date().toISOString());
  console.log("PID:", process.pid);
  console.log("==============================");
  console.log("Request ID:", requestId);
  console.log("Trigger:", trigger);

  if (typeof onPipelineEntered === "function") {
    await onPipelineEntered({ trigger, requestId, pid: process.pid });
  } else {
    await logInfo("Manual scan debug 4: inside pipeline first line.", {
      trigger,
      requestId,
      pid: process.pid
    });
  }
  await ensureRuntimeDirectories();

  const runId = createRunId();
  const runDateKey = formatDateKey(new Date(), APP_TIMEZONE);
  const startedAt = formatIsoTimestamp();
  const scanStartedMs = Date.now();
  const scanSettings = buildScanSettings({ trigger, forceUniverseRefresh });
  const screenerProfile = FINVIZ_SCREENERS.map((screener) => screener.name).join(",");

  try {
    await writeScanHeartbeat({
      timestamp: startedAt,
      pid: process.pid,
      trigger,
      requestId
    });
  } catch (error) {
    console.error("Failed to write scan heartbeat file.", error);
    await logError("Failed to write scan heartbeat file.", error, {
      runId,
      trigger,
      requestId,
      pid: process.pid
    });
  }

  await logInfo("Starting stock research pipeline.", { runId, trigger, requestId, pid: process.pid });

  const sourceHealth = {
    finviz: "pending",
    yahoo: "pending",
    alphaVantage: ALPHA_VANTAGE_API_KEY ? "pending" : "not_configured",
    sec: "pending"
  };

  const filterCounts = {
    universe: 0,
    afterSector: 0,
    afterMarketCap: 0,
    afterMomentum: 0,
    afterVolume: 0,
    afterRecency: 0,
    qualified: 0
  };
  const scanRejections = [];

  try {
    const universePayload = await fetchFinvizUniverse({
      runId,
      logInfo,
      logError,
      forceRefresh: forceUniverseRefresh
    });
    sourceHealth.finviz = "ok";
    filterCounts.universe = universePayload.stocks.length;
    await logInfo("Universe loaded.", {
      source: universePayload.source,
      totalUniverseSize: filterCounts.universe,
      survivors: filterCounts.universe
    });

    let secTickerPayload = { data: [] };
    try {
      secTickerPayload = await fetchSecCompanyTickers({ runId });
      sourceHealth.sec = "ok";
    } catch (error) {
      sourceHealth.sec = "degraded";
      await logError("SEC company ticker lookup failed; continuing without CIK lookup.", error, {
        runId,
        recoverable: true,
        pipelineWillExit: false
      });
    }
    const secTickerLookup = buildSecTickerLookup(secTickerPayload);

    const finvizTargetUniverse = universePayload.stocks;
    await logInfo("Carried Finviz universe into enrichment before sector filtering.", {
      survivors: finvizTargetUniverse.length,
      preferredSectorHints: universePayload.stocks.filter((stock) => stock.finvizSectorHint).length
    });

    const yahooEnrichedCandidates = (
      await mapWithConcurrency(
        finvizTargetUniverse,
        YAHOO_CANDIDATE_CONCURRENCY,
        async (candidate) => {
          try {
            const enrichedCandidate = await enrichCandidateFromYahoo(candidate, runId);
            if (!enrichedCandidate.history90d.length) {
              return null;
            }

            const metrics = computeDerivedMetrics(enrichedCandidate.history90d);
            return {
              ...enrichedCandidate,
              ...metrics
            };
          } catch (error) {
            sourceHealth.yahoo = "degraded";
            await logError("Yahoo enrichment failed for candidate; skipping symbol.", error, {
              ticker: candidate.ticker
            });
            return null;
          }
        }
      )
    ).filter(Boolean);

    if (sourceHealth.yahoo === "pending") {
      sourceHealth.yahoo = "ok";
    }
    await logInfo("Yahoo enrichment complete.", { survivors: yahooEnrichedCandidates.length });

    const sectorFiltered = yahooEnrichedCandidates.filter((stock) => {
      const passed = SECTOR_WHITELIST.includes(stock.normalizedSector);
      if (!passed) {
        scanRejections.push(buildGateRejection(
          stock,
          "sector",
          "sector_not_ai_related",
          stock.normalizedSector,
          SECTOR_WHITELIST.join(","),
          startedAt
        ));
      }
      return passed;
    });
    filterCounts.afterSector = sectorFiltered.length;
    await logInfo("Applied AI-related sector filter.", {
      survivors: filterCounts.afterSector,
      sectorWhitelist: SECTOR_WHITELIST
    });

    const marketCapFiltered = sectorFiltered.filter((stock) => {
      const passed = stock.marketCap >= MARKET_CAP_MIN && stock.marketCap <= MARKET_CAP_MAX;
      if (!passed) {
        scanRejections.push(buildGateRejection(
          stock,
          "market_cap",
          "market_cap_out_of_range",
          stock.marketCap,
          `${MARKET_CAP_MIN}-${MARKET_CAP_MAX}`,
          startedAt
        ));
      }
      return passed;
    });
    filterCounts.afterMarketCap = marketCapFiltered.length;
    await logInfo("Applied market-cap filter.", { survivors: filterCounts.afterMarketCap });

    const momentumFiltered = marketCapFiltered.filter((stock) => {
      const passed = stock.fiveDayReturnPct >= FIVE_DAY_GAIN_MIN_PCT;
      if (!passed) {
        scanRejections.push(buildGateRejection(
          stock,
          "momentum",
          "five_day_gain_below_threshold",
          stock.fiveDayReturnPct,
          FIVE_DAY_GAIN_MIN_PCT,
          startedAt
        ));
      }
      return passed;
    });
    filterCounts.afterMomentum = momentumFiltered.length;
    await logInfo("Applied 5-day momentum filter.", { survivors: filterCounts.afterMomentum });

    const volumeFiltered = momentumFiltered.filter((stock) => {
      const passed = stock.volumeSpike >= VOLUME_SPIKE_MIN;
      if (!passed) {
        scanRejections.push(buildGateRejection(
          stock,
          "volume",
          "volume_spike_below_threshold",
          stock.volumeSpike,
          VOLUME_SPIKE_MIN,
          startedAt
        ));
      }
      return passed;
    });
    filterCounts.afterVolume = volumeFiltered.length;
    await logInfo("Applied volume-spike filter.", { survivors: filterCounts.afterVolume });

    const recencyFiltered = volumeFiltered.filter((stock) => {
      const passed = stock.moveAgeCalendarDays <= RECENCY_GATE_CALENDAR_DAYS;
      if (!passed) {
        scanRejections.push(buildGateRejection(
          stock,
          "recency",
          "move_started_too_long_ago",
          stock.moveAgeCalendarDays,
          RECENCY_GATE_CALENDAR_DAYS,
          startedAt
        ));
      }
      return passed;
    });
    filterCounts.afterRecency = recencyFiltered.length;
    await logInfo("Applied recency gate.", { survivors: filterCounts.afterRecency });

    const secEnrichedCandidates = await mapWithConcurrency(
      recencyFiltered,
      SEC_ENRICHMENT_CONCURRENCY,
      async (stock) => {
        const secCompany = secTickerLookup.get(stock.ticker);
        let secSearch = {
          url: `${buildStockLinks(stock.ticker).sec}`,
          hits: [],
          matchedTerms: [],
          hitCount: 0
        };
        let secFilingFeatureSources = [];
        let hasRecentEightKOrTenQHit = false;

        try {
          if (secCompany?.cik) {
            const submissions = await fetchSecSubmissions(secCompany.cik, { runId });
            const recentForms = Array.isArray(submissions?.filings?.recent?.form)
              ? submissions.filings.recent.form
              : [];
            hasRecentEightKOrTenQHit = recentForms
              .slice(0, SEC_RECENT_FORMS_LOOKBACK)
              .some((form) => form === "8-K" || form === "10-Q");
          }

          secSearch = await fetchSecFilingsRelevance(
            stock.ticker,
            stock.companyName,
            SEC_RELEVANCE_TERMS,
            { runId }
          );
          secFilingFeatureSources = await buildSecFilingFeatureSources(
            secSearch.hits.slice(0, SEC_RELEVANCE_RESULT_LIMIT),
            { runId, ticker: stock.ticker, logError }
          );
        } catch (error) {
          sourceHealth.sec = "degraded";
          await logError("SEC enrichment failed; keeping stock with zero filing score.", error, {
            ticker: stock.ticker
          });
        }

        return {
          ...stock,
          secRelevantHitCount: secSearch.hitCount,
          secMatchedTerms: secSearch.matchedTerms,
          secFilingSearchUrl: secSearch.url,
          secHits: secSearch.hits.slice(0, SEC_RELEVANCE_RESULT_LIMIT),
          secFilingFeatureSources,
          hasRecentEightKOrTenQHit
        };
      }
    );

    await logInfo("SEC enrichment complete.", { survivors: secEnrichedCandidates.length });

    const preliminaryRanked = rankStocks(
      secEnrichedCandidates.map((stock) => ({
        ...stock,
        alphaMatchedYahooMarketCap: false,
        alphaReturnedEarningsData: false,
        sectorConfirmedAcrossSources: Boolean(stock.profileSector)
      }))
    );

    const alphaEligibleCandidates = preliminaryRanked.slice(
      0,
      Math.floor(ALPHA_VANTAGE_MAX_REQUESTS_PER_DAY / 2)
    );
    const alphaByTicker = new Map();

    if (ALPHA_VANTAGE_API_KEY && alphaEligibleCandidates.length) {
      for (const stock of alphaEligibleCandidates) {
        try {
          const overview = await fetchAlphaFundamentals(stock.ticker, ALPHA_VANTAGE_API_KEY, { runId });
          const earnings = await fetchAlphaEarnings(stock.ticker, ALPHA_VANTAGE_API_KEY, { runId });

          alphaByTicker.set(stock.ticker, { overview, earnings });
        } catch (error) {
          sourceHealth.alphaVantage = "degraded";
          await logError("Alpha Vantage crosscheck failed; continuing without alpha confidence points.", error, {
            ticker: stock.ticker
          });
          break;
        }
      }
    }

    if (sourceHealth.alphaVantage === "pending") {
      sourceHealth.alphaVantage = "ok";
    }

    const scoredCandidates = secEnrichedCandidates.map((stock) => {
      const alpha = alphaByTicker.get(stock.ticker);
      const alphaOverview = alpha?.overview || null;
      const alphaEarnings = alpha?.earnings || null;

      const stockWithConfidenceFlags = {
        ...stock,
        alphaMatchedYahooMarketCap: buildMarketCapCrosscheck(alphaOverview, stock.marketCap),
        alphaReturnedEarningsData: Boolean(alphaEarnings?.quarterlyEarnings?.length),
        sectorConfirmedAcrossSources:
          Boolean(alphaOverview?.Sector) &&
          normalizeSectorLabel({
            sector: alphaOverview.Sector,
            industry: alphaOverview.Industry,
            companyName: stock.companyName,
            businessSummary: stock.businessSummary
          }) === stock.normalizedSector
      };

      const score = scoreStock(stockWithConfidenceFlags);
      return {
        ...stockWithConfidenceFlags,
        score,
        marketCapDisplay: stock.marketCap,
        recentFiveDayTable: buildRecentFiveDayTable(stock.history90d),
        rawDataPoints: {
          marketCap: stock.marketCap,
          latestVolume: stock.latestVolume,
          avg30dVolume: stock.avg30dVolume,
          volumeSpike: stock.volumeSpike,
          latestClose: stock.latestClose,
          fiveDayReturnPct: stock.fiveDayReturnPct,
          moveStartDate: stock.moveStartDate,
          moveAgeCalendarDays: stock.moveAgeCalendarDays
        },
        alphaOverview,
        alphaEarnings
      };
    });

    const qualifiedForPersistence = markQualifiedForPersistence(
      scoredCandidates
        .filter((stock) => stock.score.qualified)
        .sort((left, right) => right.score.compositeScore - left.score.compositeScore)
        .map((stock) => ({
          ...stock,
          researchAssessment: evaluateResearchQualification(stock, { dashboardQualified: true })
        }))
    );

    const researchForPersistence = buildResearchObservationsForPersistence(
      yahooEnrichedCandidates,
      qualifiedForPersistence
    );
    const observationStocks = qualifiedForPersistence.concat(researchForPersistence);
    const researchObservationCount = researchForPersistence
      .filter((stock) => stock.researchAssessment.observationTier === "research").length;
    const nearMissCount = researchForPersistence
      .filter((stock) => stock.researchAssessment.observationTier === "near_miss").length;

    const finalRanked = qualifiedForPersistence
      .slice(0, TOP_STOCK_COUNT)
      .map((stock, index) => ({
        ...stock,
        rank: index + 1
      }));

    filterCounts.qualified = qualifiedForPersistence.length;
    filterCounts.dashboardShown = finalRanked.length;
    filterCounts.dashboardQualifiedCount = qualifiedForPersistence.length;
    filterCounts.researchObservationCount = researchObservationCount;
    filterCounts.nearMissCount = nearMissCount;
    filterCounts.rejectedCount = scanRejections.length;
    await logInfo("Final ranking complete.", {
      qualifiedSurvivors: qualifiedForPersistence.length,
      displayedOnDashboard: finalRanked.length,
      latestCapacity: TOP_STOCK_COUNT,
      researchObservationCount,
      nearMissCount,
      rejectedCount: scanRejections.length
    });

    const resultsPayload = {
      appName: APP_NAME,
      appDescription: APP_DESCRIPTION,
      runId,
      runDateKey,
      startedAt,
      lastUpdated: formatIsoTimestamp(),
      trigger,
      sourceHealth,
      filterCounts,
      notice:
        finalRanked.length < PIPELINE_RUN_NOTICE_MIN_RESULTS
          ? `Only ${finalRanked.length} stocks met all criteria today - loosening thresholds in config.js may help`
          : "",
      stocks: finalRanked
    };

    const dailyResultsPath = await saveDailyResults(resultsPayload, runDateKey);
    const previousLatest = await loadLatestResults();
    const preserveLatestCache = shouldPreserveLatestCacheForEmptyRun({
      resultsPayload,
      previousLatest
    });
    const latestPayload = preserveLatestCache
      ? buildPreservedLatestPayload(previousLatest, resultsPayload)
      : resultsPayload;
    await saveLatestResults(latestPayload);
    await logInfo("Latest JSON cache written.", {
      runId,
      latestResultsPath: "cache/latest.json",
      qualifiedScanResults: qualifiedForPersistence.length,
      writtenToLatestCache: latestPayload.stocks.length,
      latestCapacity: TOP_STOCK_COUNT,
      preservedPreviousLatest: preserveLatestCache
    });

    const rawSnapshotPaths = await collectRawSnapshotPaths(runId);
    const benchmarkHistories = await fetchBenchmarkHistories(runId);
    const databaseWriteSummary = await persistScanObservations({
      scanSettings,
      trigger,
      observationDate: runDateKey,
      observationDatetime: startedAt,
      sourceUniverse: universePayload.source,
      screenerProfile,
      observationStocks,
      dashboardShownCount: finalRanked.length,
      filterCounts,
      sourceHealth,
      rawSnapshotPaths,
      rejections: scanRejections,
      priceHistoryStocks: recencyFiltered,
      benchmarkHistories,
      logError
    });
    resultsPayload.scanId = databaseWriteSummary.scanId;
    resultsPayload.skippedDuplicate = Boolean(databaseWriteSummary.duplicateSkipped);
    resultsPayload.duplicateOfScanId = databaseWriteSummary.duplicateOfScanId || null;
    await logInfo("SQLite observation persistence complete.", {
      runId,
      scanId: databaseWriteSummary.scanId,
      observationsWritten: databaseWriteSummary.observationsWritten,
      duplicateSkipped: databaseWriteSummary.duplicateSkipped,
      dashboardQualifiedCount: qualifiedForPersistence.length,
      researchObservationCount,
      nearMissCount,
      rejectionsWritten: databaseWriteSummary.rejectionsWritten,
      priceHistorySnapshotsWritten: databaseWriteSummary.priceHistorySnapshotsWritten,
      dailyMarketFeaturesWritten: databaseWriteSummary.dailyMarketFeaturesWritten,
      scoringSnapshotsWritten: databaseWriteSummary.scoringSnapshotsWritten,
      forwardLabelsWritten: databaseWriteSummary.forwardLabelsWritten,
      filingFeaturesAttempted: databaseWriteSummary.filingFeaturesAttempted,
      filingFeaturesWritten: databaseWriteSummary.filingFeaturesWritten
    });

    await logInfo("Completed stock research pipeline.", {
      runId,
      requestId,
      pid: process.pid,
      qualifiedSurvivors: qualifiedForPersistence.length,
      displayedOnDashboard: finalRanked.length,
      dashboardQualifiedCount: qualifiedForPersistence.length,
      researchObservationCount,
      nearMissCount,
      rejectedCount: scanRejections.length,
      dailyResultsPath,
      writtenToDatabase: databaseWriteSummary.observationsWritten,
      duplicateSkipped: databaseWriteSummary.duplicateSkipped,
      rejectionsWritten: databaseWriteSummary.rejectionsWritten,
      priceHistorySnapshotsWritten: databaseWriteSummary.priceHistorySnapshotsWritten,
      dailyMarketFeaturesWritten: databaseWriteSummary.dailyMarketFeaturesWritten,
      scoringSnapshotsWritten: databaseWriteSummary.scoringSnapshotsWritten,
      forwardLabelsWritten: databaseWriteSummary.forwardLabelsWritten,
      filingFeaturesAttempted: databaseWriteSummary.filingFeaturesAttempted,
      filingFeaturesWritten: databaseWriteSummary.filingFeaturesWritten,
      scanDurationMs: Date.now() - scanStartedMs
    });

    const qualified = finalRanked;
    console.log("PIPELINE EXECUTION COMPLETED");
    console.log("Qualified:", qualifiedForPersistence.length);
    console.log("Displayed:", qualified.length);
    console.log("Request ID:", requestId);

    return resultsPayload;
  } catch (error) {
    console.error("PIPELINE EXECUTION FAILED");
    console.error(error);
    await logError("Pipeline failed at the top level.", error, {
      runId,
      trigger,
      requestId,
      pid: process.pid
    });
    throw error;
  }
}

module.exports = {
  runPipeline,
  computeDerivedMetrics,
  buildNormalizedSeries,
  buildRecentFiveDayTable,
  sliceRecent,
  buildSecTickerLookup,
  buildResearchObservationsForPersistence,
  markQualifiedForPersistence,
  classifyScanType,
  computeScanResultHash,
  buildResearchFingerprintRows,
  buildResearchFingerprintRowsFromObservationRows,
  computeResearchFingerprint,
  persistScanObservations,
  persistPrompt2BResearchTables,
  buildPriceHistorySnapshotRows,
  shouldPreserveLatestCacheForEmptyRun,
  buildPreservedLatestPayload
};
