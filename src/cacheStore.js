/**
 * This file owns runtime file storage for caches, raw payload snapshots, and daily result artifacts so the fetch pipeline can stay focused on data work instead of path juggling and JSON persistence.
 */

const fs = require("fs/promises");
const path = require("path");
const {
  CACHE_DIR,
  RAW_CACHE_DIR,
  RESULTS_DIR,
  LOGS_DIR,
  DATA_DIR,
  APP_TIMEZONE
} = require("./config");
const { formatDateKey, formatIsoTimestamp } = require("./utils/dates");

const LATEST_RESULTS_PATH = path.join(CACHE_DIR, "latest.json");
const UNIVERSE_CACHE_PATH = path.join(CACHE_DIR, "universe.json");

async function ensureRuntimeDirectories() {
  const directories = [
    CACHE_DIR,
    RAW_CACHE_DIR,
    RESULTS_DIR,
    LOGS_DIR,
    DATA_DIR,
    path.join(RAW_CACHE_DIR, "finviz"),
    path.join(RAW_CACHE_DIR, "yahoo"),
    path.join(RAW_CACHE_DIR, "alpha-vantage"),
    path.join(RAW_CACHE_DIR, "sec")
  ];

  await Promise.all(directories.map((directoryPath) => fs.mkdir(directoryPath, { recursive: true })));
}

async function readJson(filePath, fallback = null) {
  try {
    const fileContents = await fs.readFile(filePath, "utf8");
    return JSON.parse(fileContents);
  } catch (error) {
    if (error.code === "ENOENT") {
      return fallback;
    }
    throw error;
  }
}

async function writeJson(filePath, payload) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
}

async function writeRawResponse({ source, name, payload, runId }) {
  const safeName = name.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase();
  const outputPath = path.join(RAW_CACHE_DIR, source, `${runId}-${safeName}.json`);
  await writeJson(outputPath, payload);
  return outputPath;
}

async function loadLatestResults() {
  return readJson(LATEST_RESULTS_PATH, null);
}

async function loadMostRecentNonEmptyDailyResults() {
  let entries = [];
  try {
    entries = await fs.readdir(RESULTS_DIR, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }

  const files = await Promise.all(entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map(async (entry) => {
      const filePath = path.join(RESULTS_DIR, entry.name);
      const stats = await fs.stat(filePath);
      return { filePath, mtimeMs: stats.mtimeMs };
    }));

  files.sort((left, right) => right.mtimeMs - left.mtimeMs);

  for (const file of files) {
    const payload = await readJson(file.filePath, null);
    if (Array.isArray(payload?.stocks) && payload.stocks.length > 0) {
      return payload;
    }
  }

  return null;
}

async function loadLatestResultsForDashboard() {
  const latest = await loadLatestResults();
  if (!latest || (Array.isArray(latest.stocks) && latest.stocks.length > 0)) {
    return latest;
  }

  const fallback = await loadMostRecentNonEmptyDailyResults();
  if (!fallback) {
    return latest;
  }

  return {
    ...fallback,
    preservedLatestCache: true,
    preservedFromRunId: fallback.runId || null,
    lastAttemptedRun: {
      runId: latest.runId || null,
      startedAt: latest.startedAt || null,
      lastUpdated: latest.lastUpdated || null,
      trigger: latest.trigger || null,
      sourceHealth: latest.sourceHealth || null,
      filterCounts: latest.filterCounts || null,
      notice: latest.notice || null
    },
    notice: [
      "Latest dashboard restored from the last non-empty saved scan because the newest scan produced no dashboard cards.",
      fallback.notice || ""
    ].filter(Boolean).join(" ")
  };
}

async function saveLatestResults(resultsPayload) {
  await writeJson(LATEST_RESULTS_PATH, resultsPayload);
}

async function saveDailyResults(resultsPayload, dateKey = formatDateKey(new Date(), APP_TIMEZONE)) {
  const outputPath = path.join(RESULTS_DIR, `${dateKey}.json`);
  await writeJson(outputPath, resultsPayload);
  return outputPath;
}

async function loadUniverseCache() {
  return readJson(UNIVERSE_CACHE_PATH, null);
}

async function saveUniverseCache(universePayload) {
  await writeJson(UNIVERSE_CACHE_PATH, universePayload);
}

function createRunId() {
  return formatIsoTimestamp().replace(/[:.]/g, "-");
}

module.exports = {
  LATEST_RESULTS_PATH,
  UNIVERSE_CACHE_PATH,
  ensureRuntimeDirectories,
  readJson,
  writeJson,
  writeRawResponse,
  loadLatestResults,
  loadLatestResultsForDashboard,
  loadMostRecentNonEmptyDailyResults,
  saveLatestResults,
  saveDailyResults,
  loadUniverseCache,
  saveUniverseCache,
  createRunId
};
