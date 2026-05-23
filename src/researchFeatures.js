/**
 * Builds nullable Prompt 2B research feature rows from data the scanner already has.
 * No external calls are made here; unavailable future-facing fields are left NULL.
 */

const { roundTo } = require("./utils/math");

const V1_EXPERIMENTAL_SCORING_VERSION = "v1_experimental_snapshot";

function toNumber(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function safeDivide(numerator, denominator) {
  const left = toNumber(numerator);
  const right = toNumber(denominator);
  if (left === null || right === null || right === 0) {
    return null;
  }
  return left / right;
}

function percentChange(current, previous) {
  const ratio = safeDivide(current, previous);
  if (ratio === null) {
    return null;
  }
  return roundTo((ratio - 1) * 100, 2);
}

function average(values) {
  const numericValues = values.map(toNumber).filter((value) => value !== null);
  if (!numericValues.length) {
    return null;
  }
  return numericValues.reduce((sum, value) => sum + value, 0) / numericValues.length;
}

function sum(values) {
  const numericValues = values.map(toNumber).filter((value) => value !== null);
  if (!numericValues.length) {
    return null;
  }
  return numericValues.reduce((total, value) => total + value, 0);
}

function standardDeviation(values) {
  const numericValues = values.map(toNumber).filter((value) => value !== null);
  if (!numericValues.length) {
    return null;
  }
  const mean = average(numericValues);
  const variance = average(numericValues.map((value) => (value - mean) ** 2));
  return variance === null ? null : Math.sqrt(variance);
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
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString().slice(0, 10);
}

function sanitizeNumber(value, decimals = 4) {
  const numeric = toNumber(value);
  if (numeric === null) {
    return null;
  }
  return roundTo(numeric, decimals);
}

function clamp(value, minimum = 0, maximum = 100) {
  const numeric = toNumber(value);
  if (numeric === null) {
    return null;
  }
  return Math.min(Math.max(numeric, minimum), maximum);
}

function scoreRange(value, weakValue, strongValue) {
  const numeric = toNumber(value);
  if (numeric === null) {
    return null;
  }
  if (numeric <= weakValue) {
    return 0;
  }
  if (numeric >= strongValue) {
    return 100;
  }
  return ((numeric - weakValue) / (strongValue - weakValue)) * 100;
}

function scoreInverse(value, strongValue, weakValue) {
  const numeric = toNumber(value);
  if (numeric === null) {
    return null;
  }
  if (numeric <= strongValue) {
    return 100;
  }
  if (numeric >= weakValue) {
    return 0;
  }
  return 100 - ((numeric - strongValue) / (weakValue - strongValue)) * 100;
}

function weightedAverage(parts) {
  const valid = parts.filter((part) => part.value !== null && !Number.isNaN(part.value));
  const totalWeight = valid.reduce((sumValue, part) => sumValue + part.weight, 0);
  const fullWeight = parts.reduce((sumValue, part) => sumValue + part.weight, 0);

  if (!valid.length || totalWeight === 0) {
    return {
      score: null,
      coveragePct: 0
    };
  }

  const score = valid.reduce((sumValue, part) =>
    sumValue + part.value * (part.weight / totalWeight), 0
  );

  return {
    score: sanitizeNumber(clamp(score), 2),
    coveragePct: sanitizeNumber(fullWeight > 0 ? (totalWeight / fullWeight) * 100 : 0, 2)
  };
}

function boundedScore(value) {
  const score = clamp(value);
  return score === null ? null : roundTo(score, 2);
}

function booleanScore(value, trueScore = 100, falseScore = 0) {
  if (value === null || value === undefined) {
    return null;
  }
  return value ? trueScore : falseScore;
}

function addMissing(missing, group, field) {
  if (!missing[group]) {
    missing[group] = [];
  }
  if (!missing[group].includes(field)) {
    missing[group].push(field);
  }
}

function recordInput(inputs, missing, group, field, value) {
  inputs[field] = value ?? null;
  if (value === null || value === undefined) {
    addMissing(missing, group, field);
  }
  return value ?? null;
}

function scoreWeightedSubscore({ group, parts, inputs, missing, minimumCoveragePct = 50 }) {
  parts.forEach((part) => recordInput(inputs, missing, group, part.inputName, part.inputValue));
  const result = weightedAverage(parts.map((part) => ({
    ...part,
    value: part.score
  })));
  return {
    score: result.coveragePct < minimumCoveragePct ? null : result.score,
    coveragePct: result.coveragePct,
    parts: parts.map((part) => ({
      name: part.name,
      inputName: part.inputName,
      inputValue: part.inputValue ?? null,
      score: part.score === null ? null : boundedScore(part.score),
      weight: part.weight
    }))
  };
}

function normalizeHistoryRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      ...row,
      date: dateKey(row.date),
      open: toNumber(row.open),
      high: toNumber(row.high),
      low: toNumber(row.low),
      close: toNumber(row.close),
      volume: toNumber(row.volume)
    }))
    .filter((row) => row.date)
    .sort((left, right) => left.date.localeCompare(right.date));
}

function selectObservationIndex(rows, observationDate) {
  const cutoff = dateKey(observationDate);
  if (!rows.length) {
    return -1;
  }
  if (!cutoff) {
    return rows.length - 1;
  }
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].date <= cutoff) {
      return index;
    }
  }
  return -1;
}

function trailingInclusiveRows(rows, endIndex, count) {
  if (endIndex < 0 || count <= 0) {
    return [];
  }
  return rows.slice(Math.max(0, endIndex - count + 1), endIndex + 1);
}

function priorRows(rows, endIndex, count) {
  if (endIndex <= 0 || count <= 0) {
    return [];
  }
  return rows.slice(Math.max(0, endIndex - count), endIndex);
}

function averageField(rows, field) {
  return average(rows.map((row) => row[field]));
}

function ratio(numerator, denominator, decimals = 4) {
  const value = safeDivide(numerator, denominator);
  return value === null ? null : roundTo(value, decimals);
}

function highDistance(currentClose, highValue) {
  const close = toNumber(currentClose);
  const high = toNumber(highValue);
  if (close === null || high === null || high <= 0) {
    return null;
  }
  return roundTo(((high - close) / high) * 100, 2);
}

function priorHigh(rows, endIndex, count) {
  const window = priorRows(rows, endIndex, count);
  if (window.length < count) {
    return null;
  }
  const highs = window.map((row) => row.high).filter((value) => value !== null);
  return highs.length === count ? Math.max(...highs) : null;
}

function breakoutFlag(rows, endIndex, count) {
  const high = priorHigh(rows, endIndex, count);
  const close = rows[endIndex]?.close;
  if (high === null || close === null) {
    return null;
  }
  return close > high ? 1 : 0;
}

function trueRange(rows, index) {
  const row = rows[index];
  const previousClose = rows[index - 1]?.close;
  if (!row || row.high === null || row.low === null || previousClose === null || previousClose === undefined) {
    return null;
  }
  return Math.max(
    row.high - row.low,
    Math.abs(row.high - previousClose),
    Math.abs(row.low - previousClose)
  );
}

function atrValue(rows, endIndex, count = 14) {
  if (endIndex < count) {
    return null;
  }
  const ranges = [];
  for (let index = endIndex - count + 1; index <= endIndex; index += 1) {
    const range = trueRange(rows, index);
    if (range === null) {
      return null;
    }
    ranges.push(range);
  }
  return average(ranges);
}

function atrPercentile90d(rows, endIndex) {
  const current = atrValue(rows, endIndex, 14);
  if (current === null) {
    return null;
  }
  const startIndex = Math.max(14, endIndex - 89);
  const values = [];
  for (let index = startIndex; index <= endIndex; index += 1) {
    const value = atrValue(rows, index, 14);
    if (value !== null) {
      values.push(value);
    }
  }
  if (values.length < 20) {
    return null;
  }
  const rank = values.filter((value) => value <= current).length;
  return roundTo((rank / values.length) * 100, 2);
}

function rangeCompressionRatio(rows, endIndex) {
  const latest5 = trailingInclusiveRows(rows, endIndex, 5);
  const prior20 = rows.slice(Math.max(0, endIndex - 24), endIndex - 4);
  if (latest5.length < 5 || prior20.length < 20) {
    return null;
  }
  const latestAverage = average(latest5.map((row) =>
    row.high !== null && row.low !== null ? row.high - row.low : null
  ));
  const priorAverage = average(prior20.map((row) =>
    row.high !== null && row.low !== null ? row.high - row.low : null
  ));
  return ratio(latestAverage, priorAverage, 4);
}

function dailyReturns(rows, endIndex, count) {
  if (endIndex < count) {
    return null;
  }
  const returns = [];
  for (let index = endIndex - count + 1; index <= endIndex; index += 1) {
    const change = percentChange(rows[index]?.close, rows[index - 1]?.close);
    if (change === null) {
      return null;
    }
    returns.push(change);
  }
  return returns;
}

function realizedVolatility(rows, endIndex, count) {
  const returns = dailyReturns(rows, endIndex, count);
  if (!returns) {
    return null;
  }
  const value = standardDeviation(returns);
  return value === null ? null : roundTo(value, 4);
}

function trailingAverageForDay(rows, index, field, count) {
  const window = priorRows(rows, index, count);
  if (window.length < count) {
    return null;
  }
  return averageField(window, field);
}

function highVolumeDays(rows, endIndex, count = 20) {
  const startIndex = endIndex - count + 1;
  if (startIndex < 0) {
    return null;
  }
  let total = 0;
  for (let index = startIndex; index <= endIndex; index += 1) {
    const avg30Volume = trailingAverageForDay(rows, index, "volume", 30);
    const volume = rows[index]?.volume;
    if (avg30Volume === null || volume === null) {
      return null;
    }
    if (volume > avg30Volume) {
      total += 1;
    }
  }
  return total;
}

function accumulationDays(rows, endIndex, count = 20) {
  const startIndex = endIndex - count + 1;
  if (startIndex < 0) {
    return null;
  }
  let total = 0;
  for (let index = startIndex; index <= endIndex; index += 1) {
    const avg30Volume = trailingAverageForDay(rows, index, "volume", 30);
    const volume = rows[index]?.volume;
    const close = rows[index]?.close;
    const priorClose = rows[index - 1]?.close;
    if (avg30Volume === null || volume === null || close === null || priorClose === null || priorClose === undefined) {
      return null;
    }
    if (close > priorClose && volume > avg30Volume) {
      total += 1;
    }
  }
  return total;
}

function upVolumeRatio(rows, endIndex, count = 20) {
  const window = trailingInclusiveRows(rows, endIndex, count);
  if (window.length < count || endIndex - count + 1 <= 0) {
    return null;
  }
  let upVolume = 0;
  let totalVolume = 0;
  for (let index = endIndex - count + 1; index <= endIndex; index += 1) {
    const volume = rows[index]?.volume;
    const close = rows[index]?.close;
    const priorClose = rows[index - 1]?.close;
    if (volume === null || close === null || priorClose === null || priorClose === undefined) {
      return null;
    }
    totalVolume += volume;
    if (close > priorClose) {
      upVolume += volume;
    }
  }
  return totalVolume > 0 ? roundTo(upVolume / totalVolume, 4) : null;
}

function benchmarkReturn(rows, currentDate, count) {
  const index = rows.findIndex((row) => row.date === currentDate);
  if (index < count || index < 0) {
    return null;
  }
  return percentChange(rows[index].close, rows[index - count].close);
}

function outperformDays20d(stockRows, stockEndIndex, benchmarkRows) {
  if (!benchmarkRows.length || stockEndIndex < 20) {
    return null;
  }
  const benchmarkByDate = new Map(benchmarkRows.map((row, index) => [row.date, { row, index }]));
  let comparableDays = 0;
  let outperformDays = 0;
  for (let index = stockEndIndex - 19; index <= stockEndIndex; index += 1) {
    const stockDate = stockRows[index]?.date;
    const benchmark = benchmarkByDate.get(stockDate);
    if (!benchmark || benchmark.index <= 0) {
      return null;
    }
    const stockReturn = percentChange(stockRows[index]?.close, stockRows[index - 1]?.close);
    const benchmarkReturnValue = percentChange(
      benchmark.row.close,
      benchmarkRows[benchmark.index - 1]?.close
    );
    if (stockReturn === null || benchmarkReturnValue === null) {
      return null;
    }
    comparableDays += 1;
    if (stockReturn > benchmarkReturnValue) {
      outperformDays += 1;
    }
  }
  return comparableDays === 20 ? outperformDays : null;
}

function firstAvailableNumber(...values) {
  for (const value of values) {
    const numeric = toNumber(value);
    if (numeric !== null) {
      return numeric;
    }
  }
  return null;
}

function flattenFeatureSources(...sources) {
  const flattened = [];
  sources.forEach((source) => {
    if (!source || typeof source !== "object") {
      return;
    }
    if (Array.isArray(source)) {
      flattened.push(...flattenFeatureSources(...source));
      return;
    }
    flattened.push(source);
  });
  return flattened;
}

function firstAvailableFeatureNumber(sources, aliases) {
  for (const source of sources) {
    for (const alias of aliases) {
      const numeric = toNumber(source?.[alias]);
      if (numeric !== null) {
        return numeric;
      }
    }
  }
  return null;
}

function calculateRelativeStrength(stockReturn, benchmarkRows, currentDate, count) {
  const benchmark = benchmarkReturn(benchmarkRows, currentDate, count);
  if (stockReturn === null || benchmark === null) {
    return null;
  }
  return roundTo(stockReturn - benchmark, 2);
}

function sanitizeRow(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (typeof value === "number" && !Number.isFinite(value)) {
      return [key, null];
    }
    return [key, value ?? null];
  }));
}

function buildDailyMarketFeatureRows(stock, {
  scanId = null,
  stockObservationId = null,
  observationDate = null,
  spyHistoryRows = [],
  qqqHistoryRows = [],
  benchmarkHistories = null
} = {}) {
  const rows = normalizeHistoryRows(stock?.history90d);
  if (!stock?.ticker || !rows.length) {
    return [];
  }

  const index = selectObservationIndex(rows, observationDate || stock.observationDate || stock.observation_date);
  if (index < 0) {
    return [];
  }

  const row = rows[index];
  const close = row.close;
  const open = row.open;
  const high = row.high;
  const low = row.low;
  const volume = row.volume;
  const previousRow = rows[index - 1] || null;
  const prior30Rows = priorRows(rows, index, 30);
  const prior90Rows = priorRows(rows, index, 90);
  const trailing5Rows = trailingInclusiveRows(rows, index, 5);
  const trailing20Rows = trailingInclusiveRows(rows, index, 20);
  const trailing10Rows = trailingInclusiveRows(rows, index, 10);
  const avg30Volume = prior30Rows.length >= 30 ? averageField(prior30Rows, "volume") : null;
  const avg90Volume = prior90Rows.length >= 90 ? averageField(prior90Rows, "volume") : null;
  const avg30DollarVolume = prior30Rows.length >= 30 ? average(prior30Rows.map((item) =>
    item.close === null || item.volume === null ? null : item.close * item.volume
  )) : null;
  const range = high !== null && low !== null ? high - low : null;
  const dollarVolume = close !== null && volume !== null ? close * volume : null;
  const marketCap = firstAvailableNumber(stock.marketCap, stock.market_cap);
  const floatShares = firstAvailableNumber(stock.floatShares, stock.float_shares, stock.float);
  const sharesOutstanding = firstAvailableNumber(stock.sharesOutstanding, stock.shares_outstanding);
  const fiftyTwoWeekHigh = firstAvailableNumber(stock.fiftyTwoWeekHigh, stock.fifty_two_week_high);
  const stockReturn5d = index >= 5 ? percentChange(close, rows[index - 5].close) : null;
  const stockReturn20d = index >= 20 ? percentChange(close, rows[index - 20].close) : null;
  const stockReturn60d = index >= 60 ? percentChange(close, rows[index - 60].close) : null;
  const spyRows = normalizeHistoryRows(benchmarkHistories?.spy || spyHistoryRows);
  const qqqRows = normalizeHistoryRows(benchmarkHistories?.qqq || qqqHistoryRows);
  const preferredBenchmarkRows = qqqRows.length ? qqqRows : spyRows;
  const atr14 = atrValue(rows, index, 14);
  const currentAtrPct = atr14 !== null && close ? (atr14 / close) * 100 : null;
  const avg5Volume = trailing5Rows.length >= 5 ? averageField(trailing5Rows, "volume") : null;
  const avg20Volume = trailing20Rows.length >= 20 ? averageField(trailing20Rows, "volume") : null;
  const avg10Volume = trailing10Rows.length >= 10 ? averageField(trailing10Rows, "volume") : null;
  const prior30ForAcceleration = priorRows(rows, index - 9, 30);
  const high20 = priorHigh(rows, index, 20);
  const high50 = priorHigh(rows, index, 50);
  const high252 = priorHigh(rows, index, 252);
  const highestVolume90 = trailingInclusiveRows(rows, index, 90).map((item) => item.volume).filter((item) => item !== null);

  return [sanitizeRow({
    scan_id: scanId,
    stock_id: null,
    ticker: stock.ticker,
    date: row.date,
    open: sanitizeNumber(open, 4),
    high: sanitizeNumber(high, 4),
    low: sanitizeNumber(low, 4),
    close: sanitizeNumber(close, 4),
    volume,
    dollar_volume: sanitizeNumber(dollarVolume, 2),
    market_cap: marketCap,
    float_shares: floatShares,
    shares_outstanding: sharesOutstanding,
    avg_volume_30d: sanitizeNumber(avg30Volume, 2),
    avg_volume_90d: sanitizeNumber(avg90Volume, 2),
    avg_dollar_volume_30d: sanitizeNumber(avg30DollarVolume, 2),
    return_1d: index >= 1 ? percentChange(close, rows[index - 1].close) : null,
    return_2d: index >= 2 ? percentChange(close, rows[index - 2].close) : null,
    return_5d: stockReturn5d,
    return_10d: index >= 10 ? percentChange(close, rows[index - 10].close) : null,
    return_20d: stockReturn20d,
    return_60d: stockReturn60d,
    return_90d: index >= 90 ? percentChange(close, rows[index - 90].close) : null,
    gap_pct: previousRow && open !== null ? percentChange(open, previousRow.close) : null,
    intraday_range_pct: range !== null && close ? roundTo((range / close) * 100, 2) : null,
    close_location_value: range !== null && range > 0 && close !== null && low !== null ? roundTo((close - low) / range, 4) : null,
    fade_from_high_pct: close !== null && high ? roundTo(((close - high) / high) * 100, 2) : null,
    dist_20d_high: highDistance(close, high20),
    dist_50d_high: highDistance(close, high50),
    dist_52w_high: highDistance(close, fiftyTwoWeekHigh),
    breakout_20d_flag: breakoutFlag(rows, index, 20),
    breakout_50d_flag: breakoutFlag(rows, index, 50),
    breakout_52w_flag: high252 === null ? null : breakoutFlag(rows, index, 252),
    days_since_breakout: null,
    atr_14_pct: sanitizeNumber(currentAtrPct, 4),
    atr_percentile_90d: atrPercentile90d(rows, index),
    atr_percentile_252d: null,
    inside_day_flag: previousRow && high !== null && low !== null && previousRow.high !== null && previousRow.low !== null
      ? (high < previousRow.high && low > previousRow.low ? 1 : 0)
      : null,
    inside_day_count_10d: trailing10Rows.length >= 10
      ? trailing10Rows.reduce((count, item, offset) => {
        const absoluteIndex = index - trailing10Rows.length + 1 + offset;
        const previous = rows[absoluteIndex - 1];
        return previous && item.high !== null && item.low !== null && previous.high !== null && previous.low !== null && item.high < previous.high && item.low > previous.low
          ? count + 1
          : count;
      }, 0)
      : null,
    range_compression_ratio: rangeCompressionRatio(rows, index),
    bollinger_bandwidth: null,
    realized_vol_20d: realizedVolatility(rows, index, 20),
    realized_vol_60d: realizedVolatility(rows, index, 60),
    rel_strength_vs_spy_5d: calculateRelativeStrength(stockReturn5d, spyRows, row.date, 5),
    rel_strength_vs_spy_20d: calculateRelativeStrength(stockReturn20d, spyRows, row.date, 20),
    rel_strength_vs_spy_60d: calculateRelativeStrength(stockReturn60d, spyRows, row.date, 60),
    rel_strength_vs_qqq_5d: calculateRelativeStrength(stockReturn5d, qqqRows, row.date, 5),
    rel_strength_vs_qqq_20d: calculateRelativeStrength(stockReturn20d, qqqRows, row.date, 20),
    rel_strength_vs_qqq_60d: calculateRelativeStrength(stockReturn60d, qqqRows, row.date, 60),
    rel_strength_vs_sector_5d: null,
    rel_strength_vs_sector_20d: null,
    rel_strength_vs_sector_60d: null,
    relative_strength_percentile: null,
    outperform_days_20d: outperformDays20d(rows, index, preferredBenchmarkRows),
    volume_vs_30d: ratio(volume, avg30Volume, 4),
    volume_vs_90d: ratio(volume, avg90Volume, 4),
    volume_acceleration_5v20: ratio(avg5Volume, avg20Volume, 4),
    volume_acceleration_10v30: ratio(avg10Volume, prior30ForAcceleration.length >= 30 ? averageField(prior30ForAcceleration, "volume") : null, 4),
    up_volume_ratio_20d: upVolumeRatio(rows, index, 20),
    volume_float_ratio: ratio(volume, floatShares, 6),
    dollar_volume_marketcap: ratio(dollarVolume, marketCap, 6),
    high_volume_days_10d: highVolumeDays(rows, index, 10),
    high_volume_days_20d: highVolumeDays(rows, index, 20),
    accumulation_days_20d: accumulationDays(rows, index, 20),
    highest_volume_day_90d_flag: highestVolume90.length >= 90 && volume !== null
      ? (volume >= Math.max(...highestVolume90) ? 1 : 0)
      : null,
    stock_observation_id: stockObservationId
  })];
}

function averageDollarVolumeRatio(rows, endIndex, currentCount, priorCount) {
  const currentRows = trailingInclusiveRows(rows, endIndex, currentCount);
  const priorWindow = priorRows(rows, endIndex - currentCount + 1, priorCount);
  if (currentRows.length < currentCount || priorWindow.length < priorCount) {
    return null;
  }
  const currentAverage = average(currentRows.map((row) =>
    row.close === null || row.volume === null ? null : row.close * row.volume
  ));
  const priorAverage = average(priorWindow.map((row) =>
    row.close === null || row.volume === null ? null : row.close * row.volume
  ));
  return ratio(currentAverage, priorAverage, 4);
}

function highVolumeUpDays(rows, endIndex, count = 20) {
  const startIndex = endIndex - count + 1;
  if (startIndex < 0) {
    return null;
  }
  let total = 0;
  for (let index = startIndex; index <= endIndex; index += 1) {
    const avg30Volume = trailingAverageForDay(rows, index, "volume", 30);
    const volume = rows[index]?.volume;
    const close = rows[index]?.close;
    const priorClose = rows[index - 1]?.close;
    if (avg30Volume === null || volume === null || close === null || priorClose === null || priorClose === undefined) {
      return null;
    }
    if (close > priorClose && volume > avg30Volume) {
      total += 1;
    }
  }
  return total;
}

function buildExperimentalFeatureInput(stock, observation = {}, options = {}) {
  const rows = normalizeHistoryRows(stock?.history90d);
  const observationDate = observation.observation_date || stock?.observationDate || stock?.observation_date;
  const index = selectObservationIndex(rows, observationDate);
  const featureSources = flattenFeatureSources(
    stock,
    observation,
    stock?.shareStructureFeatures,
    stock?.share_structure_features,
    stock?.shareStructure,
    stock?.share_structure,
    stock?.filingFeatures,
    stock?.filing_features,
    stock?.latestFilingFeature,
    stock?.latest_filing_feature,
    stock?.fundamentalFeatures,
    stock?.fundamental_features,
    stock?.fundamentals,
    stock?.catalystEvents,
    stock?.catalyst_events,
    options.shareStructureFeatures,
    options.filingFeatures,
    options.fundamentalFeatures,
    options.catalystEvents
  );
  const marketRows = buildDailyMarketFeatureRows(stock, {
    scanId: observation.scan_id ?? null,
    stockObservationId: observation.id ?? null,
    observationDate,
    benchmarkHistories: options.benchmarkHistories || {}
  });
  const market = marketRows[0] || {};
  const row = index >= 0 ? rows[index] : null;
  const close = row?.close ?? null;
  const volume = row?.volume ?? null;
  const avg30DollarVolume = market.avg_dollar_volume_30d ?? stock?.researchAssessment?.avg30dDollarVolume ?? null;
  const floatShares = firstAvailableNumber(stock?.floatShares, stock?.float_shares, market.float_shares);
  const volumeFloatRatio = market.volume_float_ratio ?? ratio(volume, floatShares, 6);
  const floatTurnover20d = floatShares === null || index < 0
    ? null
    : ratio(sum(trailingInclusiveRows(rows, index, 20).map((item) => item.volume)), floatShares, 6);

  return sanitizeRow({
    return_20d_pct: market.return_20d,
    return_60d_pct: market.return_60d,
    dist_52w_high_pct: market.dist_52w_high,
    breakout_20d_flag: market.breakout_20d_flag,
    breakout_50d_flag: market.breakout_50d_flag,
    breakout_52w_flag: market.breakout_52w_flag,
    close_location_value: market.close_location_value,
    gap_pct: market.gap_pct,
    volume_vs_30d: market.volume_vs_30d,
    volume_vs_90d: market.volume_vs_90d,
    dollar_volume_acceleration_5v20: averageDollarVolumeRatio(rows, index, 5, 20),
    high_volume_up_days_20d: highVolumeUpDays(rows, index, 20),
    up_volume_ratio_20d: market.up_volume_ratio_20d,
    volume_float_ratio: volumeFloatRatio,
    atr_percentile_252d: market.atr_percentile_252d,
    bollinger_bandwidth_percentile: null,
    range_compression_ratio: market.range_compression_ratio,
    inside_day_count_10d: market.inside_day_count_10d,
    rel_strength_vs_qqq_20d_pct: market.rel_strength_vs_qqq_20d,
    rel_strength_vs_spy_20d_pct: market.rel_strength_vs_spy_20d,
    rel_strength_vs_sector_20d_pct: market.rel_strength_vs_sector_20d,
    outperform_days_20d: market.outperform_days_20d,
    float_shares: floatShares,
    avg_dollar_volume_30d: avg30DollarVolume,
    float_turnover_20d: floatTurnover20d,
    short_interest_pct_float: null,
    institutional_ownership_pct: null,
    insider_ownership_pct: null,
    revenue_acceleration_pct: null,
    backlog_growth_pct: null,
    bookings_growth_pct: null,
    guidance_raise_flag: null,
    gross_margin_change_pct: null,
    operating_margin_change_pct: null,
    analyst_revision_30d_pct: null,
    ai_segment_revenue_pct: null,
    data_center_revenue_pct: null,
    recent_offering_flag: firstAvailableFeatureNumber(featureSources, ["recent_offering_flag", "recentOfferingFlag"]),
    offering_last_90d_flag: firstAvailableFeatureNumber(featureSources, ["offering_last_90d_flag", "offeringLast90dFlag"]),
    offering_size: firstAvailableFeatureNumber(featureSources, ["offering_size", "offeringSize"]),
    atm_program_flag: firstAvailableFeatureNumber(featureSources, ["atm_program_flag", "atmProgramFlag", "atm_mentions", "atmMentions"]),
    shelf_registration_flag: firstAvailableFeatureNumber(featureSources, ["shelf_registration_flag", "shelfRegistrationFlag", "shelf_mentions", "shelfMentions"]),
    shelf_capacity_remaining: firstAvailableFeatureNumber(featureSources, ["shelf_capacity_remaining", "shelfCapacityRemaining"]),
    warrant_shares: firstAvailableFeatureNumber(featureSources, ["warrant_shares", "warrantShares"]),
    warrant_overhang_pct: firstAvailableFeatureNumber(featureSources, ["warrant_overhang_pct", "warrantOverhangPct", "warrant_mentions", "warrantMentions"]),
    convertible_debt_amt: firstAvailableFeatureNumber(featureSources, ["convertible_debt_amt", "convertibleDebtAmt", "convertible_mentions", "convertibleMentions"]),
    cash_runway_quarters: firstAvailableFeatureNumber(featureSources, ["cash_runway_quarters", "cashRunwayQuarters"]),
    going_concern_flag: firstAvailableFeatureNumber(featureSources, ["going_concern_flag", "goingConcernFlag", "financing_risk_flag", "financingRiskFlag"]),
    going_concern_mentions: firstAvailableFeatureNumber(featureSources, ["going_concern_mentions", "goingConcernMentions"]),
    financing_risk_score: firstAvailableFeatureNumber(featureSources, ["financing_risk_score", "financingRiskScore"]),
    dilution_mentions: firstAvailableFeatureNumber(featureSources, ["dilution_mentions", "dilutionMentions"]),
    share_count_growth_qoq_pct: firstAvailableFeatureNumber(featureSources, ["share_count_growth_qoq", "share_count_growth_qoq_pct", "shareCountGrowthQoq", "shareCountGrowthQoqPct"]),
    share_count_growth_yoy_pct: firstAvailableFeatureNumber(featureSources, ["share_count_growth_yoy", "share_count_growth_yoy_pct", "shareCountGrowthYoy", "shareCountGrowthYoyPct"]),
    latest_close: close,
    latest_volume: volume
  });
}

function buildExperimentalV1Scores(stock, observation = {}, options = {}) {
  const inputs = {};
  const missing = {};
  const components = {};
  const sourceInputs = buildExperimentalFeatureInput(stock, observation, options);

  const breakoutScoreInput = [
    sourceInputs.breakout_20d_flag,
    sourceInputs.breakout_50d_flag,
    sourceInputs.breakout_52w_flag
  ].every((value) => value === null || value === undefined)
    ? null
    : (sourceInputs.breakout_20d_flag ? 30 : 0) +
      (sourceInputs.breakout_50d_flag ? 40 : 0) +
      (sourceInputs.breakout_52w_flag ? 30 : 0);
  const gapFollowthroughInput = sourceInputs.gap_pct === null || sourceInputs.close_location_value === null
    ? null
    : sourceInputs.gap_pct < 3 ? 50 : sourceInputs.close_location_value * 100;

  components.price_strength_score = scoreWeightedSubscore({
    group: "price_strength_score",
    inputs,
    missing,
    parts: [
      {
        name: "return_20d_score",
        inputName: "return_20d_pct",
        inputValue: sourceInputs.return_20d_pct,
        score: scoreRange(sourceInputs.return_20d_pct, 0, 60),
        weight: 0.25
      },
      {
        name: "return_60d_score",
        inputName: "return_60d_pct",
        inputValue: sourceInputs.return_60d_pct,
        score: scoreRange(sourceInputs.return_60d_pct, 0, 100),
        weight: 0.20
      },
      {
        name: "near_52w_high_score",
        inputName: "dist_52w_high_pct",
        inputValue: sourceInputs.dist_52w_high_pct,
        score: scoreRange(sourceInputs.dist_52w_high_pct, -35, 0),
        weight: 0.15
      },
      {
        name: "breakout_score",
        inputName: "breakout_flags",
        inputValue: breakoutScoreInput,
        score: breakoutScoreInput,
        weight: 0.20
      },
      {
        name: "close_location_score",
        inputName: "close_location_value",
        inputValue: sourceInputs.close_location_value,
        score: sourceInputs.close_location_value === null ? null : sourceInputs.close_location_value * 100,
        weight: 0.10
      },
      {
        name: "gap_followthrough_score",
        inputName: "gap_followthrough",
        inputValue: gapFollowthroughInput,
        score: gapFollowthroughInput,
        weight: 0.10
      }
    ]
  });

  components.accumulation_score = scoreWeightedSubscore({
    group: "accumulation_score",
    inputs,
    missing,
    parts: [
      {
        name: "volume_vs_30d_score",
        inputName: "volume_vs_30d",
        inputValue: sourceInputs.volume_vs_30d,
        score: scoreRange(sourceInputs.volume_vs_30d, 1.0, 6.0),
        weight: 0.20
      },
      {
        name: "volume_vs_90d_score",
        inputName: "volume_vs_90d",
        inputValue: sourceInputs.volume_vs_90d,
        score: scoreRange(sourceInputs.volume_vs_90d, 1.0, 8.0),
        weight: 0.15
      },
      {
        name: "dollar_volume_acceleration_score",
        inputName: "dollar_volume_acceleration_5v20",
        inputValue: sourceInputs.dollar_volume_acceleration_5v20,
        score: scoreRange(sourceInputs.dollar_volume_acceleration_5v20, 1.0, 4.0),
        weight: 0.20
      },
      {
        name: "high_volume_up_days_score",
        inputName: "high_volume_up_days_20d",
        inputValue: sourceInputs.high_volume_up_days_20d,
        score: scoreRange(sourceInputs.high_volume_up_days_20d, 0, 5),
        weight: 0.20
      },
      {
        name: "up_volume_ratio_score",
        inputName: "up_volume_ratio_20d",
        inputValue: sourceInputs.up_volume_ratio_20d,
        score: scoreRange(sourceInputs.up_volume_ratio_20d, 0.8, 2.5),
        weight: 0.15
      },
      {
        name: "volume_float_ratio_score",
        inputName: "volume_float_ratio",
        inputValue: sourceInputs.volume_float_ratio,
        score: scoreRange(sourceInputs.volume_float_ratio, 0.02, 0.35),
        weight: 0.10
      }
    ]
  });

  components.volatility_structure_score = scoreWeightedSubscore({
    group: "volatility_structure_score",
    inputs,
    missing,
    parts: [
      {
        name: "atr_compression_score",
        inputName: "atr_percentile_252d",
        inputValue: sourceInputs.atr_percentile_252d,
        score: sourceInputs.atr_percentile_252d === null ? null : 100 - sourceInputs.atr_percentile_252d,
        weight: 0.35
      },
      {
        name: "bollinger_compression_score",
        inputName: "bollinger_bandwidth_percentile",
        inputValue: sourceInputs.bollinger_bandwidth_percentile,
        score: sourceInputs.bollinger_bandwidth_percentile === null ? null : 100 - sourceInputs.bollinger_bandwidth_percentile,
        weight: 0.25
      },
      {
        name: "range_compression_score",
        inputName: "range_compression_ratio",
        inputValue: sourceInputs.range_compression_ratio,
        score: scoreInverse(sourceInputs.range_compression_ratio, 0.55, 1.20),
        weight: 0.25
      },
      {
        name: "inside_day_score",
        inputName: "inside_day_count_10d",
        inputValue: sourceInputs.inside_day_count_10d,
        score: scoreRange(sourceInputs.inside_day_count_10d, 0, 4),
        weight: 0.15
      }
    ]
  });

  components.relative_strength_score = scoreWeightedSubscore({
    group: "relative_strength_score",
    inputs,
    missing,
    parts: [
      {
        name: "rs_vs_qqq_20d_score",
        inputName: "rel_strength_vs_qqq_20d_pct",
        inputValue: sourceInputs.rel_strength_vs_qqq_20d_pct,
        score: scoreRange(sourceInputs.rel_strength_vs_qqq_20d_pct, -10, 40),
        weight: 0.40
      },
      {
        name: "rs_vs_spy_20d_score",
        inputName: "rel_strength_vs_spy_20d_pct",
        inputValue: sourceInputs.rel_strength_vs_spy_20d_pct,
        score: scoreRange(sourceInputs.rel_strength_vs_spy_20d_pct, -10, 40),
        weight: 0.25
      },
      {
        name: "rs_vs_sector_20d_score",
        inputName: "rel_strength_vs_sector_20d_pct",
        inputValue: sourceInputs.rel_strength_vs_sector_20d_pct,
        score: scoreRange(sourceInputs.rel_strength_vs_sector_20d_pct, -10, 35),
        weight: 0.20
      },
      {
        name: "outperform_days_score",
        inputName: "outperform_days_20d",
        inputValue: sourceInputs.outperform_days_20d,
        score: scoreRange(sourceInputs.outperform_days_20d, 8, 16),
        weight: 0.15
      }
    ]
  });

  components.share_structure_score = scoreWeightedSubscore({
    group: "share_structure_score",
    inputs,
    missing,
    parts: [
      {
        name: "float_supply_score",
        inputName: "float_shares",
        inputValue: sourceInputs.float_shares,
        score: scoreInverse(sourceInputs.float_shares, 25_000_000, 200_000_000),
        weight: 0.20
      },
      {
        name: "dollar_volume_adequacy_score",
        inputName: "avg_dollar_volume_30d",
        inputValue: sourceInputs.avg_dollar_volume_30d,
        score: scoreRange(sourceInputs.avg_dollar_volume_30d, 1_000_000, 20_000_000),
        weight: 0.25
      },
      {
        name: "float_turnover_score",
        inputName: "float_turnover_20d",
        inputValue: sourceInputs.float_turnover_20d,
        score: scoreRange(sourceInputs.float_turnover_20d, 0.05, 0.75),
        weight: 0.20
      },
      {
        name: "short_interest_quality_score",
        inputName: "short_interest_pct_float",
        inputValue: sourceInputs.short_interest_pct_float,
        score: scoreRange(sourceInputs.short_interest_pct_float, 5, 25),
        weight: 0.15
      },
      {
        name: "institutional_ownership_score",
        inputName: "institutional_ownership_pct",
        inputValue: sourceInputs.institutional_ownership_pct,
        score: scoreRange(sourceInputs.institutional_ownership_pct, 5, 40),
        weight: 0.10
      },
      {
        name: "insider_ownership_score",
        inputName: "insider_ownership_pct",
        inputValue: sourceInputs.insider_ownership_pct,
        score: scoreRange(sourceInputs.insider_ownership_pct, 3, 30),
        weight: 0.10
      }
    ]
  });
  if (
    components.share_structure_score.score !== null &&
    sourceInputs.avg_dollar_volume_30d !== null &&
    sourceInputs.avg_dollar_volume_30d < 500_000
  ) {
    components.share_structure_score.score = Math.min(components.share_structure_score.score, 45);
    components.share_structure_score.safetyCap = "avg_dollar_volume_30d_below_500000";
  }

  [
    "revenue_acceleration_pct",
    "backlog_growth_pct",
    "bookings_growth_pct",
    "guidance_raise_flag",
    "gross_margin_change_pct",
    "operating_margin_change_pct",
    "analyst_revision_30d_pct",
    "ai_segment_revenue_pct",
    "data_center_revenue_pct"
  ].forEach((field) => recordInput(inputs, missing, "fundamental_acceleration_score", field, sourceInputs[field]));
  components.fundamental_acceleration_score = {
    score: 50,
    coveragePct: 0,
    fallback: "fundamentals_missing",
    parts: []
  };

  components.catalyst_quality_score = {
    score: 35,
    coveragePct: 0,
    fallback: "no_usable_catalyst_system_data",
    parts: []
  };
  [
    "source_quality_score",
    "specificity_score",
    "business_evidence_score",
    "theme_relevance_score",
    "market_validation_score"
  ].forEach((field) => addMissing(missing, "catalyst_quality_score", field));

  [
    "recent_offering_flag",
    "atm_program_flag",
    "shelf_registration_flag",
    "shelf_capacity_remaining",
    "offering_last_90d_flag",
    "offering_size",
    "warrant_shares",
    "warrant_overhang_pct",
    "convertible_debt_amt",
    "cash_runway_quarters",
    "going_concern_flag",
    "going_concern_mentions",
    "financing_risk_score",
    "dilution_mentions",
    "share_count_growth_qoq_pct",
    "share_count_growth_yoy_pct"
  ].forEach((field) => recordInput(inputs, missing, "dilution_risk_penalty", field, sourceInputs[field]));
  components.dilution_risk_penalty = scoreWeightedSubscore({
    group: "dilution_risk_penalty",
    inputs,
    missing,
    minimumCoveragePct: 0,
    parts: [
      {
        name: "recent_offering_score",
        inputName: "recent_offering_flag",
        inputValue: sourceInputs.recent_offering_flag,
        score: booleanScore(sourceInputs.recent_offering_flag),
        weight: 0.08
      },
      {
        name: "offering_last_90d_score",
        inputName: "offering_last_90d_flag",
        inputValue: sourceInputs.offering_last_90d_flag,
        score: booleanScore(sourceInputs.offering_last_90d_flag),
        weight: 0.10
      },
      {
        name: "offering_size_score",
        inputName: "offering_size",
        inputValue: sourceInputs.offering_size,
        score: scoreRange(sourceInputs.offering_size, 0, 50_000_000),
        weight: 0.06
      },
      {
        name: "atm_program_score",
        inputName: "atm_program_flag",
        inputValue: sourceInputs.atm_program_flag,
        score: booleanScore(sourceInputs.atm_program_flag),
        weight: 0.11
      },
      {
        name: "shelf_registration_score",
        inputName: "shelf_registration_flag",
        inputValue: sourceInputs.shelf_registration_flag,
        score: booleanScore(sourceInputs.shelf_registration_flag),
        weight: 0.08
      },
      {
        name: "shelf_capacity_score",
        inputName: "shelf_capacity_remaining",
        inputValue: sourceInputs.shelf_capacity_remaining,
        score: scoreRange(sourceInputs.shelf_capacity_remaining, 0, 75_000_000),
        weight: 0.05
      },
      {
        name: "warrant_shares_score",
        inputName: "warrant_shares",
        inputValue: sourceInputs.warrant_shares,
        score: scoreRange(sourceInputs.warrant_shares, 0, 20_000_000),
        weight: 0.04
      },
      {
        name: "warrant_overhang_score",
        inputName: "warrant_overhang_pct",
        inputValue: sourceInputs.warrant_overhang_pct,
        score: scoreRange(sourceInputs.warrant_overhang_pct, 0, 25),
        weight: 0.10
      },
      {
        name: "convertible_debt_score",
        inputName: "convertible_debt_amt",
        inputValue: sourceInputs.convertible_debt_amt,
        score: scoreRange(sourceInputs.convertible_debt_amt, 0, 50_000_000),
        weight: 0.09
      },
      {
        name: "cash_runway_score",
        inputName: "cash_runway_quarters",
        inputValue: sourceInputs.cash_runway_quarters,
        score: scoreInverse(sourceInputs.cash_runway_quarters, 1, 6),
        weight: 0.10
      },
      {
        name: "going_concern_flag_score",
        inputName: "going_concern_flag",
        inputValue: sourceInputs.going_concern_flag,
        score: booleanScore(sourceInputs.going_concern_flag),
        weight: 0.08
      },
      {
        name: "going_concern_mentions_score",
        inputName: "going_concern_mentions",
        inputValue: sourceInputs.going_concern_mentions,
        score: scoreRange(sourceInputs.going_concern_mentions, 0, 3),
        weight: 0.04
      },
      {
        name: "financing_risk_score",
        inputName: "financing_risk_score",
        inputValue: sourceInputs.financing_risk_score,
        score: scoreRange(sourceInputs.financing_risk_score, 0, 100),
        weight: 0.07
      },
      {
        name: "dilution_mentions_score",
        inputName: "dilution_mentions",
        inputValue: sourceInputs.dilution_mentions,
        score: scoreRange(sourceInputs.dilution_mentions, 0, 5),
        weight: 0.03
      },
      {
        name: "share_count_growth_qoq_score",
        inputName: "share_count_growth_qoq_pct",
        inputValue: sourceInputs.share_count_growth_qoq_pct,
        score: scoreRange(sourceInputs.share_count_growth_qoq_pct, 0, 20),
        weight: 0.05
      },
      {
        name: "share_count_growth_yoy_score",
        inputName: "share_count_growth_yoy_pct",
        inputValue: sourceInputs.share_count_growth_yoy_pct,
        score: scoreRange(sourceInputs.share_count_growth_yoy_pct, 0, 50),
        weight: 0.05
      }
    ]
  });

  const positiveComposite = weightedAverage([
    { name: "price_strength_score", value: components.price_strength_score.score, weight: 0.20 },
    { name: "accumulation_score", value: components.accumulation_score.score, weight: 0.20 },
    { name: "volatility_structure_score", value: components.volatility_structure_score.score, weight: 0.10 },
    { name: "relative_strength_score", value: components.relative_strength_score.score, weight: 0.15 },
    { name: "share_structure_score", value: components.share_structure_score.score, weight: 0.10 },
    { name: "fundamental_acceleration_score", value: components.fundamental_acceleration_score.score, weight: 0.15 },
    { name: "catalyst_quality_score", value: components.catalyst_quality_score.score, weight: 0.05 }
  ]);
  const dilutionPenalty = components.dilution_risk_penalty.score ?? 0;
  const compositeExperimentalScore = positiveComposite.score === null
    ? null
    : boundedScore(positiveComposite.score - 0.15 * dilutionPenalty);

  const coverageValues = [
    components.price_strength_score.coveragePct,
    components.accumulation_score.coveragePct,
    components.volatility_structure_score.coveragePct,
    components.relative_strength_score.coveragePct,
    components.share_structure_score.coveragePct,
    components.fundamental_acceleration_score.coveragePct,
    components.catalyst_quality_score.coveragePct,
    components.dilution_risk_penalty.coveragePct
  ];

  return {
    scores: {
      price_strength_score: components.price_strength_score.score,
      accumulation_score: components.accumulation_score.score,
      volatility_structure_score: components.volatility_structure_score.score,
      relative_strength_score: components.relative_strength_score.score,
      share_structure_score: components.share_structure_score.score,
      fundamental_acceleration_score: components.fundamental_acceleration_score.score,
      catalyst_quality_score: components.catalyst_quality_score.score,
      dilution_risk_penalty: dilutionPenalty,
      composite_experimental_score: compositeExperimentalScore
    },
    coverage: {
      price_strength_coverage_pct: components.price_strength_score.coveragePct,
      accumulation_coverage_pct: components.accumulation_score.coveragePct,
      volatility_structure_coverage_pct: components.volatility_structure_score.coveragePct,
      relative_strength_coverage_pct: components.relative_strength_score.coveragePct,
      share_structure_coverage_pct: components.share_structure_score.coveragePct,
      fundamental_acceleration_coverage_pct: components.fundamental_acceleration_score.coveragePct,
      catalyst_quality_coverage_pct: components.catalyst_quality_score.coveragePct,
      dilution_risk_coverage_pct: components.dilution_risk_penalty.coveragePct,
      composite_experimental_coverage_pct: sanitizeNumber(average(coverageValues), 2),
      overall_score_coverage_pct: sanitizeNumber(average(coverageValues), 2)
    },
    scoreInputsJson: JSON.stringify(inputs),
    scoreComponentsJson: JSON.stringify({
      scoringModelVersion: V1_EXPERIMENTAL_SCORING_VERSION,
      positiveScore: positiveComposite.score,
      positiveScoreCoveragePct: positiveComposite.coveragePct,
      dilutionPenalty,
      components
    }),
    missingInputsJson: JSON.stringify({ missing })
  };
}

function buildV1FailureFields(error) {
  return {
    price_strength_score: null,
    accumulation_score: null,
    volatility_structure_score: null,
    relative_strength_score: null,
    share_structure_score: null,
    fundamental_acceleration_score: 50,
    catalyst_quality_score: 35,
    dilution_risk_penalty: 0,
    composite_experimental_score: null,
    price_strength_coverage_pct: 0,
    accumulation_coverage_pct: 0,
    volatility_structure_coverage_pct: 0,
    relative_strength_coverage_pct: 0,
    share_structure_coverage_pct: 0,
    fundamental_acceleration_coverage_pct: 0,
    catalyst_quality_coverage_pct: 0,
    dilution_risk_coverage_pct: 0,
    composite_experimental_coverage_pct: 0,
    overall_score_coverage_pct: 0,
    score_inputs_json: JSON.stringify({}),
    score_components_json: JSON.stringify({
      scoringModelVersion: V1_EXPERIMENTAL_SCORING_VERSION,
      error: error?.message || String(error)
    }),
    missing_inputs_json: JSON.stringify({
      missing: {},
      error: "v1_experimental_scoring_failed",
      errorMessage: error?.message || String(error)
    })
  };
}

function buildScoringSnapshotRow(stock, observation, scanSettings = {}, options = {}) {
  const subScores = stock?.score?.subScores || {};
  let v1Fields;
  try {
    const experimental = buildExperimentalV1Scores(stock, observation, options);
    v1Fields = {
      ...experimental.scores,
      ...experimental.coverage,
      score_inputs_json: experimental.scoreInputsJson,
      score_components_json: experimental.scoreComponentsJson,
      missing_inputs_json: experimental.missingInputsJson
    };
  } catch (error) {
    v1Fields = buildV1FailureFields(error);
  }

  return {
    scan_id: observation.scan_id,
    stock_observation_id: observation.id,
    ticker: observation.ticker,
    date: observation.observation_date,
    total_score: stock?.score?.compositeScore ?? observation.total_score ?? null,
    volume_score: subScores.volumeScore ?? observation.volume_score ?? null,
    momentum_score: subScores.momentumScore ?? observation.momentum_score ?? null,
    freshness_score: subScores.freshnessScore ?? observation.freshness_score ?? null,
    sec_relevance_score: subScores.filingScore ?? observation.sec_relevance_score ?? null,
    confidence_score: subScores.dataConfidenceScore ?? observation.confidence_score ?? null,
    ...v1Fields,
    volatility_score: v1Fields.volatility_structure_score,
    fundamental_score: v1Fields.fundamental_acceleration_score,
    catalyst_score: v1Fields.catalyst_quality_score,
    dilution_penalty: v1Fields.dilution_risk_penalty,
    scoring_model_version: V1_EXPERIMENTAL_SCORING_VERSION,
    scoring_config_json: JSON.stringify(scanSettings || {})
  };
}

function buildForwardLabelPlaceholder(observation) {
  return {
    scan_id: observation.scan_id,
    stock_observation_id: observation.id,
    stock_id: null,
    ticker: observation.ticker,
    observation_date: observation.observation_date,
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
    outcome_status: null,
    updated_at: null
  };
}

function buildForwardLabelFromOutcome(outcome, observation = {}) {
  const fallbackObservationDate =
    observation.observation_date ||
    String(observation.observation_datetime || "").slice(0, 10) ||
    String(outcome.outcome_last_updated || new Date().toISOString()).slice(0, 10);
  return {
    scan_id: observation.scan_id ?? null,
    stock_observation_id: outcome.observation_id,
    stock_id: null,
    ticker: outcome.ticker,
    observation_date: fallbackObservationDate,
    forward_return_5d: outcome.return_1w ?? null,
    forward_return_10d: null,
    forward_return_21d: outcome.return_1m ?? null,
    forward_return_63d: outcome.return_3m ?? null,
    max_gain_5d: null,
    max_gain_10d: null,
    max_gain_21d: outcome.max_future_gain_pct ?? null,
    max_gain_63d: null,
    max_drawdown_5d: null,
    max_drawdown_10d: null,
    max_drawdown_21d: outcome.max_drawdown_pct ?? null,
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
    outcome_status: null,
    updated_at: outcome.outcome_last_updated ?? null
  };
}

const SEC_CATALYST_MATCHERS = [
  {
    eventType: "dilution_risk",
    terms: ["dilution", "atm", "at-the-market", "shelf", "warrant", "convertible", "offering", "going concern"],
    flags: {}
  },
  {
    eventType: "data_center_exposure",
    terms: ["data center", "datacenter"],
    flags: {
      data_center_flag: 1,
      ai_infrastructure_flag: 1
    }
  },
  {
    eventType: "capacity_expansion",
    terms: [
      "capacity expansion",
      "expanding capacity",
      "expanded capacity",
      "increase production capacity",
      "increasing production capacity",
      "new facility",
      "facility expansion",
      "manufacturing expansion",
      "production expansion",
      "expanding manufacturing",
      "adding manufacturing capacity",
      "new manufacturing facility",
      "new plant",
      "plant expansion",
      "facility buildout",
      "capacity buildout",
      "expanding operations",
      "adding production lines",
      "new production line"
    ],
    flags: {
      capacity_expansion_flag: 1
    }
  },
  {
    eventType: "ai_infrastructure_mention",
    terms: [
      "artificial intelligence",
      " ai ",
      "semiconductor",
      "supply chain",
      "cooling",
      "power management",
      "printed circuit",
      "substrate"
    ],
    flags: {
      ai_infrastructure_flag: 1
    }
  }
];

function normalizeMatchedTerm(term) {
  return String(term || "").replace(/"/g, "").trim().toLowerCase();
}

function hitText(hit) {
  if (!hit) {
    return "";
  }
  try {
    return JSON.stringify(hit).toLowerCase();
  } catch {
    return "";
  }
}

function eventDateFromSecHit(hit, fallbackDate) {
  const source = hit?._source || hit?.source || hit || {};
  return dateKey(
    source.file_date ||
    source.filing_date ||
    source.filedAt ||
    source.filed_at ||
    source.period_ending ||
    source.periodEnding ||
    fallbackDate
  );
}

function findSecMatch(stock, matcher) {
  const matchedTerms = Array.isArray(stock?.secMatchedTerms)
    ? stock.secMatchedTerms.map(normalizeMatchedTerm).filter(Boolean)
    : [];
  const hits = Array.isArray(stock?.secHits) ? stock.secHits : [];
  const exactTerm = matchedTerms.find((term) =>
    matcher.terms.some((candidate) => term.includes(candidate.trim()))
  );
  const hit = hits.find((item) =>
    matcher.terms.some((term) => hitText(item).includes(term.trim()))
  ) || hits[0] || null;

  if (!exactTerm && !hit) {
    return null;
  }

  const haystack = [exactTerm, hitText(hit)].join(" ");
  const matchedTerm = matcher.terms.find((term) => haystack.includes(term.trim())) || exactTerm;
  return matchedTerm ? { matchedTerm, hit } : null;
}

function buildSecDerivedCatalystEvents(stock, observation = {}) {
  if (!stock?.ticker || (!stock.secRelevantHitCount && !Array.isArray(stock.secHits))) {
    return [];
  }

  const fallbackDate = observation.observation_date || stock.observationDate || new Date().toISOString();
  return SEC_CATALYST_MATCHERS
    .map((matcher) => {
      const match = findSecMatch(stock, matcher);
      if (!match) {
        return null;
      }
      const matchedTerm = normalizeMatchedTerm(match.matchedTerm);
      return {
        scan_id: observation.scan_id ?? null,
        stock_observation_id: observation.id ?? null,
        ticker: stock.ticker,
        event_date: eventDateFromSecHit(match.hit, fallbackDate),
        event_type: matcher.eventType,
        source_type: "sec",
        source: "SEC EDGAR full-text search",
        source_url: stock.secFilingSearchUrl || null,
        title: `Inferred SEC catalyst evidence: ${matcher.eventType}`,
        summary: `SEC filing search matched "${matchedTerm}". Review the filing before treating this as a confirmed catalyst.`,
        ...matcher.flags,
        raw_json: {
          inferred: true,
          matchedTerm,
          matchedTerms: Array.isArray(stock.secMatchedTerms) ? stock.secMatchedTerms : [],
          hit: match.hit || null
        }
      };
    })
    .filter(Boolean);
}

module.exports = {
  buildDailyMarketFeatureRows,
  buildScoringSnapshotRow,
  buildForwardLabelPlaceholder,
  buildForwardLabelFromOutcome,
  buildSecDerivedCatalystEvents,
  percentChange
};
