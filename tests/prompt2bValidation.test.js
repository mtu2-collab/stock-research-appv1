/**
 * Validation-only coverage for Prompt 2B safety guarantees.
 */

const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const {
  connectDatabase,
  insertScan,
  insertStockObservations,
  insertDailyMarketFeatures,
  insertScoringSnapshots,
  upsertForwardLabels
} = require("../src/db");
const {
  LATEST_RESULTS_PATH,
  readJson
} = require("../src/cacheStore");
const { formatDateKey } = require("../src/utils/dates");
const { APP_TIMEZONE, RESULTS_DIR, DATABASE_PATH } = require("../src/config");

function createTempPath(name) {
  const tempDir = path.join(__dirname, ".tmp", `${name}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(tempDir, { recursive: true });
  return tempDir;
}

function fileHash(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

async function withFileRestore(filePaths, callback) {
  const snapshots = new Map();
  filePaths.forEach((filePath) => {
    snapshots.set(filePath, fs.existsSync(filePath) ? fs.readFileSync(filePath) : null);
  });

  try {
    return await callback();
  } finally {
    snapshots.forEach((contents, filePath) => {
      if (contents === null) {
        fs.rmSync(filePath, { force: true });
      } else {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, contents);
      }
    });
  }
}

function buildHistoryRows() {
  const base = Date.UTC(2026, 4, 1);
  return Array.from({ length: 40 }, (_, index) => {
    const close = index < 34 ? 10 + index * 0.1 : 14 + (index - 34) * 1.2;
    return {
      date: new Date(base + index * 86_400_000).toISOString(),
      open: close - 0.2,
      high: close + 0.5,
      low: close - 0.5,
      close,
      volume: index === 39 ? 700_000 : 100_000
    };
  });
}

function clearModuleCache(paths) {
  paths.forEach((modulePath) => {
    delete require.cache[modulePath];
  });
}

async function runPipelineWithMocks({ fetcherExports, dbExports = null, requestId, trigger = "validation-test" }) {
  const fetcherPath = require.resolve("../src/fetcher");
  const dbPath = require.resolve("../src/db");
  const pipelinePath = require.resolve("../src/pipeline");
  const originalFetcherCache = require.cache[fetcherPath];
  const originalDbCache = require.cache[dbPath];
  const originalPipelineCache = require.cache[pipelinePath];

  try {
    clearModuleCache([pipelinePath]);
    require.cache[fetcherPath] = {
      id: fetcherPath,
      filename: fetcherPath,
      loaded: true,
      exports: fetcherExports
    };
    if (dbExports) {
      require.cache[dbPath] = {
        id: dbPath,
        filename: dbPath,
        loaded: true,
        exports: dbExports
      };
    }

    const { runPipeline } = require("../src/pipeline");
    return await runPipeline({
      trigger,
      requestId
    });
  } finally {
    if (originalFetcherCache) {
      require.cache[fetcherPath] = originalFetcherCache;
    } else {
      delete require.cache[fetcherPath];
    }
    if (originalDbCache) {
      require.cache[dbPath] = originalDbCache;
    } else {
      delete require.cache[dbPath];
    }
    if (originalPipelineCache) {
      require.cache[pipelinePath] = originalPipelineCache;
    } else {
      delete require.cache[pipelinePath];
    }
  }
}

function buildSuccessfulFetcherMock({
  historyRows = buildHistoryRows(),
  sector = "Technology",
  industry = "Semiconductors",
  businessSummary = "Semiconductor power management for data center AI infrastructure."
} = {}) {
  return {
    fetchFinvizUniverse: async () => ({
      source: "test",
      stocks: [{
        ticker: "VALP",
        companyName: "Validation Power",
        sector,
        industry
      }]
    }),
    fetchYahooQuoteSummary: async () => ({
      assetProfile: {
        sector,
        longBusinessSummary: businessSummary
      },
      price: {
        longName: "Validation Power",
        shortName: "Validation Power",
        marketCap: 900_000_000,
        regularMarketPrice: historyRows.at(-1).close,
        currency: "USD"
      },
      summaryDetail: {
        fiftyTwoWeekHigh: 28
      },
      defaultKeyStatistics: {}
    }),
    fetchYahooHistory: async () => historyRows,
    fetchAlphaFundamentals: async () => ({}),
    fetchAlphaEarnings: async () => ({}),
    fetchSecCompanyTickers: async () => ({ data: [] }),
    fetchSecSubmissions: async () => ({ filings: { recent: { form: [] } } }),
    fetchSecFilingsRelevance: async () => ({
      url: "https://www.sec.gov/",
      hits: [],
      matchedTerms: [],
      hitCount: 0
    }),
    fetchSecFilingText: async () => "Strong demand for artificial intelligence revenue and record backlog growth."
  };
}

async function testPrompt2BFailureDoesNotBlockJsonWrites() {
  const tempDir = createTempPath("prompt2b-pipeline");
  const databasePath = path.join(tempDir, "research.sqlite");
  const runDateKey = formatDateKey(new Date(), APP_TIMEZONE);
  const dailyResultsPath = path.join(RESULTS_DIR, `${runDateKey}.json`);
  const realDb = require("../src/db");
  const historyRows = buildHistoryRows();

  try {
    await withFileRestore([LATEST_RESULTS_PATH, dailyResultsPath], async () => {
      const payload = await runPipelineWithMocks({
        requestId: "prompt2b-validation-test",
        fetcherExports: buildSuccessfulFetcherMock({ historyRows }),
        dbExports: {
        ...realDb,
        connectDatabase: () => realDb.connectDatabase(databasePath),
        insertDailyMarketFeatures: () => {
          throw new Error("Prompt 2B daily feature failure");
        },
        insertScoringSnapshots: () => {
          throw new Error("Prompt 2B scoring snapshot failure");
        },
        upsertForwardLabels: () => {
          throw new Error("Prompt 2B forward label failure");
        },
        insertCatalystEvents: () => {
          throw new Error("Catalyst event failure");
        },
        insertFilingFeatures: () => {
          throw new Error("Filing feature failure");
        }
        }
      });

      assert.equal(Array.isArray(payload.stocks), true);
      assert.equal(fs.existsSync(LATEST_RESULTS_PATH), true);
      assert.equal(fs.existsSync(dailyResultsPath), true);
      assert.equal((await readJson(LATEST_RESULTS_PATH)).runId, payload.runId);
      assert.equal((await readJson(dailyResultsPath)).runId, payload.runId);
      const db = connectDatabase(databasePath);
      try {
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scans").get().count, 1);
      } finally {
        db.close();
      }
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function testBenchmarkFailureDoesNotBlockResearchPersistence() {
  const tempDir = createTempPath("benchmark-failure");
  const databasePath = path.join(tempDir, "research.sqlite");
  const runDateKey = formatDateKey(new Date(), APP_TIMEZONE);
  const dailyResultsPath = path.join(RESULTS_DIR, `${runDateKey}.json`);
  const realDb = require("../src/db");
  const historyRows = buildHistoryRows();

  try {
    await withFileRestore([LATEST_RESULTS_PATH, dailyResultsPath], async () => {
      const payload = await runPipelineWithMocks({
        requestId: "benchmark-failure-test",
        trigger: "manual",
        fetcherExports: {
          ...buildSuccessfulFetcherMock({ historyRows }),
          fetchYahooHistory: async (symbol) => {
            if (symbol === "SPY" || symbol === "QQQ") {
              throw new Error(`simulated ${symbol} benchmark outage`);
            }
            return historyRows;
          }
        },
        dbExports: {
          ...realDb,
          connectDatabase: () => realDb.connectDatabase(databasePath)
        }
      });

      assert.equal(payload.stocks.length, 1);
      assert.equal(fs.existsSync(LATEST_RESULTS_PATH), true);
      assert.equal(fs.existsSync(dailyResultsPath), true);
      assert.equal((await readJson(LATEST_RESULTS_PATH)).runId, payload.runId);
      assert.equal((await readJson(dailyResultsPath)).runId, payload.runId);

      const db = connectDatabase(databasePath);
      try {
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scans").get().count, 1);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM stock_observations").get().count, 1);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM daily_market_features").get().count, 1);
        const feature = db.prepare("SELECT rel_strength_vs_spy_20d, rel_strength_vs_qqq_20d, outperform_days_20d FROM daily_market_features").get();
        assert.equal(feature.rel_strength_vs_spy_20d, null);
        assert.equal(feature.rel_strength_vs_qqq_20d, null);
        assert.equal(feature.outperform_days_20d, null);
      } finally {
        db.close();
      }
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function waitForServer(baseUrl) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        return;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error("Test server did not become ready.");
}

async function fetchJson(baseUrl, route, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: { accept: "application/json" },
    ...options
  });
  const payload = await response.json();
  assert.equal(response.ok, true, `${route} returned ${response.status}`);
  return payload;
}

async function withTestServer(callback, extraEnv = {}) {
  const port = 3200 + Math.floor(Math.random() * 500);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn("node", ["src/server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      OPEN_BROWSER_ON_START: "false",
      ...extraEnv
    },
    stdio: "ignore",
    windowsHide: true
  });

  try {
    await waitForServer(baseUrl);
    return await callback(baseUrl);
  } finally {
    if (!child.killed) {
      await new Promise((resolve) => {
        const timeout = setTimeout(resolve, 2_000);
        child.once("exit", () => {
          clearTimeout(timeout);
          resolve();
        });
        child.kill();
      });
    }
  }
}

async function testResearchApiSmokeAndDeleteDoesNotTouchJson() {
  const latest = await readJson(LATEST_RESULTS_PATH);
  assert.ok(latest?.runDateKey, "cache/latest.json must exist for delete preservation test");
  const dailyResultsPath = path.join(RESULTS_DIR, `${latest.runDateKey}.json`);
  assert.equal(fs.existsSync(dailyResultsPath), true, "daily result JSON must exist for delete preservation test");
  const latestHashBefore = fileHash(LATEST_RESULTS_PATH);
  const dailyHashBefore = fileHash(dailyResultsPath);

  const tempDir = createTempPath("api-smoke-db");
  const databasePath = path.join(tempDir, "research.sqlite");
  const productionDbStatsBefore = fs.existsSync(DATABASE_PATH)
    ? fs.statSync(DATABASE_PATH).mtimeMs
    : null;
  const db = connectDatabase(databasePath);
  let scanId;
  let observationId;
  try {
    scanId = insertScan(db, {
      timestamp: "2026-05-16T12:00:00.000Z",
      trigger_source: "manual",
      scan_version: "validation",
      scan_type: "production",
      scan_settings: { validation: true },
      qualified_survivor_count: 1,
      dashboard_shown_count: 1
    });
    insertStockObservations(db, [{
      scan_id: scanId,
      ticker: "APITEST",
      company_name: "API Test Semiconductor",
      sector: "semiconductors",
      industry: "Semiconductors",
      matched_sector_category: "semiconductors",
      sector_match_type: "weighted_preferred",
      market_cap: 800_000_000,
      price: 12,
      latest_volume: 1_000_000,
      avg_30d_volume: 250_000,
      volume_spike: 4,
      five_day_gain_pct: 18,
      move_start_date: "2026-05-12",
      move_age_calendar_days: 4,
      recency_days: 4,
      total_score: 77,
      volume_score: 20,
      sector_relevance_score: 20,
      momentum_score: 20,
      freshness_score: 12,
      sec_relevance_score: 0,
      confidence_score: 5,
      score_breakdown_json: "{}",
      distance_to_52w_high_pct: 15,
      source_universe: "test",
      screener_profile: "test",
      rank_in_scan: 1,
      displayed_on_dashboard: 1,
      source_confidence_json: "{}",
      degraded_source_notes: null,
      yahoo_snapshot_path: null,
      finviz_snapshot_path: null,
      alpha_vantage_snapshot_path: null,
      sec_snapshot_path: null,
      observation_tier: "dashboard",
      is_dashboard_qualified: 1,
      is_research_qualified: 1,
      is_near_miss: 0,
      failed_rules_json: "[]",
      passed_rules_json: "[]",
      near_miss_reason: null,
      research_supporting_signal_count: 5,
      avg_30d_dollar_volume: 3_000_000,
      observation_date: "2026-05-16",
      observation_datetime: "2026-05-16T12:00:00.000Z",
      timestamp: "2026-05-16T12:00:00.000Z"
    }]);
    observationId = db.prepare("SELECT id FROM stock_observations WHERE scan_id = ? AND ticker = 'APITEST'").get(scanId).id;
    insertDailyMarketFeatures(db, [{
      scan_id: scanId,
      stock_observation_id: observationId,
      stock_id: null,
      ticker: "APITEST",
      date: "2026-05-16",
      close: 12,
      volume: 1_000_000,
      dollar_volume: 12_000_000,
      market_cap: 800_000_000,
      return_5d: 18,
      volume_vs_30d: 4,
      dist_52w_high: 15
    }]);
    insertScoringSnapshots(db, [{
      scan_id: scanId,
      stock_observation_id: observationId,
      ticker: "APITEST",
      date: "2026-05-16",
      total_score: 77,
      volume_score: 20,
      momentum_score: 20,
      freshness_score: 12,
      sec_relevance_score: 0,
      confidence_score: 5,
      scoring_model_version: "validation",
      scoring_config_json: "{}"
    }]);
    upsertForwardLabels(db, [{
      scan_id: scanId,
      stock_observation_id: observationId,
      stock_id: null,
      ticker: "APITEST",
      observation_date: "2026-05-16",
      forward_return_5d: 5
    }]);
  } finally {
    db.close();
  }

  await withTestServer(async (baseUrl) => {
    const dbStats = await fetchJson(baseUrl, "/api/debug/db-stats");
    assert.equal(dbStats.ok, true);
    assert.equal(dbStats.database_path, databasePath);
    assert.equal((await fetchJson(baseUrl, "/api/research/scans")).ok, true);
    const observations = await fetchJson(baseUrl, "/api/research/observations?ticker=APITEST");
    assert.equal(observations.ok, true);
    assert.equal(observations.observations.length, 1);
    const ticker = await fetchJson(baseUrl, "/api/research/ticker/APITEST");
    assert.equal(ticker.ok, true);
    assert.equal(ticker.history.length, 1);
    assert.equal(ticker.scoreEvolution.length, 1);
    assert.equal(ticker.dailyMarketFeatures.length, 1);
    assert.equal(ticker.forwardLabels.length, 1);
    assert.equal(Object.hasOwn(ticker, "filingFeatures"), true);
    assert.deepEqual(ticker.filingFeatures, []);
    const scan = await fetchJson(baseUrl, `/api/research/scan/${scanId}`);
    assert.equal(scan.ok, true);
    assert.equal(scan.observations.length, 1);
    assert.equal((await fetchJson(baseUrl, "/api/score-explanation")).ok, true);
    const deletion = await fetchJson(baseUrl, `/api/scans/${scanId}`, { method: "DELETE" });
    assert.equal(deletion.ok, true);
    assert.equal(deletion.deleted.scanDeleted, 1);
  }, { DATABASE_PATH: databasePath });

  const postDeleteDb = connectDatabase(databasePath);
  try {
    assert.equal(postDeleteDb.prepare("SELECT COUNT(*) AS count FROM scans WHERE id = ?").get(scanId).count, 0);
    assert.equal(postDeleteDb.prepare("SELECT COUNT(*) AS count FROM stock_observations WHERE scan_id = ?").get(scanId).count, 0);
    assert.equal(postDeleteDb.prepare("SELECT COUNT(*) AS count FROM daily_market_features WHERE scan_id = ?").get(scanId).count, 0);
    assert.equal(postDeleteDb.prepare("SELECT COUNT(*) AS count FROM scoring_snapshots WHERE scan_id = ?").get(scanId).count, 0);
    assert.equal(postDeleteDb.prepare("SELECT COUNT(*) AS count FROM forward_labels WHERE stock_observation_id = ?").get(observationId).count, 0);
  } finally {
    postDeleteDb.close();
  }

  assert.equal(fileHash(LATEST_RESULTS_PATH), latestHashBefore);
  assert.equal(fileHash(dailyResultsPath), dailyHashBefore);
  if (productionDbStatsBefore !== null && fs.existsSync(DATABASE_PATH)) {
    assert.equal(fs.statSync(DATABASE_PATH).mtimeMs, productionDbStatsBefore);
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function testResearchApisReturnHistoryWhenLatestIsEmpty() {
  const latest = await readJson(LATEST_RESULTS_PATH);
  const dailyResultsPath = path.join(RESULTS_DIR, `${latest.runDateKey}.json`);

  await withFileRestore([LATEST_RESULTS_PATH, dailyResultsPath], async () => {
    fs.writeFileSync(LATEST_RESULTS_PATH, JSON.stringify({
      appName: "Validation",
      runId: "empty-latest",
      runDateKey: latest.runDateKey,
      lastUpdated: "2026-05-16T00:00:00.000Z",
      sourceHealth: { yahoo: "ok", sec: "ok" },
      filterCounts: { qualified: 0, dashboardShown: 0 },
      stocks: []
    }, null, 2));
    fs.writeFileSync(dailyResultsPath, JSON.stringify({
      appName: "Validation",
      runId: "fallback-daily",
      runDateKey: latest.runDateKey,
      lastUpdated: "2026-05-16T01:00:00.000Z",
      sourceHealth: { yahoo: "ok", sec: "ok" },
      filterCounts: { qualified: 1, dashboardShown: 1 },
      stocks: [{ ticker: "FALLBACK", companyName: "Fallback Cards", score: { compositeScore: 50, subScores: {} } }]
    }, null, 2));

    await withTestServer(async (baseUrl) => {
      const latestPayload = await fetchJson(baseUrl, "/api/results/latest");
      assert.equal(Array.isArray(latestPayload.stocks), true);
      assert.equal(latestPayload.stocks.length, 1);
      assert.equal(latestPayload.stocks[0].ticker, "FALLBACK");
      const scans = await fetchJson(baseUrl, "/api/research/scans");
      assert.equal(scans.ok, true);
      assert.equal(scans.scans.length > 0, true);
      const observations = await fetchJson(baseUrl, "/api/research/observations");
      assert.equal(observations.ok, true);
      assert.equal(observations.total > 0, true);
    });
  });
}

async function testDegradedEmptyRunPreservesPreviousLatest() {
  const tempDir = createTempPath("degraded-latest");
  const databasePath = path.join(tempDir, "research.sqlite");
  const realDb = require("../src/db");
  const runDateKey = formatDateKey(new Date(), APP_TIMEZONE);
  const dailyResultsPath = path.join(RESULTS_DIR, `${runDateKey}.json`);
  const previousLatest = {
    appName: "Validation",
    runId: "previous-good",
    runDateKey,
    lastUpdated: "2026-05-16T01:00:00.000Z",
    sourceHealth: { yahoo: "ok", sec: "ok" },
    filterCounts: { qualified: 1, dashboardShown: 1 },
    stocks: [{ ticker: "KEEP", companyName: "Keep Existing", score: { compositeScore: 50, subScores: {} } }]
  };

  await withFileRestore([LATEST_RESULTS_PATH, dailyResultsPath], async () => {
    fs.writeFileSync(LATEST_RESULTS_PATH, JSON.stringify(previousLatest, null, 2));
    const payload = await runPipelineWithMocks({
      requestId: "degraded-empty-preserve-test",
      dbExports: {
        ...realDb,
        connectDatabase: () => realDb.connectDatabase(databasePath)
      },
      fetcherExports: {
        ...buildSuccessfulFetcherMock(),
        fetchYahooQuoteSummary: async () => {
          throw new Error("simulated yahoo outage");
        },
        fetchYahooHistory: async () => {
          throw new Error("simulated yahoo outage");
        }
      }
    });

    assert.equal(payload.stocks.length, 0);
    const latestAfter = await readJson(LATEST_RESULTS_PATH);
    assert.equal(latestAfter.stocks.length, 1);
    assert.equal(latestAfter.stocks[0].ticker, "KEEP");
    assert.equal(latestAfter.preservedLatestCache, true);
    assert.equal(latestAfter.lastAttemptedRun.runId, payload.runId);
    assert.equal(latestAfter.sourceHealth.yahoo, "degraded");
  });
  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function testNormalSuccessfulZeroRunPreservesPreviousLatestCards() {
  const tempDir = createTempPath("normal-zero-latest");
  const databasePath = path.join(tempDir, "research.sqlite");
  const realDb = require("../src/db");
  const runDateKey = formatDateKey(new Date(), APP_TIMEZONE);
  const dailyResultsPath = path.join(RESULTS_DIR, `${runDateKey}.json`);
  const previousLatest = {
    appName: "Validation",
    runId: "previous-good",
    runDateKey,
    lastUpdated: "2026-05-16T01:00:00.000Z",
    sourceHealth: { yahoo: "ok", sec: "ok" },
    filterCounts: { qualified: 1, dashboardShown: 1 },
    stocks: [{ ticker: "OLD", companyName: "Old Existing", score: { compositeScore: 50, subScores: {} } }]
  };

  await withFileRestore([LATEST_RESULTS_PATH, dailyResultsPath], async () => {
    fs.writeFileSync(LATEST_RESULTS_PATH, JSON.stringify(previousLatest, null, 2));
    const payload = await runPipelineWithMocks({
      requestId: "normal-zero-write-test",
      trigger: "manual",
      dbExports: {
        ...realDb,
        connectDatabase: () => realDb.connectDatabase(databasePath)
      },
      fetcherExports: buildSuccessfulFetcherMock({
        sector: "Consumer Defensive",
        industry: "Restaurants",
        businessSummary: "Restaurant operator with franchised dining locations."
      })
    });

    assert.equal(payload.stocks.length, 0);
    const latestAfter = await readJson(LATEST_RESULTS_PATH);
    assert.equal(latestAfter.stocks.length, 1);
    assert.equal(latestAfter.stocks[0].ticker, "OLD");
    assert.equal(latestAfter.preservedLatestCache, true);
    assert.equal(latestAfter.lastAttemptedRun.runId, payload.runId);
    assert.equal(latestAfter.sourceHealth.yahoo, "ok");
  });
  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function testDuplicateProductionScanKeepsLatestCardsAndReturnsExistingScanId() {
  const tempDir = createTempPath("duplicate-latest");
  const databasePath = path.join(tempDir, "research.sqlite");
  const realDb = require("../src/db");
  const runDateKey = formatDateKey(new Date(), APP_TIMEZONE);
  const dailyResultsPath = path.join(RESULTS_DIR, `${runDateKey}.json`);

  await withFileRestore([LATEST_RESULTS_PATH, dailyResultsPath], async () => {
    const firstPayload = await runPipelineWithMocks({
      requestId: "duplicate-first",
      trigger: "manual",
      dbExports: {
        ...realDb,
        connectDatabase: () => realDb.connectDatabase(databasePath)
      },
      fetcherExports: buildSuccessfulFetcherMock()
    });
    const secondPayload = await runPipelineWithMocks({
      requestId: "duplicate-second",
      trigger: "manual",
      dbExports: {
        ...realDb,
        connectDatabase: () => realDb.connectDatabase(databasePath)
      },
      fetcherExports: buildSuccessfulFetcherMock()
    });

    assert.equal(firstPayload.stocks.length > 0, true);
    assert.equal(secondPayload.stocks.length > 0, true);
    assert.equal(secondPayload.skippedDuplicate, true);
    assert.equal(secondPayload.scanId, firstPayload.scanId);
    const latestAfter = await readJson(LATEST_RESULTS_PATH);
    assert.equal(latestAfter.stocks.length > 0, true);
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
      "composite_experimental_coverage_pct",
      "overall_score_coverage_pct",
      "scoring_model_version"
    ].forEach((field) => {
      assert.equal(Object.prototype.hasOwnProperty.call(latestAfter.stocks[0], field), false, `${field} must stay out of cache/latest.json stock cards`);
    });

    const db = realDb.connectDatabase(databasePath);
    try {
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scans").get().count, 1);
      const scanDetail = realDb.getResearchScanDetail(db, secondPayload.scanId);
      assert.equal(scanDetail.scan.id, firstPayload.scanId);
      assert.equal(scanDetail.observations.length > 0, true);
    } finally {
      db.close();
    }
  });
  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function run() {
  await testPrompt2BFailureDoesNotBlockJsonWrites();
  await testBenchmarkFailureDoesNotBlockResearchPersistence();
  await testResearchApiSmokeAndDeleteDoesNotTouchJson();
  await testResearchApisReturnHistoryWhenLatestIsEmpty();
  await testDegradedEmptyRunPreservesPreviousLatest();
  await testNormalSuccessfulZeroRunPreservesPreviousLatestCards();
  await testDuplicateProductionScanKeepsLatestCardsAndReturnsExistingScanId();
}

module.exports = {
  run
};
