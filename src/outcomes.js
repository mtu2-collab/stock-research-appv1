/**
 * Pure outcome math for longitudinal research. Missing horizons stay null so incomplete future data does not
 * masquerade as a real 1-week, 1-month, or 3-month result.
 */

const { roundTo } = require("./utils/math");

const HORIZON_DAYS = {
  return_1w: 7,
  return_1m: 30,
  return_3m: 90
};

const FORWARD_LABEL_HORIZONS = [5, 10, 21, 63];
const CALCULATED_FORWARD_LABEL_FIELDS = [
  "forward_return_5d",
  "forward_return_10d",
  "forward_return_21d",
  "forward_return_63d",
  "max_gain_21d",
  "max_gain_63d",
  "max_drawdown_21d",
  "max_drawdown_63d",
  "days_to_peak_63d",
  "days_to_failure",
  "hit_25pct_flag",
  "hit_50pct_flag",
  "hit_100pct_flag",
  "failed_minus25pct_flag",
  "outperformed_qqq_21d",
  "tradable_move_before_failure",
  "sustained_breakout_flag",
  "pump_and_dump_flag"
];

function toNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function dateKey(value) {
  if (!value) {
    return null;
  }
  const asString = String(value);
  const match = asString.match(/^\d{4}-\d{2}-\d{2}/);
  if (match) {
    return match[0];
  }
  const parsed = new Date(asString);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function findFirstCloseAtOrAfter(historyRows, targetDate) {
  return historyRows.find((row) => new Date(row.date) >= targetDate)?.close || null;
}

function calculateReturnPct(startPrice, endPrice) {
  if (!startPrice || !endPrice) {
    return null;
  }

  return roundTo(((endPrice / startPrice) - 1) * 100, 2);
}

function adjustedValue(row, field) {
  const rawValue = toNumber(row[field]);
  if (rawValue === null) {
    return null;
  }

  const adjustedClose = toNumber(row.adjClose ?? row.adjclose ?? row.adjustedClose ?? row.adjusted_close);
  const close = toNumber(row.close);
  if (adjustedClose === null || close === null || close === 0) {
    return rawValue;
  }

  return rawValue * (adjustedClose / close);
}

function normalizeForwardHistoryRows(historyRows) {
  return (Array.isArray(historyRows) ? historyRows : [])
    .map((row) => ({
      date: dateKey(row.date),
      close: adjustedValue(row, "close"),
      high: adjustedValue(row, "high"),
      low: adjustedValue(row, "low")
    }))
    .filter((row) => row.date && row.close !== null)
    .sort((left, right) => left.date.localeCompare(right.date));
}

function findObservationIndex(rows, observationDate) {
  const observationKey = dateKey(observationDate);
  if (!observationKey || !rows.length) {
    return -1;
  }

  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].date <= observationKey) {
      return index;
    }
  }

  return -1;
}

function findFirstHitDay(rows, entryPrice, thresholdPrice, field, predicate) {
  for (let index = 0; index < rows.length; index += 1) {
    const value = toNumber(rows[index][field]);
    if (value !== null && predicate(value, thresholdPrice, entryPrice)) {
      return index + 1;
    }
  }

  return null;
}

function calculateBenchmarkForwardReturn(observation, benchmarkRows, horizon) {
  const rows = normalizeForwardHistoryRows(benchmarkRows);
  const observationIndex = findObservationIndex(rows, observation.observation_date || observation.observation_datetime);
  const entry = observationIndex >= 0 ? rows[observationIndex] : null;
  const target = observationIndex >= 0 ? rows[observationIndex + horizon] : null;

  if (!entry?.close || !target?.close) {
    return null;
  }

  return calculateReturnPct(entry.close, target.close);
}

function calculateFutureOutcome(observation, historyRows, now = new Date()) {
  const observationDate = new Date(observation.observation_datetime);
  const startPrice = Number(observation.price || 0);
  const futureRows = historyRows.filter((row) => new Date(row.date) > observationDate);

  const outcome = {
    observation_id: observation.id,
    ticker: observation.ticker,
    return_1w: null,
    return_1m: null,
    return_3m: null,
    max_future_gain_pct: null,
    max_drawdown_pct: null
  };

  for (const [field, days] of Object.entries(HORIZON_DAYS)) {
    const targetDate = new Date(observationDate.getTime() + days * 86_400_000);
    if (now < targetDate) {
      outcome[field] = null;
      continue;
    }

    outcome[field] = calculateReturnPct(startPrice, findFirstCloseAtOrAfter(futureRows, targetDate));
  }

  if (startPrice > 0 && futureRows.length) {
    const closes = futureRows.map((row) => Number(row.close)).filter((close) => Number.isFinite(close));
    if (closes.length) {
      outcome.max_future_gain_pct = roundTo(((Math.max(...closes) / startPrice) - 1) * 100, 2);
      outcome.max_drawdown_pct = roundTo(((Math.min(...closes) / startPrice) - 1) * 100, 2);
    }
  }

  return outcome;
}

function calculateForwardLabels(observation, historyRows, options = {}) {
  const rows = normalizeForwardHistoryRows(historyRows);
  const observationDate = observation.observation_date || observation.observation_datetime;
  const observationIndex = findObservationIndex(rows, observationDate);
  const observationRow = observationIndex >= 0 ? rows[observationIndex] : null;
  const entryPrice = observationRow?.close || toNumber(observation.price);
  const label = {
    scan_id: observation.scan_id ?? null,
    stock_observation_id: observation.id,
    stock_id: observation.stock_id ?? null,
    ticker: observation.ticker,
    observation_date: dateKey(observationDate) || dateKey(observation.observation_datetime),
    forward_return_5d: null,
    forward_return_10d: null,
    forward_return_21d: null,
    forward_return_63d: null,
    max_gain_5d: null,
    max_gain_10d: null,
    max_gain_21d: null,
    max_gain_63d: null,
    max_drawdown_5d: null,
    max_drawdown_10d: null,
    max_drawdown_21d: null,
    max_drawdown_63d: null,
    days_to_peak_21d: null,
    days_to_peak_63d: null,
    days_to_failure: null,
    hit_25pct_flag: null,
    hit_50pct_flag: null,
    hit_100pct_flag: null,
    failed_minus25pct_flag: null,
    outperformed_qqq_21d: null,
    outperformed_qqq_63d: null,
    forward_return_vs_qqq_21d: null,
    forward_return_vs_qqq_63d: null,
    tradable_move_before_failure: null,
    sustained_breakout_flag: null,
    pump_and_dump_flag: null,
    gap_and_fade_label: null,
    outcome_status: "no_data",
    updated_at: options.updatedAt ?? null
  };

  if (!entryPrice || entryPrice <= 0 || observationIndex < 0) {
    return label;
  }

  const futureRows = rows.slice(observationIndex + 1);
  if (!futureRows.length) {
    label.outcome_status = "pending";
    return label;
  }

  FORWARD_LABEL_HORIZONS.forEach((horizon) => {
    const targetRow = rows[observationIndex + horizon];
    if (targetRow?.close) {
      label[`forward_return_${horizon}d`] = calculateReturnPct(entryPrice, targetRow.close);
    }

    const windowRows = futureRows.slice(0, horizon);
    if (windowRows.length >= horizon) {
      const highs = windowRows.map((row) => row.high).filter((value) => value !== null);
      const lows = windowRows.map((row) => row.low).filter((value) => value !== null);
      if (highs.length) {
        label[`max_gain_${horizon}d`] = roundTo(((Math.max(...highs) / entryPrice) - 1) * 100, 2);
      }
      if (lows.length) {
        label[`max_drawdown_${horizon}d`] = roundTo(((Math.min(...lows) / entryPrice) - 1) * 100, 2);
      }
      if (horizon === 21 || horizon === 63) {
        const peak = windowRows.reduce((best, row, index) => {
          if (row.high === null || (best && row.high <= best.high)) {
            return best;
          }
          return { high: row.high, days: index + 1 };
        }, null);
        label[`days_to_peak_${horizon}d`] = peak?.days ?? null;
      }
    }
  });

  const complete63Rows = futureRows.slice(0, 63);
  const hasComplete63 = complete63Rows.length >= 63;
  const failureDay = findFirstHitDay(complete63Rows, entryPrice, entryPrice * 0.75, "low", (value, threshold) => value <= threshold);
  const hit25Day = findFirstHitDay(complete63Rows, entryPrice, entryPrice * 1.25, "high", (value, threshold) => value >= threshold);

  label.days_to_failure = failureDay;
  if (hasComplete63) {
    label.hit_25pct_flag = label.max_gain_63d !== null ? (label.max_gain_63d >= 25 ? 1 : 0) : null;
    label.hit_50pct_flag = label.max_gain_63d !== null ? (label.max_gain_63d >= 50 ? 1 : 0) : null;
    label.hit_100pct_flag = label.max_gain_63d !== null ? (label.max_gain_63d >= 100 ? 1 : 0) : null;
    label.failed_minus25pct_flag = label.max_drawdown_63d !== null ? (label.max_drawdown_63d <= -25 ? 1 : 0) : null;
    label.tradable_move_before_failure = hit25Day !== null && (failureDay === null || hit25Day < failureDay) ? 1 : 0;
    label.pump_and_dump_flag =
      hit25Day !== null &&
      failureDay !== null &&
      failureDay > hit25Day
        ? 1
        : 0;
  }

  if (label.forward_return_21d !== null && label.max_drawdown_21d !== null) {
    label.sustained_breakout_flag = label.forward_return_21d >= 15 && label.max_drawdown_21d > -15 ? 1 : 0;
  }

  const qqq21 = calculateBenchmarkForwardReturn(observation, options.qqqHistoryRows, 21);
  const qqq63 = calculateBenchmarkForwardReturn(observation, options.qqqHistoryRows, 63);
  if (label.forward_return_21d !== null && qqq21 !== null) {
    label.forward_return_vs_qqq_21d = roundTo(label.forward_return_21d - qqq21, 2);
    label.outperformed_qqq_21d = label.forward_return_21d > qqq21 ? 1 : 0;
  }
  if (label.forward_return_63d !== null && qqq63 !== null) {
    label.forward_return_vs_qqq_63d = roundTo(label.forward_return_63d - qqq63, 2);
    label.outperformed_qqq_63d = label.forward_return_63d > qqq63 ? 1 : 0;
  }

  label.outcome_status = hasComplete63
    ? "complete"
    : CALCULATED_FORWARD_LABEL_FIELDS.some((key) => label[key] !== null)
      ? "partial"
      : "pending";

  return label;
}

module.exports = {
  HORIZON_DAYS,
  CALCULATED_FORWARD_LABEL_FIELDS,
  FORWARD_LABEL_HORIZONS,
  calculateForwardLabels,
  calculateFutureOutcome,
  normalizeForwardHistoryRows
};
