/**
 * This file handles lightweight parsing of human-readable market, price, and percentage strings from scraped sources so normalization happens once and the rest of the code can work with plain numbers.
 */

function parseNumberString(rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return null;
  }

  const cleaned = String(rawValue).replace(/[$,%\s,]/g, "").trim();
  if (!cleaned || cleaned === "-") {
    return null;
  }

  const multiplier = cleaned.endsWith("B")
    ? 1_000_000_000
    : cleaned.endsWith("M")
      ? 1_000_000
      : cleaned.endsWith("K")
        ? 1_000
        : 1;
  const numericPortion = multiplier === 1 ? cleaned : cleaned.slice(0, -1);
  const parsed = Number(numericPortion);

  return Number.isFinite(parsed) ? parsed * multiplier : null;
}

function parsePercentString(rawValue) {
  const parsed = parseNumberString(rawValue);
  return parsed === null ? null : parsed;
}

module.exports = {
  parseNumberString,
  parsePercentString
};
