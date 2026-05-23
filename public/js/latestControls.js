/**
 * This file keeps Latest dashboard sort/filter behavior pure and reusable so controls can reshape the loaded cache data without mutating it or asking the backend to rescan.
 */

(function attachLatestControls(root) {
  function firstPresent(values, fallback = "") {
    const found = values.find((value) => value !== null && value !== undefined && value !== "");
    return found === undefined ? fallback : found;
  }

  function getCategoryLabel(stock) {
    return firstPresent([
      stock?.matched_sector_category,
      stock?.matchedCategory,
      stock?.sector_category,
      stock?.sectorCategory,
      stock?.normalizedSector,
      stock?.sector,
      stock?.profileSector,
      stock?.sourceSector,
      stock?.industry,
      stock?.sourceIndustry
    ], "Uncategorized");
  }

  function toNumber(value) {
    if (value === null || value === undefined || value === "") {
      return null;
    }
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }

  function distanceTo52WeekHighPct(stock) {
    const direct = toNumber(stock?.distanceTo52WeekHighPct ?? stock?.distance_to_52w_high_pct);
    if (direct !== null) {
      return direct;
    }
    const high = toNumber(stock?.fiftyTwoWeekHigh);
    const close = toNumber(stock?.latestClose);
    if (!high || !close) {
      return null;
    }
    return ((high - close) / high) * 100;
  }

  const LATEST_FIELDS = [
    {
      key: "ticker",
      label: "Ticker",
      type: "text",
      getValue: (stock) => stock?.ticker || ""
    },
    {
      key: "company",
      label: "Company",
      type: "text",
      getValue: (stock) => stock?.companyName || ""
    },
    {
      key: "category",
      label: "Category",
      type: "text",
      getValue: getCategoryLabel
    },
    {
      key: "sector",
      label: "Sector",
      type: "text",
      getValue: (stock) => firstPresent([stock?.sourceSector, stock?.profileSector, stock?.sector])
    },
    {
      key: "totalScore",
      label: "Total score",
      type: "number",
      getValue: (stock) => stock?.score?.compositeScore
    },
    {
      key: "volumeSpike",
      label: "Volume spike",
      type: "number",
      getValue: (stock) => stock?.volumeSpike
    },
    {
      key: "fiveDayGain",
      label: "5-day gain",
      type: "number",
      getValue: (stock) => stock?.fiveDayReturnPct
    },
    {
      key: "marketCap",
      label: "Market cap",
      type: "number",
      getValue: (stock) => stock?.marketCap
    },
    {
      key: "price",
      label: "Price",
      type: "number",
      getValue: (stock) => stock?.latestClose
    },
    {
      key: "moveAge",
      label: "Move age / freshness",
      type: "number",
      getValue: (stock) => stock?.moveAgeCalendarDays ?? stock?.rawDataPoints?.moveAgeCalendarDays
    },
    {
      key: "distance52w",
      label: "Distance to 52W high",
      type: "number",
      getValue: distanceTo52WeekHighPct
    },
    {
      key: "volumeScore",
      label: "Volume score",
      type: "number",
      getValue: (stock) => stock?.score?.subScores?.volumeScore
    },
    {
      key: "sectorRelevanceScore",
      label: "Sector/category score",
      type: "number",
      getValue: (stock) => stock?.score?.subScores?.sectorRelevanceScore
    },
    {
      key: "momentumScore",
      label: "Momentum score",
      type: "number",
      getValue: (stock) => stock?.score?.subScores?.momentumScore
    },
    {
      key: "freshnessScore",
      label: "Freshness score",
      type: "number",
      getValue: (stock) => stock?.score?.subScores?.freshnessScore
    },
    {
      key: "filingScore",
      label: "SEC relevance score",
      type: "number",
      getValue: (stock) => stock?.score?.subScores?.filingScore
    },
    {
      key: "dataConfidenceScore",
      label: "Confidence score",
      type: "number",
      getValue: (stock) => stock?.score?.subScores?.dataConfidenceScore
    }
  ];

  const FIELD_BY_KEY = Object.fromEntries(LATEST_FIELDS.map((field) => [field.key, field]));

  const TEXT_OPERATORS = [
    { key: "contains", label: "contains" },
    { key: "not_contains", label: "does not contain" },
    { key: "equals", label: "equals" },
    { key: "not_equals", label: "does not equal" }
  ];

  const NUMBER_OPERATORS = [
    { key: "gt", label: "greater than" },
    { key: "lt", label: "less than" },
    { key: "eq", label: "equal to" },
    { key: "between", label: "between" }
  ];

  function getField(key) {
    return FIELD_BY_KEY[key] || LATEST_FIELDS[0];
  }

  function getOperatorsForField(fieldKey) {
    return getField(fieldKey).type === "number" ? NUMBER_OPERATORS : TEXT_OPERATORS;
  }

  function normalizeText(value) {
    return String(value ?? "").trim().toLowerCase();
  }

  function compareStocks(leftStock, rightStock, sort) {
    const field = getField(sort?.field);
    const direction = sort?.direction === "asc" ? "asc" : "desc";
    const leftValue = field.getValue(leftStock.stock);
    const rightValue = field.getValue(rightStock.stock);
    const leftMissing = field.type === "number" ? toNumber(leftValue) === null : normalizeText(leftValue) === "";
    const rightMissing = field.type === "number" ? toNumber(rightValue) === null : normalizeText(rightValue) === "";

    if (leftMissing && rightMissing) {
      return leftStock.index - rightStock.index;
    }
    if (leftMissing) {
      return 1;
    }
    if (rightMissing) {
      return -1;
    }

    const comparison =
      field.type === "number"
        ? toNumber(leftValue) - toNumber(rightValue)
        : normalizeText(leftValue).localeCompare(normalizeText(rightValue));

    if (comparison === 0) {
      return leftStock.index - rightStock.index;
    }
    return direction === "asc" ? comparison : -comparison;
  }

  function matchesFilter(stock, filter) {
    const field = getField(filter?.field);
    const operator = filter?.operator || getOperatorsForField(field.key)[0].key;

    if (field.type === "number") {
      const value = toNumber(field.getValue(stock));
      const target = toNumber(filter?.value);
      const target2 = toNumber(filter?.value2);
      if (value === null || target === null || (operator === "between" && target2 === null)) {
        return false;
      }
      if (operator === "gt") {
        return value > target;
      }
      if (operator === "lt") {
        return value < target;
      }
      if (operator === "between") {
        const min = Math.min(target, target2);
        const max = Math.max(target, target2);
        return value >= min && value <= max;
      }
      return value === target;
    }

    const value = normalizeText(field.getValue(stock));
    const target = normalizeText(filter?.value);
    if (!target) {
      return false;
    }
    if (operator === "equals") {
      return value === target;
    }
    if (operator === "not_equals") {
      return value !== target;
    }
    if (operator === "not_contains") {
      return !value.includes(target);
    }
    return value.includes(target);
  }

  function passesFilters(stock, filters = []) {
    return filters.every((filter) => {
      const matched = matchesFilter(stock, filter);
      return filter?.mode === "exclude" ? !matched : matched;
    });
  }

  function applyLatestControls(stocks, controls = {}) {
    const filters = Array.isArray(controls.filters) ? controls.filters : [];
    const decorated = (Array.isArray(stocks) ? stocks : [])
      .map((stock, index) => ({ stock, index }))
      .filter(({ stock }) => passesFilters(stock, filters));

    if (controls.sort?.field) {
      decorated.sort((left, right) => compareStocks(left, right, controls.sort));
    }

    return decorated.map(({ stock }) => stock);
  }

  function describeFilter(filter) {
    const field = getField(filter?.field);
    const operator = getOperatorsForField(field.key).find((item) => item.key === filter?.operator);
    const mode = filter?.mode === "exclude" ? "Hide" : "Show";
    const valueText = filter?.operator === "between" ? `${filter.value} and ${filter.value2}` : filter?.value;
    return `${mode} ${field.label} ${operator?.label || ""} ${valueText}`.trim();
  }

  const api = {
    LATEST_FIELDS,
    TEXT_OPERATORS,
    NUMBER_OPERATORS,
    applyLatestControls,
    describeFilter,
    getField,
    getOperatorsForField,
    matchesFilter,
    passesFilters
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.latestControls = api;
})(typeof window !== "undefined" ? window : globalThis);
