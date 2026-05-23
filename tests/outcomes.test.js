/**
 * This file keeps future-return math honest without calling Yahoo Finance.
 */

const assert = require("node:assert/strict");
const { calculateForwardLabels, calculateFutureOutcome } = require("../src/outcomes");

function buildRows(count, overrides = {}) {
  return Array.from({ length: count }, (_, index) => {
    const close = overrides.close?.[index] ?? 10;
    const date = new Date(Date.UTC(2026, 0, 1 + index, 21, 0, 0));
    return {
      date: date.toISOString(),
      open: close,
      high: overrides.high?.[index] ?? close,
      low: overrides.low?.[index] ?? close,
      close,
      adjClose: overrides.adjClose?.[index] ?? close,
      volume: 100_000
    };
  });
}

function run() {
  const observation = {
    id: 7,
    ticker: "TEST",
    price: 10,
    observation_datetime: "2026-01-01T14:30:00.000Z"
  };

  const historyRows = [
    { date: "2026-01-02T21:00:00.000Z", close: 9 },
    { date: "2026-01-08T21:00:00.000Z", close: 11 },
    { date: "2026-01-31T21:00:00.000Z", close: 13 },
    { date: "2026-04-01T21:00:00.000Z", close: 15 }
  ];

  const complete = calculateFutureOutcome(observation, historyRows, new Date("2026-04-15T00:00:00.000Z"));

  assert.equal(complete.observation_id, 7);
  assert.equal(complete.return_1w, 10);
  assert.equal(complete.return_1m, 30);
  assert.equal(complete.return_3m, 50);
  assert.equal(complete.max_future_gain_pct, 50);
  assert.equal(complete.max_drawdown_pct, -10);

  const incomplete = calculateFutureOutcome(
    observation,
    historyRows,
    new Date("2026-02-01T00:00:00.000Z")
  );

  assert.equal(incomplete.return_1w, 10);
  assert.equal(incomplete.return_1m, 30);
  assert.equal(incomplete.return_3m, null);

  const labelObservation = {
    id: 9,
    scan_id: 3,
    ticker: "LABEL",
    price: 10,
    observation_date: "2026-01-01",
    observation_datetime: "2026-01-01T14:30:00.000Z"
  };
  const close = {
    5: 11,
    10: 12,
    21: 11.5,
    63: 14
  };
  const high = {
    3: 12.6,
    20: 15.2,
    40: 20.5
  };
  const low = {
    10: 9,
    30: 7.4
  };
  const completeRows = buildRows(64, { close, high, low });
  const qqqRows = buildRows(64, {
    close: {
      0: 100,
      21: 110,
      63: 150
    }
  });
  qqqRows.forEach((row, index) => {
    if (index > 0 && index !== 21 && index !== 63) {
      row.close = 100;
      row.high = 100;
      row.low = 100;
      row.adjClose = 100;
    }
  });

  const labels = calculateForwardLabels(labelObservation, completeRows, {
    qqqHistoryRows: qqqRows,
    updatedAt: "2026-04-15T00:00:00.000Z"
  });

  assert.equal(labels.forward_return_5d, 10);
  assert.equal(labels.forward_return_10d, 20);
  assert.equal(labels.forward_return_21d, 15);
  assert.equal(labels.forward_return_63d, 40);
  assert.equal(labels.max_gain_21d, 52);
  assert.equal(labels.max_gain_63d, 105);
  assert.equal(labels.max_drawdown_21d, -10);
  assert.equal(labels.max_drawdown_63d, -26);
  assert.equal(labels.days_to_peak_63d, 40);
  assert.equal(labels.days_to_failure, 30);
  assert.equal(labels.hit_25pct_flag, 1);
  assert.equal(labels.hit_50pct_flag, 1);
  assert.equal(labels.hit_100pct_flag, 1);
  assert.equal(labels.failed_minus25pct_flag, 1);
  assert.equal(labels.outperformed_qqq_21d, 1);
  assert.equal(labels.tradable_move_before_failure, 1);
  assert.equal(labels.sustained_breakout_flag, 1);
  assert.equal(labels.pump_and_dump_flag, 1);
  assert.equal(labels.outcome_status, "complete");

  const tenDayLabels = calculateForwardLabels(labelObservation, completeRows.slice(0, 11));
  assert.equal(tenDayLabels.forward_return_5d, 10);
  assert.equal(tenDayLabels.forward_return_10d, 20);
  assert.equal(tenDayLabels.forward_return_21d, null);
  assert.equal(tenDayLabels.max_gain_21d, null);
  assert.equal(tenDayLabels.max_drawdown_21d, null);
  assert.equal(tenDayLabels.forward_return_63d, null);
  assert.equal(tenDayLabels.outcome_status, "partial");

  const partialLabels = calculateForwardLabels(labelObservation, completeRows.slice(0, 22));
  assert.equal(partialLabels.forward_return_21d, 15);
  assert.equal(partialLabels.forward_return_63d, null);
  assert.equal(partialLabels.max_drawdown_63d, null);
  assert.equal(partialLabels.hit_25pct_flag, null);
  assert.equal(partialLabels.outperformed_qqq_21d, null);
  assert.equal(partialLabels.outcome_status, "partial");

  const pendingLabels = calculateForwardLabels(labelObservation, completeRows.slice(0, 1));
  assert.equal(pendingLabels.forward_return_5d, null);
  assert.equal(pendingLabels.outcome_status, "pending");

  const noDataLabels = calculateForwardLabels(labelObservation, []);
  assert.equal(noDataLabels.outcome_status, "no_data");

  const latePumpRows = buildRows(64, {
    high: {
      30: 12.6
    },
    low: {
      45: 7.4
    }
  });
  const latePumpLabels = calculateForwardLabels(labelObservation, latePumpRows);
  assert.equal(latePumpLabels.max_gain_21d, 0);
  assert.equal(latePumpLabels.pump_and_dump_flag, 1);
}

module.exports = {
  run
};
