/**
 * Updates longitudinal outcome rows for historical observations. This stays server-side and deliberately
 * lightweight: batched Yahoo requests, simple throttling, and nullable horizons for incomplete future data.
 */

const { connectDatabase, getObservationsNeedingOutcomeUpdate, upsertForwardLabels, upsertFutureOutcome } = require("../db");
const { fetchYahooHistoryBetween } = require("../fetcher");
const { logError, logInfo } = require("../logger");
const { calculateForwardLabels, calculateFutureOutcome } = require("../outcomes");
const { buildForwardLabelPlaceholder } = require("../researchFeatures");
const { delay } = require("../utils/delay");
const { formatIsoTimestamp } = require("../utils/dates");

const OUTCOME_BATCH_LIMIT = 200;
const OUTCOME_TICKER_DELAY_MS = 1_000;

function groupObservationsByTicker(observations) {
  const groups = new Map();

  observations.forEach((observation) => {
    if (!groups.has(observation.ticker)) {
      groups.set(observation.ticker, []);
    }
    groups.get(observation.ticker).push(observation);
  });

  return groups;
}

function getEarliestObservationDate(observations) {
  const earliestMs = Math.min(
    ...observations.map((observation) => new Date(observation.observation_datetime).getTime())
  );
  return new Date(earliestMs - 86_400_000).toISOString();
}

async function fetchQqqHistory(observations, runId) {
  if (!observations.length) {
    return { rows: [], available: false };
  }

  try {
    const rows = await fetchYahooHistoryBetween("QQQ", {
      period1: getEarliestObservationDate(observations),
      period2: new Date().toISOString(),
      runId
    });
    return { rows, available: rows.length > 0 };
  } catch (error) {
    await logError("QQQ history fetch failed; benchmark labels will remain null.", error, {
      runId,
      ticker: "QQQ"
    });
    return { rows: [], available: false };
  }
}

function buildErrorForwardLabel(observation, updatedAt) {
  return {
    ...buildForwardLabelPlaceholder(observation),
    outcome_status: "error",
    updated_at: updatedAt
  };
}

async function updateOutcomes() {
  const runId = `outcomes-${formatIsoTimestamp().replace(/[:.]/g, "-")}`;
  const db = connectDatabase();

  try {
    const observations = getObservationsNeedingOutcomeUpdate(db, { limit: OUTCOME_BATCH_LIMIT });
    const groups = groupObservationsByTicker(observations);

    await logInfo("Starting future outcome update.", {
      runId,
      observationsChecked: observations.length,
      tickers: groups.size
    });

    const qqqHistory = await fetchQqqHistory(observations, runId);
    let legacyOutcomesUpdated = 0;
    let forwardLabelsUpdated = 0;
    let skippedRecords = 0;

    for (const [ticker, tickerObservations] of groups.entries()) {
      try {
        const historyRows = await fetchYahooHistoryBetween(ticker, {
          period1: getEarliestObservationDate(tickerObservations),
          period2: new Date().toISOString(),
          runId
        });

        for (const observation of tickerObservations) {
          const updatedAt = formatIsoTimestamp();
          try {
            upsertFutureOutcome(db, {
              ...calculateFutureOutcome(observation, historyRows),
              outcome_last_updated: updatedAt
            });
            legacyOutcomesUpdated += 1;

            const forwardLabel = calculateForwardLabels(observation, historyRows, {
              qqqHistoryRows: qqqHistory.rows,
              updatedAt
            });
            upsertForwardLabels(db, [forwardLabel]);
            forwardLabelsUpdated += 1;
          } catch (error) {
            skippedRecords += 1;
            upsertForwardLabels(db, [buildErrorForwardLabel(observation, updatedAt)]);
            await logError("Outcome calculation failed for observation; continuing.", error, {
              runId,
              ticker,
              observationId: observation.id
            });
          }
        }
      } catch (error) {
        skippedRecords += tickerObservations.length;
        await logError("Future outcome update failed for ticker; continuing.", error, {
          runId,
          ticker,
          observations: tickerObservations.length
        });
      }

      await delay(OUTCOME_TICKER_DELAY_MS);
    }

    await logInfo("Completed future outcome update.", {
      runId,
      observationsChecked: observations.length,
      legacyOutcomesUpdated,
      forwardLabelsUpdated,
      skippedRecords,
      qqqAvailable: qqqHistory.available
    });

    return {
      observationsChecked: observations.length,
      legacyOutcomesUpdated,
      forwardLabelsUpdated,
      skippedRecords,
      qqqAvailable: qqqHistory.available
    };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  updateOutcomes().catch(async (error) => {
    await logError("Future outcome update command failed.", error);
    process.exit(1);
  });
}

module.exports = {
  OUTCOME_BATCH_LIMIT,
  OUTCOME_TICKER_DELAY_MS,
  groupObservationsByTicker,
  updateOutcomes
};
