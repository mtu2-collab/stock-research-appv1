/**
 * This file protects the research-persistence split: SQLite gets every qualified survivor while the dashboard
 * still receives only the configured top-count slice.
 */

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { TOP_STOCK_COUNT } = require("../src/config");
const { connectDatabase } = require("../src/db");
const {
  buildResearchObservationsForPersistence,
  classifyScanType,
  computeScanResultHash,
  markQualifiedForPersistence,
  persistScanObservations
} = require("../src/pipeline");

function createTempDatabasePath() {
  const tempDir = path.join(__dirname, ".tmp");
  fs.mkdirSync(tempDir, { recursive: true });
  return path.join(tempDir, `pipeline-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
}

function buildHistoryRows() {
  return Array.from({ length: 92 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
    return {
      date,
      open: 10 + index,
      high: 11 + index,
      low: 9 + index,
      close: 10 + index,
      volume: 100_000 + index * 1_000
    };
  });
}

function buildPersistenceStock(overrides = {}) {
  return {
    ticker: "DUPL",
    companyName: "Duplicate Labs",
    normalizedSector: "semiconductors",
    marketCap: 900_000_000,
    latestClose: 100,
    avg30dVolume: 500_000,
    volumeSpike: 3.2,
    fiveDayReturnPct: 22,
    moveAgeCalendarDays: 6,
    recencyDays: 6,
    fiftyTwoWeekHigh: 120,
    history90d: buildHistoryRows(),
    rankInScan: 1,
    displayedOnDashboard: true,
    persistenceTier: "dashboard",
    researchAssessment: {
      observationTier: "dashboard",
      isDashboardQualified: true,
      isResearchQualified: true,
      isNearMiss: false,
      failedRules: [],
      passedRules: [],
      nearMissReason: null,
      supportingSignalCount: 4
    },
    score: {
      qualified: true,
      compositeScore: 80,
      subScores: {
        volumeScore: 20,
        sectorRelevanceScore: 15,
        momentumScore: 18,
        freshnessScore: 16,
        filingScore: 5,
        dataConfidenceScore: 6
      }
    },
    secMatchedTerms: ["artificial intelligence"],
    secFilingFeatureSources: [{
      hit: {
        _id: "0001234567-26-000010:dupl-20260501.htm",
        _source: {
          ciks: ["0001234567"],
          adsh: "0001234567-26-000010",
          form: "10-Q",
          file_date: "2026-05-02"
        }
      },
      filingText: "Strong demand for artificial intelligence revenue and record backlog growth."
    }],
    sourceConfidence: {},
    ...overrides
  };
}

async function run() {
  const qualifiedStocks = Array.from({ length: TOP_STOCK_COUNT + 3 }, (_, index) => ({
    ticker: `T${String(index + 1).padStart(2, "0")}`,
    score: {
      qualified: true,
      compositeScore: 100 - index
    }
  }));

  const qualifiedForPersistence = markQualifiedForPersistence(qualifiedStocks);
  const finalRanked = qualifiedForPersistence
    .slice(0, TOP_STOCK_COUNT)
    .map((stock, index) => ({
      ...stock,
      rank: index + 1
    }));

  assert.equal(qualifiedForPersistence.length, TOP_STOCK_COUNT + 3);
  assert.equal(finalRanked.length, TOP_STOCK_COUNT);

  assert.deepEqual(
    qualifiedForPersistence.map((stock) => stock.rankInScan),
    Array.from({ length: TOP_STOCK_COUNT + 3 }, (_, index) => index + 1)
  );

  assert.equal(qualifiedForPersistence.filter((stock) => stock.displayedOnDashboard).length, TOP_STOCK_COUNT);
  assert.equal(qualifiedForPersistence[TOP_STOCK_COUNT - 1].displayedOnDashboard, true);
  assert.equal(qualifiedForPersistence[TOP_STOCK_COUNT].displayedOnDashboard, false);

  const dashboardStocks = markQualifiedForPersistence([
    {
      ticker: "DASH",
      normalizedSector: "semiconductors",
      marketCap: 900_000_000,
      latestClose: 8,
      avg30dVolume: 600_000,
      volumeSpike: 4,
      fiveDayReturnPct: 20,
      moveAgeCalendarDays: 8,
      upDaysLast5: 4,
      score: { qualified: true, compositeScore: 50 }
    }
  ]);
  const researchObservations = buildResearchObservationsForPersistence([
    dashboardStocks[0],
    {
      ticker: "RESEARCH",
      normalizedSector: "semiconductors",
      marketCap: 800_000_000,
      latestClose: 6,
      avg30dVolume: 500_000,
      volumeSpike: 2.2,
      fiveDayReturnPct: 11,
      moveAgeCalendarDays: 22,
      upDaysLast5: 3,
      fiftyTwoWeekHigh: 8
    },
    {
      ticker: "NEARMISS",
      normalizedSector: "AI software",
      marketCap: 700_000_000,
      latestClose: 5,
      avg30dVolume: 500_000,
      volumeSpike: 1.7,
      fiveDayReturnPct: 12,
      moveAgeCalendarDays: 20,
      upDaysLast5: 3,
      fiftyTwoWeekHigh: 7
    },
    {
      ticker: "JUNK",
      normalizedSector: null,
      marketCap: 50_000_000,
      latestClose: 1,
      avg30dVolume: 10_000,
      volumeSpike: 1.1,
      fiveDayReturnPct: 2,
      moveAgeCalendarDays: 80
    }
  ], dashboardStocks);

  assert.deepEqual(
    researchObservations.map((stock) => stock.ticker),
    ["RESEARCH", "NEARMISS"]
  );
  assert.equal(researchObservations[0].researchAssessment.observationTier, "research");
  assert.equal(researchObservations[1].researchAssessment.observationTier, "near_miss");
  assert.equal(researchObservations.some((stock) => stock.ticker === "DASH"), false);

  assert.equal(classifyScanType("manual"), "production");
  assert.equal(classifyScanType("validation-test"), "validation");
  assert.equal(classifyScanType("smoke-test"), "test");
  assert.equal(
    computeScanResultHash({ timestamp: "a", stocks: [{ ticker: "HASH", score: 1 }] }),
    computeScanResultHash({ timestamp: "b", stocks: [{ score: 1, ticker: "HASH" }] })
  );
  assert.notEqual(
    computeScanResultHash({ stocks: [{ ticker: "HASH", score: 1 }] }),
    computeScanResultHash({ stocks: [{ ticker: "HASH", score: 2 }] })
  );

  const databasePath = createTempDatabasePath();
  try {
    const basePersistencePayload = {
      scanSettings: { fiveDayGainMinPct: 15 },
      trigger: "manual",
      observationDate: "2026-05-16",
      observationDatetime: "2026-05-16T12:00:00.000Z",
      sourceUniverse: "test",
      screenerProfile: "test",
      observationStocks: [buildPersistenceStock()],
      dashboardShownCount: 1,
      filterCounts: {
        universe: 10,
        afterMarketCap: 5,
        afterMomentum: 2,
        afterVolume: 1,
        afterRecency: 0,
        dashboardQualifiedCount: 1,
        dashboardShown: 1,
        researchObservationCount: 1,
        nearMissCount: 0,
        rejectedCount: 0
      },
      sourceHealth: { yahoo: "ok", sec: "ok" },
      rawSnapshotPaths: {},
      rejections: [],
      priceHistoryStocks: [
        buildPersistenceStock(),
        buildPersistenceStock({ ticker: "RAWONLY" })
      ],
      benchmarkHistories: {
        spy: buildHistoryRows(),
        qqq: buildHistoryRows()
      },
      logError: async () => {},
      databasePath
    };

    const firstWrite = await persistScanObservations(basePersistencePayload);
    const duplicateWrite = await persistScanObservations({
      ...basePersistencePayload,
      observationDatetime: "2026-05-16T12:05:00.000Z"
    });
    const dbForFallbackSetup = connectDatabase(databasePath);
    try {
      dbForFallbackSetup.prepare("UPDATE scans SET research_fingerprint = NULL WHERE id = ?").run(firstWrite.scanId);
    } finally {
      dbForFallbackSetup.close();
    }
    const fallbackDuplicateWrite = await persistScanObservations({
      ...basePersistencePayload,
      observationDatetime: "2026-05-16T12:07:00.000Z"
    });
    const differentWrite = await persistScanObservations({
      ...basePersistencePayload,
      observationDatetime: "2026-05-16T12:10:00.000Z",
      observationStocks: [buildPersistenceStock({ volumeSpike: 3.4 })]
    });
    assert.equal(firstWrite.duplicateSkipped, false);
    assert.equal(duplicateWrite.duplicateSkipped, true);
    assert.equal(duplicateWrite.scanId, firstWrite.scanId);
    assert.equal(fallbackDuplicateWrite.duplicateSkipped, true);
    assert.equal(fallbackDuplicateWrite.scanId, firstWrite.scanId);
    assert.equal(differentWrite.duplicateSkipped, false);
    assert.equal(firstWrite.priceHistorySnapshotsWritten, 184);
    assert.equal(firstWrite.filingFeaturesAttempted, 1);
    assert.equal(firstWrite.filingFeaturesWritten, 1);
    assert.equal(duplicateWrite.priceHistorySnapshotsWritten, 0);
    assert.equal(differentWrite.priceHistorySnapshotsWritten, 184);

    const db = connectDatabase(databasePath);
    try {
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scans").get().count, 2);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM stock_observations").get().count, 2);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM price_history_snapshots").get().count, 184);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM price_history_snapshots GROUP BY ticker, date, source HAVING COUNT(*) > 1").all().length, 0);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM price_history_snapshots WHERE ticker = 'DUPL' AND observation_id IS NOT NULL").get().count, 92);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM price_history_snapshots WHERE ticker = 'RAWONLY' AND observation_id IS NULL").get().count, 92);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM daily_market_features").get().count, 2);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM daily_market_features GROUP BY stock_observation_id HAVING COUNT(*) > 1").all().length, 0);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM filing_features").get().count, 2);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM filing_features WHERE extraction_status = 'text_fetched'").get().count, 2);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(databasePath, { force: true });
    fs.rmSync(`${databasePath}-wal`, { force: true });
    fs.rmSync(`${databasePath}-shm`, { force: true });
  }
}

module.exports = {
  run
};
