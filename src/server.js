/**
 * This file boots the Express server, exposes the cached dashboard JSON endpoints, starts the morning scheduler, and optionally opens the browser so `npm start` feels like a single-command app launch.
 */

const fs = require("fs/promises");
const path = require("path");
const express = require("express");
const { spawn } = require("child_process");
const { randomUUID } = require("crypto");
const {
  PORT,
  OPEN_BROWSER_ON_START,
  MANUAL_SCAN_HTTP_TIMEOUT_MS,
  MARKET_CAP_MIN,
  MARKET_CAP_MAX,
  FIVE_DAY_GAIN_MIN_PCT,
  VOLUME_SPIKE_MIN,
  RECENCY_GATE_CALENDAR_DAYS,
  SCORE_WEIGHTS,
  SECTOR_WHITELIST,
  SCAN_VERSION
} = require("./config");
const { APP_NAME } = require("./constants");
const { ensureRuntimeDirectories, loadLatestResultsForDashboard, LATEST_RESULTS_PATH } = require("./cacheStore");
const { logError, logInfo } = require("./logger");
const { startScheduler } = require("./scheduler");
const { runPipeline } = require("./pipeline");
const {
  connectDatabase,
  listScans,
  listResearchScans,
  listResearchObservations,
  buildCohortComparison,
  getResearchTickerDetail,
  getResearchScanDetail,
  getDebugDbStats,
  getScanById,
  listScanObservations,
  getTickerHistory,
  listRejections,
  listOutcomes,
  getResearchDbSummary,
  deleteScanCascade
} = require("./db");

const RESEARCH_API_ROUTES = [
  "GET /api/debug/db-stats",
  "GET /api/research/scans",
  "GET /api/research/observations",
  "GET /api/research/cohorts"
];

let backgroundScanPromise = null;
let backgroundScanState = {
  inProgress: false,
  trigger: null,
  startedAt: null,
  completedAt: null,
  lastError: null,
  requestId: null,
  pid: process.pid
};

async function safeLogInfo(message, context = {}) {
  try {
    await logInfo(message, context);
  } catch (error) {
    console.error("Non-fatal logInfo failure.", error);
  }
}

async function safeLogError(message, error, context = {}) {
  try {
    await logError(message, error, context);
  } catch (logFailure) {
    console.error("Non-fatal logError failure.", logFailure);
  }
}

function openBrowser(url) {
  if (process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    return;
  }

  if (process.platform === "darwin") {
    spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    return;
  }

  spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
}

async function latestResultsExists() {
  try {
    await fs.access(LATEST_RESULTS_PATH);
    return true;
  } catch {
    return false;
  }
}

function parseJsonField(value, fallback = null) {
  if (!value) {
    return fallback;
  }
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeScanRow(scan) {
  if (!scan) {
    return null;
  }
  return {
    ...scan,
    scan_settings: parseJsonField(scan.scan_settings_json, {}),
    config_snapshot: parseJsonField(scan.config_snapshot_json, {}),
    filter_counts: parseJsonField(scan.filter_counts_json, {}),
    source_status: parseJsonField(scan.source_status_json, {}),
    degraded_sources: parseJsonField(scan.degraded_sources_json, []),
    error_summary: parseJsonField(scan.error_summary_json, []),
    raw_snapshot_paths: parseJsonField(scan.raw_snapshot_paths_json, {})
  };
}

function withResearchDatabase(handler) {
  return async (request, response) => {
    let db = null;
    try {
      db = connectDatabase();
      const payload = await handler(db, request);
      response.json({ ok: true, ...payload });
    } catch (error) {
      await safeLogError("Research API request failed.", error, { path: request.path });
      response.status(503).json({
        ok: false,
        message: "Research database is temporarily unavailable."
      });
    } finally {
      if (db) {
        db.close();
      }
    }
  };
}

function buildScoreExplanation() {
  const hardFilterType = "hard_filter";
  const scoringFactorType = "scoring_factor";

  return {
    collapsedText: "Overall score: click to see how this is calculated.",
    scoringModelVersion: SCAN_VERSION,
    maxPoints:
      SCORE_WEIGHTS.volumePrimaryMax +
      SCORE_WEIGHTS.volumeBonusMax +
      SCORE_WEIGHTS.sectorRelevanceMax +
      SCORE_WEIGHTS.momentumPrimaryMax +
      SCORE_WEIGHTS.momentumConsistencyMax +
      SCORE_WEIGHTS.freshnessMax +
      SCORE_WEIGHTS.filingMatchCap +
      SCORE_WEIGHTS.filingRecentBonus +
      SCORE_WEIGHTS.confidenceAlphaMarketCap +
      SCORE_WEIGHTS.confidenceAlphaEarnings +
      SCORE_WEIGHTS.confidenceSectorAgreement,
    hardFilters: [
      {
        name: "AI/theme sector filter",
        maxPoints: 0,
        weight: 0,
        scoringType: hardFilterType,
        isHardFilter: true,
        threshold: SECTOR_WHITELIST.join(", "),
        explanation: "Stocks must match the configured AI infrastructure sector/category whitelist before strict dashboard scoring."
      },
      {
        name: "Market cap filter",
        maxPoints: 0,
        weight: 0,
        scoringType: hardFilterType,
        isHardFilter: true,
        threshold: `$${MARKET_CAP_MIN.toLocaleString()} to $${MARKET_CAP_MAX.toLocaleString()}`,
        explanation: "Stocks outside the current small-cap market-cap range are filtered out before scoring."
      },
      {
        name: "5-day gain filter",
        maxPoints: 0,
        weight: 0,
        scoringType: hardFilterType,
        isHardFilter: true,
        threshold: `At least ${FIVE_DAY_GAIN_MIN_PCT}%`,
        explanation: "Stocks must already show a meaningful short-term price move before they are scored."
      },
      {
        name: "Volume spike filter",
        maxPoints: 0,
        weight: 0,
        scoringType: hardFilterType,
        isHardFilter: true,
        threshold: `At least ${VOLUME_SPIKE_MIN}x 30-day average volume`,
        explanation: "Stocks must show unusual trading volume before they are scored."
      },
      {
        name: "Recency filter",
        maxPoints: 0,
        weight: 0,
        scoringType: hardFilterType,
        isHardFilter: true,
        threshold: `Move age no more than ${RECENCY_GATE_CALENDAR_DAYS} calendar days`,
        explanation: "Older moves are filtered out so the scan focuses on fresher repricing setups."
      }
    ],
    components: [
      {
        name: "Volume score",
        maxPoints: SCORE_WEIGHTS.volumePrimaryMax + SCORE_WEIGHTS.volumeBonusMax,
        weight: SCORE_WEIGHTS.volumePrimaryMax + SCORE_WEIGHTS.volumeBonusMax,
        explanation: "Measures how much latest trading volume is above the stock's 30-day average. Higher volume can suggest unusual institutional or market interest.",
        scoringType: scoringFactorType,
        isHardFilter: false
      },
      {
        name: "Momentum score",
        maxPoints: SCORE_WEIGHTS.momentumPrimaryMax + SCORE_WEIGHTS.momentumConsistencyMax,
        weight: SCORE_WEIGHTS.momentumPrimaryMax + SCORE_WEIGHTS.momentumConsistencyMax,
        explanation: "Rewards strong 5-day gains and multiple up days, looking for moves with both force and some consistency.",
        scoringType: scoringFactorType,
        isHardFilter: false
      },
      {
        name: "Freshness score",
        maxPoints: SCORE_WEIGHTS.freshnessMax,
        weight: SCORE_WEIGHTS.freshnessMax,
        explanation: "Rewards newer moves more than mature ones so the scan favors early discovery over late chase setups.",
        scoringType: scoringFactorType,
        isHardFilter: false
      },
      {
        name: "SEC filing relevance score",
        maxPoints: SCORE_WEIGHTS.filingMatchCap + SCORE_WEIGHTS.filingRecentBonus,
        weight: SCORE_WEIGHTS.filingMatchCap + SCORE_WEIGHTS.filingRecentBonus,
        explanation: "Adds points when recent filings mention AI, semiconductors, data centers, power, cooling, supply chain, or related thesis terms.",
        scoringType: scoringFactorType,
        isHardFilter: false
      },
      {
        name: "Data confidence score",
        maxPoints:
          SCORE_WEIGHTS.confidenceAlphaMarketCap +
          SCORE_WEIGHTS.confidenceAlphaEarnings +
          SCORE_WEIGHTS.confidenceSectorAgreement,
        weight:
          SCORE_WEIGHTS.confidenceAlphaMarketCap +
          SCORE_WEIGHTS.confidenceAlphaEarnings +
          SCORE_WEIGHTS.confidenceSectorAgreement,
        explanation: "Adds small confidence points when independent sources agree on market cap, earnings availability, or sector/category classification.",
        scoringType: scoringFactorType,
        isHardFilter: false
      },
      {
        name: "Sector/category weighting",
        maxPoints: SCORE_WEIGHTS.sectorRelevanceMax,
        weight: SCORE_WEIGHTS.sectorRelevanceMax,
        explanation: "Adds points for stronger AI infrastructure category confidence among stocks that already passed the sector/theme gate.",
        scoringType: scoringFactorType,
        isHardFilter: false
      }
    ]
  };
}

function waitForPipelineEntry(pipelineEnteredPromise, timeoutMs = 5_000) {
  let timeoutId = null;
  const timeoutPromise = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve(false), timeoutMs);
  });

  return Promise.race([pipelineEnteredPromise, timeoutPromise]).finally(() => {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  });
}

async function startBackgroundScan({ trigger, forceUniverseRefresh = false, requestId = randomUUID() }) {
  if (backgroundScanPromise) {
    return {
      started: false,
      alreadyRunning: true,
      promise: backgroundScanPromise,
      pipelineEnteredPromise: Promise.resolve(false),
      requestId: backgroundScanState.requestId,
      startedAt: backgroundScanState.startedAt,
      pid: process.pid
    };
  }

  const startedAt = new Date().toISOString();
  backgroundScanState = {
    inProgress: true,
    trigger,
    startedAt,
    completedAt: null,
    lastError: null,
    requestId,
    pid: process.pid
  };

  await safeLogInfo("Manual scan debug 2: before runPipeline call.", {
    trigger,
    forceUniverseRefresh,
    requestId,
    pid: process.pid
  });

  let resolvePipelineEntered;
  const pipelineEnteredPromise = new Promise((resolve) => {
    resolvePipelineEntered = resolve;
  });
  let launchPipeline;
  const pipelinePromise = new Promise((resolve, reject) => {
    launchPipeline = () => {
      runPipeline({
        trigger,
        forceUniverseRefresh,
        requestId,
        onPipelineEntered: async (context) => {
          await safeLogInfo("Manual scan debug 4: inside pipeline first line.", {
            ...context,
            requestId,
            pid: process.pid
          });
          resolvePipelineEntered(true);
        }
      }).then(resolve, reject);
    };
  });

  await safeLogInfo("Manual scan debug 3: immediately after runPipeline invocation.", {
    trigger,
    hasThen: typeof pipelinePromise?.then === "function",
    requestId,
    pid: process.pid
  });

  setImmediate(launchPipeline);

  backgroundScanPromise = pipelinePromise
    .then(async (results) => {
      backgroundScanState = {
        inProgress: false,
        trigger,
        startedAt: backgroundScanState.startedAt,
        completedAt: new Date().toISOString(),
        lastError: null,
        requestId,
        pid: process.pid,
        scanId: results.scanId || null,
        skippedDuplicate: Boolean(results.skippedDuplicate),
        duplicateOfScanId: results.duplicateOfScanId || null,
        resultStockCount: Array.isArray(results.stocks) ? results.stocks.length : null
      };
      await safeLogInfo("Background scan finished.", {
        trigger,
        requestId,
        pid: process.pid,
        runDateKey: results.runDateKey,
        qualified: results.stocks.length
      });
      return results;
    })
    .catch(async (error) => {
      backgroundScanState = {
        inProgress: false,
        trigger,
        startedAt: backgroundScanState.startedAt,
        completedAt: new Date().toISOString(),
        lastError: error?.message || String(error),
        requestId,
        pid: process.pid
      };
      await safeLogError("Background scan failed.", error, { trigger, requestId, pid: process.pid });
      return null;
    })
    .finally(() => {
      backgroundScanPromise = null;
    });

  const timeoutId = setTimeout(() => {
    if (backgroundScanPromise) {
      safeLogInfo("Manual scan timeout watchdog fired; scan remains in progress.", {
        trigger,
        requestId,
        pid: process.pid,
        timeoutMs: MANUAL_SCAN_HTTP_TIMEOUT_MS,
        startedAt: backgroundScanState.startedAt
      });
    }
  }, MANUAL_SCAN_HTTP_TIMEOUT_MS);
  if (typeof timeoutId.unref === "function") {
    timeoutId.unref();
  }

  return {
    started: true,
    alreadyRunning: false,
    promise: backgroundScanPromise,
    pipelineEnteredPromise,
    requestId,
    startedAt,
    pid: process.pid
  };
}

async function startServer() {
  await ensureRuntimeDirectories();

  const app = express();
  app.use(express.json());

  app.get("/api/health", async (_request, response) => {
    response.json({
      ok: true,
      app: APP_NAME,
      now: new Date().toISOString()
    });
  });

  app.get("/api/results/latest", async (_request, response) => {
    const results = await loadLatestResultsForDashboard();
    if (!results) {
      response.status(404).json({
        notice: "No cached results are available yet. Run `npm run scan` or wait for the scheduler."
      });
      return;
    }

    await safeLogInfo("Latest results API response prepared.", {
      qualifiedScanResults: results.filterCounts?.qualified ?? null,
      returnedByLatestApi: results.stocks?.length || 0,
      dashboardShown: results.filterCounts?.dashboardShown ?? null,
      runId: results.runId || null
    });

    response.json(results);
  });

  await safeLogInfo("Manual scan route mounted: POST /api/scan/run");
  app.post("/api/scan/run", async (request, response, next) => {
    try {
      console.log("MANUAL ROUTE HIT");
      const requestId =
        typeof request.body?.requestId === "string" && request.body.requestId.trim()
          ? request.body.requestId.trim()
          : randomUUID();
      console.log("MANUAL ROUTE REQUEST ID:", requestId);
      console.log("MANUAL ROUTE PID:", process.pid);
      await safeLogInfo("Manual scan debug 1: route entered.", {
        route: "/api/scan/run",
        requestId,
        pid: process.pid
      });

      const { started, pipelineEnteredPromise, startedAt, pid } = await startBackgroundScan({
        trigger: "button",
        requestId
      });

      if (!started) {
        await safeLogInfo("Manual scan debug 5: before response sent.", {
          started,
          inProgress: backgroundScanState.inProgress,
          requestId: backgroundScanState.requestId,
          pid
        });
        response.status(200).json({
          ok: true,
          started,
          pid,
          startedAt,
          requestId: backgroundScanState.requestId,
          inProgress: backgroundScanState.inProgress,
          message: "Scan already in progress."
        });
        return;
      }

      await waitForPipelineEntry(pipelineEnteredPromise);
      await safeLogInfo("Manual scan debug 5: before response sent.", {
        started,
        inProgress: backgroundScanState.inProgress,
        timeoutMs: MANUAL_SCAN_HTTP_TIMEOUT_MS,
        requestId,
        pid
      });
      response.status(202).json({
        ok: true,
        started,
        pid,
        startedAt,
        requestId,
        inProgress: true,
        message: "Scan started."
      });
    } catch (error) {
      await safeLogError("Manual scan route failed before response.", error);
      next(error);
    }
  });

  app.get("/api/scan/status", (_request, response) => {
    response.json({
      ok: true,
      ...backgroundScanState
    });
  });

  app.get("/api/score-explanation", (_request, response) => {
    response.json({
      ok: true,
      scoreExplanation: buildScoreExplanation()
    });
  });

  app.get("/api/debug/db-stats", withResearchDatabase((db) => {
    const stats = getDebugDbStats(db);
    return {
      ...stats,
      stats
    };
  }));

  app.get("/api/research/scans", withResearchDatabase((db, request) => ({
    scans: listResearchScans(db, { limit: request.query.limit }).map(normalizeScanRow),
    summary: getResearchDbSummary(db)
  })));

  app.get("/api/research/observations", withResearchDatabase((db, request) => {
    const result = listResearchObservations(db, request.query);
    return {
      observations: result.rows,
      total: result.total,
      limit: result.limit,
      offset: result.offset
    };
  }));

  app.get("/api/research/cohorts", withResearchDatabase((db, request) => (
    buildCohortComparison(db, request.query)
  )));

  app.get("/api/research/ticker/:ticker", withResearchDatabase((db, request) => (
    getResearchTickerDetail(db, request.params.ticker)
  )));

  app.get("/api/research/scan/:id", withResearchDatabase((db, request) => {
    const detail = getResearchScanDetail(db, Number(request.params.id));
    return {
      scan: normalizeScanRow(detail.scan),
      observations: detail.observations,
      dailyMarketFeatureCount: detail.dailyMarketFeatureCount || 0,
      scoringSnapshotCount: detail.scoringSnapshotCount || 0,
      forwardLabelCount: detail.forwardLabelCount || 0
    };
  }));

  app.get("/api/scans", withResearchDatabase((db, request) => ({
    scans: listScans(db, { limit: request.query.limit }).map(normalizeScanRow),
    summary: getResearchDbSummary(db)
  })));

  app.get("/api/scans/:id", withResearchDatabase((db, request) => {
    const scan = normalizeScanRow(getScanById(db, Number(request.params.id)));
    if (!scan) {
      return { scan: null, observations: [] };
    }
    return {
      scan,
      observations: listScanObservations(db, scan.id)
    };
  }));

  app.delete("/api/scans/:id", withResearchDatabase((db, request) => ({
    deleted: deleteScanCascade(db, Number(request.params.id))
  })));

  app.get("/api/stocks/:ticker/history", withResearchDatabase((db, request) => ({
    ticker: String(request.params.ticker || "").toUpperCase(),
    history: getTickerHistory(db, request.params.ticker)
  })));

  app.get("/api/rejections", withResearchDatabase((db, request) => ({
    rejections: listRejections(db, {
      limit: request.query.limit,
      scanId: request.query.scanId
    })
  })));

  app.get("/api/outcomes", withResearchDatabase((db, request) => ({
    outcomes: listOutcomes(db, { limit: request.query.limit })
  })));

  app.use("/api", (_request, response) => {
    response.status(404).json({
      ok: false,
      message: "API endpoint not found."
    });
  });

  app.use(express.static(path.join(__dirname, "..", "public")));

  app.use((error, _request, response, _next) => {
    logError("Unhandled Express error.", error).catch(() => {});
    response.status(500).json({
      ok: false,
      message: "Internal server error."
    });
  });

  const server = app.listen(PORT, async () => {
    const url = `http://localhost:${PORT}`;
    await logInfo("Express server started.", { url });
    console.log(`Research API routes registered from ${__filename} in pid ${process.pid}: ${RESEARCH_API_ROUTES.join(", ")}`);
    await safeLogInfo("Research API routes registered.", {
      routes: RESEARCH_API_ROUTES,
      serverFile: __filename,
      pid: process.pid
    });
    if (OPEN_BROWSER_ON_START) {
      openBrowser(url);
    }
  });

  startScheduler();

  if (!(await latestResultsExists())) {
    const startupScan = await startBackgroundScan({
      trigger: "startup"
    });
    startupScan.promise.catch(() => {});
  }

  return server;
}

if (require.main === module) {
  startServer().catch(async (error) => {
    await logError("Server boot failed.", error);
    process.exit(1);
  });
}

module.exports = {
  startServer,
  startBackgroundScan
};
