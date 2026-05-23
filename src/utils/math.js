/**
 * This file contains tiny numeric helpers used by the scoring and normalization pipeline so formulas stay readable and edge-case handling remains consistent across modules.
 */

function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
}

function average(values) {
  if (!values.length) {
    return 0;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function roundTo(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function safeNumber(value, fallback = 0) {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : fallback;
}

module.exports = {
  clamp,
  average,
  roundTo,
  safeNumber
};
