/**
 * This file renders the dashboard DOM for cards, notices, source badges, and drawer detail panes so the page structure remains declarative and easy to update when new cached results arrive.
 */

function createElement(tagName, className, textContent) {
  const element = document.createElement(tagName);
  if (className) {
    element.className = className;
  }
  if (textContent !== undefined) {
    element.textContent = textContent;
  }
  return element;
}

function renderSourceHealth(sourceHealth) {
  const container = document.getElementById("source-health");
  container.innerHTML = "";

  Object.entries(sourceHealth).forEach(([source, state]) => {
    const badge = createElement("span", "health-badge", `${source}: ${state}`);
    badge.dataset.state = state === "stale-cache" ? "stale" : state;
    container.appendChild(badge);
  });
}

function renderNotice(notice) {
  const banner = document.getElementById("notice-banner");
  banner.textContent = notice || "";
  banner.classList.toggle("hidden", !notice);
}

function renderScanControls(scanState) {
  const button = document.getElementById("run-scan-button");
  const status = document.getElementById("scan-status");

  button.disabled = Boolean(scanState.inProgress);
  button.textContent = scanState.inProgress ? "Scanning..." : "Run Scan";
  status.textContent = scanState.message || "";
  status.dataset.state = scanState.state || "idle";
}

function buildLink(label, href) {
  const link = createElement("a", "", label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function buildGoogleStockSearchLink(stock) {
  const query = [stock?.ticker, stock?.companyName, "stock"].filter(Boolean).join(" ");
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

function getCategoryLabel(stock) {
  return (
    stock?.matched_sector_category ||
    stock?.matchedCategory ||
    stock?.sector_category ||
    stock?.sectorCategory ||
    stock?.normalizedSector ||
    stock?.sector ||
    stock?.profileSector ||
    stock?.sourceSector ||
    stock?.industry ||
    stock?.sourceIndustry ||
    "Uncategorized"
  );
}

function renderStockGrid(stocks, onSelect, selectedTicker) {
  const grid = document.getElementById("stock-grid");
  grid.innerHTML = "";

  if (!stocks.length) {
    const emptyState = createElement(
      "div",
      "empty-state",
      "No stocks met the current thresholds yet. Cached results will appear here after a successful scan."
    );
    grid.appendChild(emptyState);
    return;
  }

  stocks.forEach((stock) => {
    const card = createElement("article", "stock-card");
    if (stock.ticker === selectedTicker) {
      card.classList.add("active");
    }

    const cardTopline = createElement("div", "card-topline");
    const titleBlock = createElement("div", "card-title");
    const tickerLine = createElement("div", "ticker-line");
    tickerLine.appendChild(createElement("span", "ticker", stock.ticker));
    tickerLine.appendChild(createElement("span", "sector-tag", getCategoryLabel(stock)));
    if (stock.score.near52WeekHigh) {
      tickerLine.appendChild(createElement("span", "warning-badge", "Near 52W High"));
    }

    titleBlock.appendChild(tickerLine);
    titleBlock.appendChild(createElement("p", "company-name", stock.companyName));
    cardTopline.appendChild(titleBlock);
    cardTopline.appendChild(
      createElement("span", "score-badge", `Score ${window.formatters.score(stock.score.compositeScore)}`)
    );

    const pricing = createElement("div", "card-pricing");
    const priceStack = createElement("div", "price-stack");
    priceStack.appendChild(createElement("span", "metric-label", "Latest Price"));
    priceStack.appendChild(createElement("span", "metric-value", window.formatters.currency(stock.latestClose)));
    pricing.appendChild(priceStack);

    const chip = createElement(
      "span",
      `price-chip ${stock.fiveDayReturnPct < 0 ? "negative" : ""}`,
      window.formatters.percent(stock.fiveDayReturnPct)
    );
    pricing.appendChild(chip);

    const volumeBlock = createElement("div", "price-stack");
    volumeBlock.appendChild(createElement("span", "metric-label", "Volume Spike"));
    volumeBlock.appendChild(createElement("span", "metric-value", window.formatters.multiplier(stock.volumeSpike)));

    const sparklineWrap = createElement("div", "sparkline-wrap");
    const sparklineCanvas = document.createElement("canvas");
    sparklineWrap.appendChild(sparklineCanvas);

    const linksRow = createElement("div", "card-links");
    linksRow.appendChild(buildLink("Yahoo", stock.links.yahoo));
    linksRow.appendChild(buildLink("Finviz", stock.links.finviz));
    linksRow.appendChild(buildLink("SEC", stock.links.sec));
    linksRow.appendChild(buildLink("News", stock.links.news));
    linksRow.appendChild(buildLink("Google", buildGoogleStockSearchLink(stock)));

    card.appendChild(cardTopline);
    card.appendChild(pricing);
    card.appendChild(volumeBlock);
    card.appendChild(sparklineWrap);
    card.appendChild(linksRow);
    card.addEventListener("click", () => onSelect(stock.ticker));
    grid.appendChild(card);

    window.dashboardCharts.renderSparkline(sparklineCanvas, stock);
  });
}

function buildSelect(options, value, className = "") {
  const select = document.createElement("select");
  select.className = className;
  options.forEach((option) => {
    const optionElement = document.createElement("option");
    optionElement.value = option.value;
    optionElement.textContent = option.label;
    optionElement.selected = option.value === value;
    select.appendChild(optionElement);
  });
  return select;
}

function renderLatestControls(state, handlers) {
  const container = document.getElementById("latest-controls");
  if (!container || !window.latestControls) {
    return;
  }

  const controls = state.latestControls;
  const fields = window.latestControls.LATEST_FIELDS;
  const filterDraft = controls.filterDraft;
  const filterField = window.latestControls.getField(filterDraft.field);
  const operatorOptions = window.latestControls.getOperatorsForField(filterField.key);
  const totalCount = state.results?.stocks?.length || 0;
  const visibleCount = state.visibleLatestStocks?.length || 0;

  container.innerHTML = "";

  const topRow = createElement("div", "latest-controls-row");
  const count = createElement("span", "latest-count", `Showing ${visibleCount} of ${totalCount} stocks.`);

  const sortGroup = createElement("div", "latest-control-group");
  sortGroup.appendChild(createElement("label", "", "Sort"));
  const sortFieldSelect = buildSelect(
    [{ value: "", label: "Source order" }].concat(fields.map((field) => ({ value: field.key, label: field.label }))),
    controls.sort.field,
    "latest-select"
  );
  sortFieldSelect.addEventListener("change", (event) => handlers.onSortChange({ field: event.target.value }));
  sortGroup.appendChild(sortFieldSelect);

  const directionSelect = buildSelect(
    [
      { value: "desc", label: "Desc" },
      { value: "asc", label: "Asc" }
    ],
    controls.sort.direction,
    "latest-select compact"
  );
  directionSelect.disabled = !controls.sort.field;
  directionSelect.addEventListener("change", (event) => handlers.onSortChange({ direction: event.target.value }));
  sortGroup.appendChild(directionSelect);

  topRow.appendChild(count);
  topRow.appendChild(sortGroup);
  container.appendChild(topRow);

  const filterRow = createElement("div", "latest-filter-row");
  const modeSelect = buildSelect(
    [
      { value: "include", label: "Show only" },
      { value: "exclude", label: "Hide" }
    ],
    filterDraft.mode,
    "latest-select compact"
  );
  modeSelect.addEventListener("change", (event) => handlers.onFilterDraftChange({ mode: event.target.value }));
  filterRow.appendChild(modeSelect);

  const fieldSelect = buildSelect(
    fields.map((field) => ({ value: field.key, label: field.label })),
    filterDraft.field,
    "latest-select"
  );
  fieldSelect.addEventListener("change", (event) => handlers.onFilterFieldChange(event.target.value));
  filterRow.appendChild(fieldSelect);

  const operatorSelect = buildSelect(
    operatorOptions.map((operator) => ({ value: operator.key, label: operator.label })),
    filterDraft.operator,
    "latest-select"
  );
  operatorSelect.addEventListener("change", (event) => handlers.onFilterDraftChange({ operator: event.target.value }));
  filterRow.appendChild(operatorSelect);

  const valueInput = document.createElement("input");
  valueInput.className = "latest-input";
  valueInput.type = filterField.type === "number" ? "number" : "text";
  if (filterField.type === "number") {
    valueInput.step = "any";
  }
  valueInput.placeholder = filterField.type === "number" ? "Value" : "Text";
  valueInput.value = filterDraft.value || "";
  filterRow.appendChild(valueInput);

  let value2Input = null;
  if (filterDraft.operator === "between") {
    value2Input = document.createElement("input");
    value2Input.className = "latest-input";
    value2Input.type = "number";
    value2Input.step = "any";
    value2Input.placeholder = "And";
    value2Input.value = filterDraft.value2 || "";
    filterRow.appendChild(value2Input);
  }

  const submitLatestFilter = () => {
    handlers.onAddFilter?.({
      ...filterDraft,
      value: valueInput.value,
      value2: value2Input?.value || ""
    });
  };
  [valueInput, value2Input].filter(Boolean).forEach((input) => {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submitLatestFilter();
      }
    });
  });

  const addButton = createElement("button", "latest-action-button", "Add Filter");
  addButton.type = "button";
  addButton.addEventListener("click", submitLatestFilter);
  filterRow.appendChild(addButton);

  const resetButton = createElement("button", "latest-action-button secondary", "Reset");
  resetButton.type = "button";
  resetButton.disabled = !controls.filters.length && !controls.sort.field;
  resetButton.addEventListener("click", handlers.onReset);
  filterRow.appendChild(resetButton);
  container.appendChild(filterRow);

  const chips = createElement("div", "latest-filter-chips");
  if (!controls.filters.length) {
    chips.appendChild(createElement("span", "section-meta", "No active filters"));
  }
  controls.filters.forEach((filter) => {
    const chip = createElement("button", "latest-filter-chip", `${window.latestControls.describeFilter(filter)} x`);
    chip.type = "button";
    chip.addEventListener("click", () => handlers.onRemoveFilter(filter.id));
    chips.appendChild(chip);
  });
  container.appendChild(chips);
}

function renderDetail(stock) {
  const detailSection = document.getElementById("detail-section");
  if (!stock) {
    detailSection.classList.add("hidden");
    return;
  }

  detailSection.classList.remove("hidden");
  document.getElementById("detail-title").textContent = `${stock.ticker} ${stock.companyName}`;
  document.getElementById("detail-subtitle").textContent = `${getCategoryLabel(stock)} | Market Cap ${window.formatters.compactNumber(stock.marketCap)}`;

  const badgeRow = document.getElementById("detail-badges");
  badgeRow.innerHTML = "";
  [
    `Score ${window.formatters.score(stock.score.compositeScore)}`,
    `${window.formatters.percent(stock.fiveDayReturnPct)} over 5d`,
    `${window.formatters.multiplier(stock.volumeSpike)} volume spike`
  ].forEach((text) => {
    badgeRow.appendChild(createElement("span", "detail-badge score-badge", text));
  });

  const scoreBreakdown = document.getElementById("score-breakdown");
  scoreBreakdown.innerHTML = "";
  Object.entries(stock.score.subScores).forEach(([label, value]) => {
    const item = createElement("div", "kv-item");
    item.appendChild(createElement("span", "", label));
    item.appendChild(createElement("span", "", window.formatters.score(value)));
    scoreBreakdown.appendChild(item);
  });

  const rawInputs = document.getElementById("raw-inputs");
  rawInputs.innerHTML = "";
  const rawItems = [
    ["Market Cap", window.formatters.compactNumber(stock.rawDataPoints.marketCap)],
    ["Latest Close", window.formatters.currency(stock.rawDataPoints.latestClose)],
    ["Latest Volume", window.formatters.compactNumber(stock.rawDataPoints.latestVolume)],
    ["30d Avg Volume", window.formatters.compactNumber(stock.rawDataPoints.avg30dVolume)],
    ["Move Start", window.formatters.date(stock.rawDataPoints.moveStartDate)],
    ["Move Age", `${stock.rawDataPoints.moveAgeCalendarDays} days`]
  ];
  rawItems.forEach(([label, value]) => {
    const item = createElement("div", "kv-item");
    item.appendChild(createElement("span", "", label));
    item.appendChild(createElement("span", "", value));
    rawInputs.appendChild(item);
  });

  const filingSignals = document.getElementById("filing-signals");
  filingSignals.innerHTML = "";
  const matchedTermsText = stock.secMatchedTerms.length ? `Matched: ${stock.secMatchedTerms.join(", ")}` : "No text hits returned.";
  filingSignals.appendChild(createElement("p", "", matchedTermsText));
  filingSignals.appendChild(buildLink("Open SEC search", stock.secFilingSearchUrl));
  stock.secHits.forEach((hit, index) => {
    const sourceLink = hit?._source?.file_link || hit?._source?.adsh || stock.secFilingSearchUrl;
    filingSignals.appendChild(buildLink(`Relevant filing ${index + 1}`, sourceLink));
  });

  const tableBody = document.getElementById("price-table-body");
  tableBody.innerHTML = "";
  stock.recentFiveDayTable.forEach((row) => {
    const tableRow = document.createElement("tr");
    [window.formatters.date(row.date), window.formatters.currency(row.close), window.formatters.compactNumber(row.volume), window.formatters.percent(row.dayChangePct)].forEach((value) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      tableRow.appendChild(cell);
    });
    tableBody.appendChild(tableRow);
  });

  const detailCanvas = document.getElementById("detail-chart");
  window.dashboardCharts.renderDetailChart(detailCanvas, stock);
}

function renderResearchShell(state, handlers) {
  const summary = document.getElementById("research-summary");
  const error = document.getElementById("research-error");
  const viewSwitcher = document.getElementById("research-view-switcher");
  const scanList = document.getElementById("scan-history-list");
  const dbStatusPanel = document.getElementById("db-status-panel");
  const observationTablePanel = document.getElementById("observation-table-panel");
  const scanPanel = document.getElementById("scan-detail-panel");
  const tickerPanel = document.getElementById("ticker-history-panel");
  const activeView = state.activeView || "history";

  const totals = state.summary?.totals || {};
  summary.textContent = state.loading
    ? "Loading..."
    : `${totals.scans || 0} scans | ${totals.observations || 0} observations | ${totals.completedOutcomes || 0} outcomes`;

  error.textContent = state.error || "";
  error.classList.toggle("hidden", !state.error);

  renderResearchViewSwitcher(viewSwitcher, activeView, state, handlers);
  scanList.innerHTML = "";

  if (!state.scans.length) {
    const message = state.dbStats?.database_path
      ? `No scan rows exist in ${state.dbStats.database_path}.`
      : "No scan rows are available. The database may be missing, empty, or unavailable.";
    scanList.appendChild(createElement("div", "empty-state compact", message));
  }

  state.scans.forEach((scan) => {
    const button = createElement("div", "scan-history-item", "");
    if (scan.id === state.selectedScanId) {
      button.classList.add("active");
    }
    button.role = "button";
    button.tabIndex = 0;
    const scanText = createElement("span", "scan-history-copy", "");
    scanText.innerHTML = `
      <strong>${window.formatters.timestamp(scan.timestamp)}</strong>
      <span>${scan.trigger_source || "unknown"} | ${scan.qualified_survivor_count || 0} survivors | ${scan.dashboard_shown_count || 0} shown</span>
    `;
    button.appendChild(scanText);
    const deleteButton = createElement("button", "delete-scan-button", "x");
    deleteButton.type = "button";
    deleteButton.setAttribute("aria-label", `Delete scan ${scan.id}`);
    deleteButton.title = "Delete";
    deleteButton.addEventListener("click", (event) => {
      event.stopPropagation();
      handlers.onDeleteScan(scan.id);
    });
    button.appendChild(deleteButton);
    button.addEventListener("click", () => handlers.onSelectScan(scan.id));
    button.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handlers.onSelectScan(scan.id);
      }
    });
    scanList.appendChild(button);
  });

  renderDbStatus(dbStatusPanel, state);
  dbStatusPanel.classList.toggle("hidden", activeView !== "history");
  observationTablePanel.classList.toggle("hidden", activeView === "detail" || activeView === "ticker");
  scanPanel.classList.toggle("hidden", activeView !== "detail");
  tickerPanel.classList.toggle("hidden", activeView !== "detail" && activeView !== "ticker");

  if (activeView === "history") {
    renderResearchScanHistory(observationTablePanel, state, handlers);
    scanPanel.innerHTML = "";
    tickerPanel.innerHTML = "";
    return;
  }

  if (activeView === "cohorts") {
    renderCohortComparison(observationTablePanel, state, handlers);
    scanPanel.innerHTML = "";
    tickerPanel.innerHTML = "";
    return;
  }

  if (activeView === "observations") {
    renderAllResearchObservations(observationTablePanel, state, handlers);
    scanPanel.innerHTML = "";
    tickerPanel.innerHTML = "";
    return;
  }

  if (activeView === "ticker") {
    observationTablePanel.innerHTML = "";
    scanPanel.innerHTML = "";
    renderTickerHistory(tickerPanel, state, handlers);
    return;
  }

  observationTablePanel.innerHTML = "";
  renderResearchScanDetail(scanPanel, state, handlers);
  renderTickerHistory(tickerPanel, state, handlers);
}

function renderResearchViewSwitcher(container, activeView, state, handlers) {
  if (!container) {
    return;
  }
  container.innerHTML = "";
  [
    ["history", "Scan History"],
    ["detail", "Scan Detail"],
    ["observations", "All Observations"],
    ["ticker", "Ticker Timeline"],
    ["cohorts", "Cohorts"]
  ].forEach(([view, label]) => {
    const button = createElement("button", "research-view-tab", label);
    button.type = "button";
    button.classList.toggle("active", activeView === view);
    button.disabled = view === "detail" && !state.selectedScan;
    button.addEventListener("click", () => handlers.onResearchViewChange(view));
    container.appendChild(button);
  });
}

function getCohortFilterOptions(data, key, fallbackOptions) {
  const values = data?.availableFilters?.[key] || fallbackOptions;
  return values.map((value) => ({ value: String(value), label: formatCohortFilterLabel(key, value) }));
}

function formatCohortFilterLabel(key, value) {
  const text = String(value);
  const labels = {
    "21d": "21d",
    "63d": "63d",
    25: "+25%",
    50: "+50%",
    100: "+100%",
    below_winner_threshold: "Below winner threshold",
    failed_minus25pct: "Failed -25%",
    all: "All",
    micro: "Micro",
    small: "Small",
    mid: "Mid",
    under_300m: "Under $300M",
    "300m_1b": "$300M-$1B",
    "1b_3b": "$1B-$3B",
    over_3b: "Over $3B",
    under_20m: "Under 20M",
    "20m_50m": "20M-50M",
    "50m_100m": "50M-100M",
    over_100m: "Over 100M",
    unknown: "Unknown"
  };
  if (labels[text]) {
    return labels[text];
  }
  return text.replaceAll("_", " ");
}

function renderCohortControls(container, cohortState, handlers) {
  const data = cohortState.data;
  const filters = cohortState.filters || {};
  const toolbar = createElement("div", "cohort-filter-toolbar");
  [
    ["horizon", "Horizon", getCohortFilterOptions(data, "horizons", ["21d", "63d"])],
    ["winnerThresholdPct", "Winner", getCohortFilterOptions(data, "winnerThresholds", [25, 50, 100])],
    ["loserMode", "Failure", getCohortFilterOptions(data, "loserModes", ["below_winner_threshold", "failed_minus25pct"])],
    ["marketCapBucket", "Market Cap", getCohortFilterOptions(data, "marketCapBuckets", ["all", "micro", "small", "mid"])],
    ["floatBucket", "Float", getCohortFilterOptions(data, "floatBuckets", ["all", "under_20m", "20m_50m", "50m_100m", "over_100m", "unknown"])],
    ["catalystType", "Catalyst", getCohortFilterOptions(data, "catalystTypes", ["all"])]
  ].forEach(([field, label, options]) => {
    const group = createElement("label", "cohort-filter-group", "");
    group.appendChild(createElement("span", "", label));
    const select = buildSelect(options, String(filters[field] || options[0]?.value || "all"), "latest-select");
    select.addEventListener("change", (event) => handlers.onCohortFilterChange?.(field, event.target.value));
    group.appendChild(select);
    toolbar.appendChild(group);
  });

  const minGroup = createElement("label", "cohort-filter-group compact", "");
  minGroup.appendChild(createElement("span", "", "Min size"));
  const minInput = document.createElement("input");
  minInput.className = "latest-input compact-number";
  minInput.type = "number";
  minInput.min = "1";
  minInput.max = "100";
  minInput.value = filters.minCohortSize || "3";
  minInput.addEventListener("change", (event) => handlers.onCohortFilterChange?.("minCohortSize", event.target.value));
  minGroup.appendChild(minInput);
  toolbar.appendChild(minGroup);

  const applyButton = createElement("button", "latest-action-button", cohortState.loading ? "Loading..." : "Apply");
  applyButton.type = "button";
  applyButton.disabled = Boolean(cohortState.loading);
  applyButton.addEventListener("click", () => handlers.onCohortApply?.());
  toolbar.appendChild(applyButton);

  const resetButton = createElement("button", "latest-action-button secondary", "Reset");
  resetButton.type = "button";
  resetButton.disabled = Boolean(cohortState.loading);
  resetButton.addEventListener("click", () => handlers.onCohortReset?.());
  toolbar.appendChild(resetButton);
  container.appendChild(toolbar);
}

function renderCohortSummary(container, data) {
  const summary = data?.summary || {};
  const params = data?.params || {};
  const summaryGrid = createElement("div", "cohort-summary-grid");
  [
    ["Eligible", formatNullableInteger(summary.eligibleObservations)],
    ["Winners", formatNullableInteger(summary.winnerCount)],
    ["Losers", formatNullableInteger(summary.loserCount)],
    ["Incomplete", formatNullableInteger(summary.excludedIncompleteLabels)],
    ["Filtered Out", formatNullableInteger(summary.excludedByFilters)],
    ["Setup", `${params.horizon || "63d"} / +${params.winnerThresholdPct || 50}%`]
  ].forEach(([label, value]) => {
    const card = createElement("div", "cohort-summary-card", "");
    card.appendChild(createElement("span", "timestamp-label", label));
    card.appendChild(createElement("strong", "", value));
    summaryGrid.appendChild(card);
  });
  container.appendChild(summaryGrid);
  if (summary.thresholdConventionNote) {
    container.appendChild(createElement("p", "section-meta", summary.thresholdConventionNote));
  }
}

function renderCohortWarnings(container, warnings = []) {
  if (!warnings.length) {
    return;
  }
  const warningBox = createElement("div", "cohort-warning-list", "");
  warnings.slice(0, 5).forEach((warning) => {
    warningBox.appendChild(createElement("p", "", warning.message || String(warning)));
  });
  container.appendChild(warningBox);
}

function getCohortCategories(metrics = []) {
  return ["Overview"].concat([...new Set(metrics.map((metric) => metric.category).filter(Boolean))]);
}

function renderCohortCategoryTabs(container, data, activeCategory, handlers) {
  const tabs = createElement("div", "cohort-category-tabs", "");
  getCohortCategories(data?.metrics || []).forEach((category) => {
    const button = createElement("button", "research-view-tab", category);
    button.type = "button";
    button.classList.toggle("active", (activeCategory || "Overview") === category);
    button.addEventListener("click", () => handlers.onCohortCategoryChange?.(category));
    tabs.appendChild(button);
  });
  container.appendChild(tabs);
}

function getVisibleCohortMetrics(data, activeCategory) {
  const metrics = data?.metrics || [];
  if (!metrics.length) {
    return [];
  }
  if (!activeCategory || activeCategory === "Overview") {
    return metrics.filter((metric) => metric.available).slice(0, 16);
  }
  return metrics.filter((metric) => metric.category === activeCategory);
}

function renderCohortChart(container, data) {
  const chartData = data?.charts?.topMedianDifferences || [];
  const chartPanel = createElement("div", "cohort-chart-panel", "");
  chartPanel.appendChild(createElement("h3", "", "Top Median Differences"));
  if (data?.summary?.isInsufficient || !chartData.length) {
    window.dashboardCharts?.clearCohortComparisonChart?.();
    chartPanel.appendChild(createElement("p", "section-meta", "Not enough reliable winner and loser samples to draw the comparison chart yet."));
    container.appendChild(chartPanel);
    return;
  }
  const frame = createElement("div", "cohort-chart-frame", "");
  const canvas = document.createElement("canvas");
  frame.appendChild(canvas);
  chartPanel.appendChild(frame);
  container.appendChild(chartPanel);
  window.dashboardCharts?.renderCohortComparisonChart?.(canvas, chartData);
}

function renderCohortMetricTable(container, data, activeCategory) {
  const metrics = getVisibleCohortMetrics(data, activeCategory);
  const minCohortSize = Number(data?.summary?.minCohortSize || 3);
  const heading = activeCategory && activeCategory !== "Overview" ? activeCategory : "Overview Metrics";
  container.appendChild(createElement("h3", "", heading));
  if (!metrics.length) {
    container.appendChild(createElement("div", "empty-state compact", "No available data for this category yet."));
    return;
  }

  const wrap = createElement("div", "research-table-wrap cohort-table-wrap", "");
  const table = document.createElement("table");
  table.className = "detail-table research-table cohort-table";
  table.innerHTML = `
    <thead>
      <tr>
        <th>Metric</th>
        <th>Winner Median</th>
        <th>Loser Median</th>
        <th>Winner Avg</th>
        <th>Loser Avg</th>
        <th>Difference</th>
        <th>Winner N</th>
        <th>Loser N</th>
        <th>Notes</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  const tbody = table.querySelector("tbody");
  metrics.forEach((metric) => {
    const row = document.createElement("tr");
    const lowSample = metric.hasLowSample || metric.winner?.count < minCohortSize || metric.loser?.count < minCohortSize;
    row.classList.toggle("cohort-low-sample-row", Boolean(lowSample));
    const labelCell = document.createElement("td");
    labelCell.appendChild(createElement("strong", "", metric.label || metric.key));
    labelCell.appendChild(createElement("span", "cohort-metric-category", metric.category || ""));
    labelCell.title = metric.description || metric.key;
    row.appendChild(labelCell);
    appendCell(row, formatCohortValue(metric.winner?.median, metric), "research-cell-number");
    appendCell(row, formatCohortValue(metric.loser?.median, metric), "research-cell-number");
    appendCell(row, formatCohortValue(metric.winner?.average, metric), "research-cell-number");
    appendCell(row, formatCohortValue(metric.loser?.average, metric), "research-cell-number");
    appendCell(row, formatCohortValue(metric.difference, metric, true), "research-cell-number");
    appendCell(row, formatNullableInteger(metric.winner?.count), "research-cell-number");
    appendCell(row, formatNullableInteger(metric.loser?.count), "research-cell-number");
    const noteParts = [];
    if (lowSample) noteParts.push("Low sample");
    if (!metric.available) noteParts.push("Unavailable");
    if (metric.note) noteParts.push(metric.note);
    appendCell(row, noteParts.join(" | ") || "-", "cohort-note-cell");
    tbody.appendChild(row);
  });
  wrap.appendChild(table);
  container.appendChild(wrap);
}

function renderCohortComparison(container, state, handlers) {
  if (!container) {
    return;
  }
  container.innerHTML = "";
  const cohortState = state.cohorts || {};
  const data = cohortState.data;
  const header = createElement("div", "cohort-header", "");
  header.appendChild(createElement("h3", "", "Winner vs Loser Cohort Comparison"));
  header.appendChild(createElement(
    "p",
    "section-meta",
    "Historical research only - compares completed forward-label outcomes. Not a prediction or recommendation."
  ));
  container.appendChild(header);
  renderCohortControls(container, cohortState, handlers);

  if (cohortState.error) {
    container.appendChild(createElement("div", "empty-state compact", cohortState.error));
  }
  if (cohortState.loading && !data) {
    container.appendChild(createElement("p", "section-meta", "Loading cohort comparison..."));
    return;
  }
  if (!data) {
    container.appendChild(createElement("div", "empty-state compact", "Apply filters to load the historical cohort comparison."));
    return;
  }

  renderCohortSummary(container, data);
  renderCohortWarnings(container, data.warnings || []);
  if (data.summary?.isInsufficient) {
    container.appendChild(createElement(
      "div",
      "empty-state compact",
      "Not enough completed forward labels yet. Run outcome updates after more time has passed, then revisit this view."
    ));
  }
  renderCohortChart(container, data);
  renderCohortCategoryTabs(container, data, cohortState.activeCategory || "Overview", handlers);
  renderCohortMetricTable(container, data, cohortState.activeCategory || "Overview");
}

function getScanStatusLabel(scan, fallbackObservationCount = 0) {
  const shown = Number(scan.dashboard_shown_count || 0);
  const observations = Number(scan.observations_count ?? fallbackObservationCount ?? 0);
  if (observations > 0 || shown > 0) {
    return "complete";
  }
  return scan.result_hash ? "complete" : "empty";
}

function getScanDegradedLabel(scan) {
  if (Array.isArray(scan.degraded_sources) && scan.degraded_sources.length) {
    return scan.degraded_sources.join(", ");
  }
  const status = scan.source_status || {};
  const degraded = Object.entries(status)
    .filter(([, value]) => value === "degraded" || value === "stale-cache" || value === "down")
    .map(([source]) => source);
  return degraded.length ? degraded.join(", ") : "no";
}

function getTopTickersForScan(scan, observations) {
  return (observations || [])
    .filter((row) => row.scan_id === scan.id)
    .sort((left, right) => Number(right.total_score || 0) - Number(left.total_score || 0))
    .slice(0, 4)
    .map((row) => row.ticker)
    .filter(Boolean)
    .join(", ");
}

function renderResearchScanHistory(container, state, handlers) {
  if (!container) {
    return;
  }
  container.innerHTML = "";
  container.appendChild(createElement("h3", "", "Scan History"));
  container.appendChild(createElement(
    "p",
    "section-meta",
    "Full scan index. Select a row to open the individual scan detail. Use All Observations for the complete filterable research table."
  ));

  if (!state.scans.length) {
    const message = state.dbStats?.database_path
      ? `No scan rows exist in ${state.dbStats.database_path}.`
      : "No scan rows are available. The database may be missing, empty, or unavailable.";
    container.appendChild(createElement("div", "empty-state compact", message));
    return;
  }

  const tableWrap = createElement("div", "research-table-wrap");
  const table = document.createElement("table");
  table.className = "detail-table research-table research-history-table";
  table.innerHTML = `
    <thead>
      <tr>
        <th>Date</th>
        <th>Status</th>
        <th>Observations</th>
        <th>Top Tickers</th>
        <th>Degraded</th>
        <th>Actions</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  const tbody = table.querySelector("tbody");
  state.scans.forEach((scan) => {
    const tr = document.createElement("tr");
    tr.className = "research-history-row";
    tr.tabIndex = 0;
    tr.addEventListener("click", () => handlers.onSelectScan(scan.id));
    tr.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handlers.onSelectScan(scan.id);
      }
    });

    appendCell(tr, window.formatters.timestamp(scan.timestamp));
    appendCell(tr, getScanStatusLabel(scan));
    appendCell(tr, String(scan.observations_count ?? scan.qualified_survivor_count ?? 0));
    appendCell(tr, getTopTickersForScan(scan, state.allObservations) || "Open detail");
    appendCell(tr, getScanDegradedLabel(scan));
    const actionsCell = document.createElement("td");
    const openButton = createElement("button", "link-button", "Open");
    openButton.type = "button";
    openButton.addEventListener("click", (event) => {
      event.stopPropagation();
      handlers.onSelectScan(scan.id);
    });
    actionsCell.appendChild(openButton);
    const deleteButton = createElement("button", "delete-scan-button icon-only", "x");
    deleteButton.type = "button";
    deleteButton.setAttribute("aria-label", `Delete scan ${scan.id}`);
    deleteButton.title = "Delete";
    deleteButton.addEventListener("click", (event) => {
      event.stopPropagation();
      handlers.onDeleteScan(scan.id);
    });
    actionsCell.appendChild(deleteButton);
    tr.appendChild(actionsCell);
    tbody.appendChild(tr);
  });
  tableWrap.appendChild(table);
  container.appendChild(tableWrap);
}

function renderDbStatus(container, state) {
  if (!container) {
    return;
  }
  container.innerHTML = "";
  container.appendChild(createElement("h3", "", "Database Status"));

  const stats = state.dbStats || {};
  const items = [
    ["SQLite", state.dbStats ? "connected" : "unavailable"],
    ["Scans", stats.scans_count],
    ["Observations", stats.stock_observations_count],
    ["Outcomes", stats.future_outcomes_count],
    ["Daily features", stats.daily_market_features_count],
    ["Forward labels", stats.forward_labels_count],
    ["Score snapshots", stats.scoring_snapshots_count],
    ["Latest scan", stats.latest_scan_timestamp ? window.formatters.timestamp(stats.latest_scan_timestamp) : "none"]
  ];

  const grid = createElement("div", "db-status-grid");
  items.forEach(([label, value]) => {
    const item = createElement("div", "kv-item");
    item.appendChild(createElement("span", "", label));
    item.appendChild(createElement("span", "", value === null || value === undefined ? "0" : String(value)));
    grid.appendChild(item);
  });
  container.appendChild(grid);

  if (stats.database_path) {
    container.appendChild(createElement("p", "section-meta", stats.database_path));
  }
}

function renderAllResearchObservations(container, state, handlers) {
  if (!container) {
    return;
  }
  container.innerHTML = "";
  container.appendChild(createElement("h3", "", "Historical Observations"));
  container.appendChild(createElement(
    "p",
    "section-meta",
    `${state.observationTotal || state.allObservations?.length || 0} matching observations`
  ));

  const filters = state.observationFilters || {};
  const filterRow = createElement("div", "research-filter-row");
  [
    ["ticker", "Ticker", "text"],
    ["date_from", "Start date", "date"],
    ["date_to", "End date", "date"],
    ["min_score", "Min scanner score", "number"],
    ["min_v1_composite_score", "Min v1 score", "number"],
    ["min_volume_vs_30d", "Min vol/30d", "number"]
  ].forEach(([field, placeholder, type]) => {
    const input = document.createElement("input");
    input.className = "latest-input";
    input.type = type;
    input.step = type === "number" ? "any" : "";
    input.placeholder = placeholder;
    input.value = filters[field] || "";
    input.addEventListener("change", (event) => handlers.onObservationFilterChange(field, event.target.value));
    filterRow.appendChild(input);
  });
  const resetButton = createElement("button", "latest-action-button secondary", "Reset");
  resetButton.type = "button";
  resetButton.addEventListener("click", handlers.onObservationFilterReset);
  filterRow.appendChild(resetButton);
  container.appendChild(filterRow);

  const rows = state.allObservations || [];
  if (!rows.length) {
    const totalRows = Number(state.summary?.totals?.observations || state.dbStats?.stock_observations_count || 0);
    const hasActiveFilters = Object.values(state.observationFilters || {}).some((value) => String(value || "").trim());
    let message = "No historical observations are stored yet.";
    if (!state.dbStats?.database_path) {
      message = "Research database status is unavailable. Check /api/debug/db-stats.";
    } else if (totalRows > 0 && hasActiveFilters) {
      message = "Historical observations exist, but the active filters hide all rows.";
    } else if (totalRows > 0) {
      message = "Historical observations exist, but none were returned by the current API query.";
    }
    container.appendChild(createElement("div", "empty-state compact", message));
    return;
  }

  const table = buildSortableResearchTable([
    ["ticker", "Ticker"],
    ["company", "Company"],
    ["observation_datetime", "Date"],
    ["price", "Price"],
    ["market_cap", "Market Cap"],
    ["total_score", "Scanner"],
    ["v1_composite_score", "V1 Score"],
    ["volume_vs_30d", "Vol/30d"],
    ["return_5d", "5d"],
    ["return_20d", "20d"],
    ["rel_strength_vs_qqq_20d", "RS QQQ 20d"],
    ["close_location_value", "CLV"],
    ["atr_14_pct", "ATR"],
    ["float_shares", "Float"],
    ["short_interest_pct_float", "Short %"],
    ["recent_offering_flag", "Offering"],
    ["atm_program_flag", "ATM"],
    ["shelf_registration_flag", "Shelf"],
    ["catalyst_count", "Catalysts"],
    ["filing_feature_count", "Filings"],
    ["forward_return_21d", "Fwd 21d"],
    ["max_gain_63d", "Max 63d"]
  ], state.researchSort, handlers.onSort);

  const tbody = table.querySelector("tbody");
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    const tickerButton = createElement("button", "link-button", row.ticker);
    tickerButton.type = "button";
    tickerButton.addEventListener("click", () => handlers.onSelectTicker(row.ticker));
    const tickerCell = document.createElement("td");
    tickerCell.className = "research-cell-ticker";
    tickerCell.appendChild(tickerButton);
    tr.appendChild(tickerCell);
    appendCell(tr, safeText(row.company_name || row.companyName), "research-cell-company");
    appendScanDateCell(tr, row.feature_date || row.observation_datetime || row.observation_date, row.scan_id, handlers);
    appendCell(tr, formatNullableCurrency(row.price), "research-cell-number");
    appendCell(tr, formatNullableCompactNumber(row.market_cap), "research-cell-number");
    appendCell(tr, formatNullableScore(row.total_score), "research-cell-number");
    appendCell(tr, formatNullableScore(row.v1_composite_score), "research-cell-number");
    appendCell(tr, formatNullableMultiplier(row.volume_vs_30d), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.return_5d), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.return_20d), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.rel_strength_vs_qqq_20d), "research-cell-number");
    appendCell(tr, formatNullableNumber(row.close_location_value, 2), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.atr_14_pct, false), "research-cell-number");
    appendCell(tr, formatNullableCompactNumber(row.float_shares), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.short_interest_pct_float, false), "research-cell-number");
    appendCell(tr, formatNullableBoolean(row.recent_offering_flag), "research-cell-number");
    appendCell(tr, formatNullableBoolean(row.atm_program_flag), "research-cell-number");
    appendCell(tr, formatNullableBoolean(row.shelf_registration_flag), "research-cell-number");
    appendCell(tr, formatNullableInteger(row.catalyst_count), "research-cell-number");
    appendCell(tr, formatNullableInteger(row.filing_feature_count), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.forward_return_21d), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.max_gain_63d), "research-cell-number");
    tbody.appendChild(tr);
  });
  const tableWrap = createElement("div", "research-table-wrap observations-table-wrap");
  tableWrap.appendChild(table);
  container.appendChild(tableWrap);

  const detail = state.selectedTickerHistory || {};
  const relatedCounts = [
    ["Daily feature rows", detail.dailyMarketFeatures?.length || 0],
    ["Score snapshots", detail.scoreEvolution?.length || 0],
    ["Forward labels", detail.forwardLabels?.length || 0],
    ["Catalysts", detail.catalystEvents?.length || 0],
    ["Evidence", detail.evidenceItems?.length || 0]
  ];
  const meta = createElement("div", "research-meta");
  relatedCounts.forEach(([label, count]) => {
    meta.appendChild(createElement("span", "health-badge", `${label}: ${count}`));
  });
  container.appendChild(meta);
}

function renderResearchScanDetail(container, state, handlers) {
  container.innerHTML = "";

  if (!state.selectedScan) {
    container.appendChild(createElement("h3", "", "Scan Detail"));
    container.appendChild(createElement("p", "section-meta", "Select a scan to inspect stored observations."));
    return;
  }

  const heading = createElement("div", "research-detail-heading");
  const titleBlock = createElement("div", "", "");
  titleBlock.appendChild(createElement("h3", "", `Scan ${state.selectedScan.id}`));
  const backButton = createElement("button", "latest-action-button secondary", "Back to Scan History");
  backButton.type = "button";
  backButton.addEventListener("click", handlers.onBackToScanHistory);
  const previewButton = createElement("button", "latest-action-button", "View Scan as Dashboard");
  previewButton.type = "button";
  previewButton.disabled = !state.observations.length;
  previewButton.addEventListener("click", handlers.onPreviewScan);
  const actionGroup = createElement("div", "research-detail-actions");
  actionGroup.appendChild(previewButton);
  actionGroup.appendChild(backButton);
  heading.appendChild(titleBlock);
  heading.appendChild(actionGroup);
  container.appendChild(heading);
  container.appendChild(createElement(
    "p",
    "section-meta",
    `${window.formatters.timestamp(state.selectedScan.timestamp)} | ${state.observations.length} stored observations`
  ));

  const scanSummary = createElement("div", "research-meta");
  [
    ["Status", getScanStatusLabel(state.selectedScan, state.observations.length)],
    ["Trigger", state.selectedScan.trigger_source || "unknown"],
    ["Survivors", state.selectedScan.qualified_survivor_count || 0],
    ["Shown", state.selectedScan.dashboard_shown_count || 0],
    ["Degraded", getScanDegradedLabel(state.selectedScan)]
  ].forEach(([label, value]) => {
    scanSummary.appendChild(createElement("span", "health-badge", `${label}: ${value}`));
  });
  container.appendChild(scanSummary);

  const meta = createElement("div", "research-meta");
  const sourceStatus = state.selectedScan.source_status || {};
  Object.entries(sourceStatus).forEach(([source, status]) => {
    meta.appendChild(createElement("span", "health-badge", `${source}: ${status}`));
  });
  container.appendChild(meta);

  const table = buildSortableResearchTable([
    ["observation_datetime", "Scan Date"],
    ["ticker", "Ticker"],
    ["company_name", "Company"],
    ["category", "Category"],
    ["total_score", "Score"],
    ["v1_composite_score", "V1 Score"],
    ["volume_spike", "Volume"],
    ["volume_vs_30d", "Vol/30d"],
    ["five_day_gain_pct", "5d Gain"],
    ["return_20d", "20d"],
    ["rel_strength_vs_qqq_20d", "RS QQQ 20d"],
    ["close_location_value", "CLV"],
    ["atr_14_pct", "ATR"],
    ["market_cap", "Market Cap"],
    ["float_shares", "Float"],
    ["catalyst_count", "Catalysts"],
    ["filing_feature_count", "Filings"],
    ["move_age_calendar_days", "Move Age"],
    ["distance_to_52w_high_pct", "52W Dist."],
    ["displayed_on_dashboard", "Shown"],
    ["max_future_gain_pct", "Max Gain"],
    ["max_drawdown_pct", "Drawdown"]
  ], state.researchSort, handlers.onSort);
  const tbody = table.querySelector("tbody");
  state.observations.forEach((row) => {
    const tr = document.createElement("tr");
    const tickerButton = createElement("button", "link-button", row.ticker);
    tickerButton.type = "button";
    tickerButton.addEventListener("click", () => handlers.onSelectTicker(row.ticker));
    const tickerCell = document.createElement("td");
    tickerCell.className = "research-cell-ticker";
    tickerCell.appendChild(tickerButton);
    appendScanDateCell(tr, row.observation_datetime, row.scan_id, handlers);
    tr.appendChild(tickerCell);
    appendCell(tr, safeText(row.company_name), "research-cell-company");
    appendCell(tr, getCategoryLabel(row));
    appendCell(tr, formatNullableScore(row.total_score), "research-cell-number");
    appendCell(tr, formatNullableScore(row.v1_composite_score), "research-cell-number");
    appendCell(tr, formatNullableMultiplier(row.volume_spike), "research-cell-number");
    appendCell(tr, formatNullableMultiplier(row.volume_vs_30d), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.five_day_gain_pct), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.return_20d), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.rel_strength_vs_qqq_20d), "research-cell-number");
    appendCell(tr, formatNullableNumber(row.close_location_value, 2), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.atr_14_pct, false), "research-cell-number");
    appendCell(tr, formatNullableCompactNumber(row.market_cap), "research-cell-number");
    appendCell(tr, formatNullableCompactNumber(row.float_shares), "research-cell-number");
    appendCell(tr, formatNullableInteger(row.catalyst_count), "research-cell-number");
    appendCell(tr, formatNullableInteger(row.filing_feature_count), "research-cell-number");
    appendCell(tr, formatNullableInteger(row.move_age_calendar_days ?? row.recency_days), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.distance_to_52w_high_pct, false), "research-cell-number");
    appendCell(tr, formatNullableBoolean(row.displayed_on_dashboard), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.max_future_gain_pct), "research-cell-number");
    appendCell(tr, formatNullablePercent(row.max_drawdown_pct), "research-cell-number");
    tbody.appendChild(tr);
  });
  const tableWrap = createElement("div", "research-table-wrap scan-detail-table-wrap");
  tableWrap.appendChild(table);
  container.appendChild(tableWrap);

}

function renderTickerDetailTable(container, title, columns, rows, formatter) {
  if (!rows.length) {
    return;
  }

  container.appendChild(createElement("h3", "ticker-detail-heading", title));
  const table = document.createElement("table");
  table.className = "detail-table research-table";
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  columns.forEach(([label]) => {
    const th = document.createElement("th");
    th.textContent = label;
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    columns.forEach(([, key]) => {
      appendCell(tr, formatter(row, key));
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  const tableWrap = createElement("div", "research-table-wrap compact-table-wrap");
  tableWrap.appendChild(table);
  container.appendChild(tableWrap);
}

function renderEvidencePreview(container, title, rows, dateKey) {
  if (!rows.length) {
    return;
  }

  container.appendChild(createElement("h3", "ticker-detail-heading", title));
  const list = createElement("div", "filing-list");
  rows.slice(0, 5).forEach((row) => {
    const item = createElement("p", "section-meta", [
      window.formatters.date(row[dateKey]),
      row.filing_type || row.event_type || row.source_type || row.source_name || "row",
      row.title || row.matched_keywords || row.url || ""
    ].filter(Boolean).join(" | "));
    list.appendChild(item);
  });
  container.appendChild(list);
}

function renderTickerChartPanel(container, detail, state, handlers) {
  const priceRows = detail.price_history_snapshots || detail.priceHistorySnapshots || [];
  const fallbackRows = detail.daily_market_features || detail.dailyMarketFeatures || [];
  const rows = priceRows.length ? priceRows : fallbackRows;
  const usingFallback = !priceRows.length && fallbackRows.length;
  const chartPanel = createElement("div", "ticker-chart-panel");
  const chartHeader = createElement("div", "ticker-chart-header");
  const titleBlock = createElement("div", "", "");
  titleBlock.appendChild(createElement("h3", "", "Price History"));
  titleBlock.appendChild(createElement(
    "span",
    "section-meta",
    `${rows.length} ${usingFallback ? "daily market feature" : "price history"} rows`
  ));
  chartHeader.appendChild(titleBlock);

  const rangeControls = createElement("div", "ticker-chart-ranges");
  [
    ["1m", "1M"],
    ["3m", "3M"],
    ["6m", "6M"],
    ["1y", "1Y"],
    ["all", "All"]
  ].forEach(([range, label]) => {
    const button = createElement("button", "ticker-chart-range", label);
    button.type = "button";
    button.classList.toggle("active", (state.tickerChartRange || "3m") === range);
    button.addEventListener("click", () => handlers.onTickerChartRangeChange(range));
    rangeControls.appendChild(button);
  });
  chartHeader.appendChild(rangeControls);

  const volumeToggle = createElement("label", "ticker-chart-toggle", "");
  const volumeCheckbox = document.createElement("input");
  volumeCheckbox.type = "checkbox";
  volumeCheckbox.checked = Boolean(state.tickerChartShowVolume);
  volumeCheckbox.addEventListener("change", (event) => handlers.onTickerChartVolumeToggle(event.target.checked));
  volumeToggle.appendChild(volumeCheckbox);
  volumeToggle.appendChild(createElement("span", "", "Volume overlay"));
  chartHeader.appendChild(volumeToggle);
  chartPanel.appendChild(chartHeader);

  if (!rows.length) {
    window.dashboardCharts?.clearTickerTimelineChart?.();
    chartPanel.appendChild(createElement("p", "section-meta", "No stored price history is available yet."));
    container.appendChild(chartPanel);
    return;
  }

  const chartFrame = createElement("div", "ticker-chart-frame");
  const canvas = document.createElement("canvas");
  chartFrame.appendChild(canvas);
  chartPanel.appendChild(chartFrame);
  container.appendChild(chartPanel);
  const chart = window.dashboardCharts?.renderTickerTimelineChart?.(canvas, rows, {
    ticker: detail.ticker,
    range: state.tickerChartRange || "3m",
    showVolume: Boolean(state.tickerChartShowVolume)
  });
  if (!chart) {
    chartPanel.appendChild(createElement("p", "section-meta", "Not enough usable price history to draw a trend."));
  }
  if (rows.length === 1) {
    chartPanel.appendChild(createElement("p", "section-meta", "Only one usable price point is available; trend context is limited."));
  }
}

function appendCell(row, value, className = "") {
  const cell = document.createElement("td");
  cell.textContent = value;
  if (className) {
    cell.className = className;
  }
  if (className.includes("research-cell-company")) {
    cell.title = value;
  }
  row.appendChild(cell);
}

function appendScanDateCell(row, value, scanId, handlers) {
  const cell = document.createElement("td");
  cell.className = "research-cell-date";
  if (scanId && handlers?.onSelectScan) {
    const button = createElement("button", "link-button date-link", window.formatters.timestamp(value));
    button.type = "button";
    button.title = "Open scan detail";
    button.addEventListener("click", () => handlers.onSelectScan(scanId));
    cell.appendChild(button);
  } else {
    cell.textContent = window.formatters.timestamp(value);
  }
  row.appendChild(cell);
}

function formatNullablePercent(value, signed = true) {
  if (!isFiniteDisplayNumber(value)) {
    return "pending";
  }
  if (signed) {
    return window.formatters.percent(value);
  }
  return `${Number(value || 0).toFixed(2)}%`;
}

function isFiniteDisplayNumber(value) {
  if (value === null || value === undefined || value === "") {
    return false;
  }
  return Number.isFinite(Number(value));
}

function safeText(value, fallback = "-") {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  if (typeof value === "object") {
    return fallback;
  }
  return String(value);
}

function formatNullableCurrency(value) {
  return isFiniteDisplayNumber(value) ? window.formatters.currency(value) : "-";
}

function formatNullableCompactNumber(value) {
  return isFiniteDisplayNumber(value) ? window.formatters.compactNumber(value) : "-";
}

function formatNullableMultiplier(value) {
  return isFiniteDisplayNumber(value) ? window.formatters.multiplier(value) : "-";
}

function formatNullableScore(value) {
  return isFiniteDisplayNumber(value) ? window.formatters.score(value) : "-";
}

function formatNullableNumber(value, digits = 2) {
  return isFiniteDisplayNumber(value) ? Number(value).toFixed(digits) : "-";
}

function formatNullableInteger(value) {
  return isFiniteDisplayNumber(value) ? String(Math.trunc(Number(value))) : "0";
}

function formatNullableBoolean(value) {
  if (value === null || value === undefined || value === "") {
    return "-";
  }
  if (value === true || value === 1 || value === "1") {
    return "yes";
  }
  if (value === false || value === 0 || value === "0") {
    return "no";
  }
  return "-";
}

function formatCohortValue(value, metric = {}, signedDifference = false) {
  if (!isFiniteDisplayNumber(value)) {
    return "-";
  }
  const numeric = Number(value);
  const prefix = signedDifference && numeric > 0 ? "+" : "";
  const type = metric.formatHint || metric.type;
  if (type === "percent") {
    return signedDifference
      ? `${prefix}${numeric.toFixed(2)}%`
      : formatNullablePercent(numeric, true);
  }
  if (type === "rate" || metric.type === "boolean_rate") {
    return `${prefix}${(numeric * 100).toFixed(1)}%`;
  }
  if (type === "currency_compact") {
    return window.formatters.compactNumber(numeric);
  }
  if (type === "compact") {
    return `${prefix}${window.formatters.compactNumber(numeric)}`;
  }
  if (type === "multiplier") {
    return `${prefix}${numeric.toFixed(2)}x`;
  }
  if (metric.type === "count") {
    return `${prefix}${numeric.toFixed(numeric % 1 === 0 ? 0 : 1)}`;
  }
  if (metric.type === "score") {
    return `${prefix}${window.formatters.score(numeric)}`;
  }
  return `${prefix}${numeric.toFixed(Math.abs(numeric) >= 100 ? 1 : 2)}`;
}

function buildSortableResearchTable(columns, sortState, onSort) {
  const table = document.createElement("table");
  table.className = "detail-table research-table sortable-table";
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  columns.forEach(([key, label]) => {
    const th = document.createElement("th");
    const button = createElement("button", "sort-button", `${label}${sortState?.key === key ? (sortState.direction === "asc" ? " ↑" : " ↓") : ""}`);
    button.type = "button";
    button.addEventListener("click", () => onSort(key));
    th.appendChild(button);
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);
  table.appendChild(document.createElement("tbody"));
  return table;
}

function renderTickerTimelineSearch(container, state, handlers) {
  const form = createElement("form", "ticker-timeline-search", "");
  const input = document.createElement("input");
  input.className = "latest-input";
  input.type = "text";
  input.placeholder = "Search ticker";
  input.value = state.tickerTimelineSearch || state.selectedTickerHistory?.ticker || "";
  input.autocomplete = "off";
  const button = createElement("button", "run-scan-button secondary", "Load Timeline");
  button.type = "submit";
  button.disabled = Boolean(state.tickerTimelineLoading);
  const submitTickerSearch = () => {
    handlers.onTickerSearchSubmit?.(input.value);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitTickerSearch();
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submitTickerSearch();
  });
  form.appendChild(input);
  form.appendChild(button);
  container.appendChild(form);
  if (state.tickerTimelineError) {
    container.appendChild(createElement("p", "section-meta error-text", state.tickerTimelineError));
  }
  if (state.tickerTimelineLoading) {
    container.appendChild(createElement("p", "section-meta", "Loading ticker timeline..."));
  }
}

function renderTickerTimelineSummary(container, detail) {
  const summary = detail.summary || {};
  const dataQuality = detail.data_quality || {};
  const summaryGrid = createElement("div", "ticker-summary-grid");
  [
    ["First Seen", summary.firstSeenDate ? window.formatters.date(summary.firstSeenDate) : "-"],
    ["Latest Seen", summary.latestSeenDate ? window.formatters.date(summary.latestSeenDate) : "-"],
    ["Appearances", `${summary.appearances || 0}${summary.isSingleAppearance ? " (single)" : ""}`],
    ["Best 63d Gain", formatNullablePercent(summary.bestMaxGain63d)],
    ["Worst 63d Drawdown", formatNullablePercent(summary.worstMaxDrawdown63d)],
    [
      "Score",
      summary.highestV1CompositeScore !== null && summary.highestV1CompositeScore !== undefined
        ? `${window.formatters.score(summary.highestV1CompositeScore)} v1`
        : (summary.displayScoreFallback !== null && summary.displayScoreFallback !== undefined
          ? `${window.formatters.score(summary.displayScoreFallback)} scanner`
          : "-")
    ],
    ["Catalysts", formatNullableInteger(summary.catalystCount)],
    ["Filings", formatNullableInteger(summary.filingFeatureCount)],
    ["Price Rows", formatNullableInteger(summary.priceHistoryRowCount)],
    ["Daily Rows", formatNullableInteger(summary.dailyMarketFeatureRowCount)],
    ["Scores", formatNullableInteger(summary.scoringSnapshotRowCount)],
    ["Forward Labels", formatNullableInteger(summary.forwardLabelRowCount)]
  ].forEach(([label, value]) => {
    const item = createElement("div", "ticker-summary-item", "");
    item.appendChild(createElement("span", "timestamp-label", label));
    item.appendChild(createElement("strong", "", value));
    summaryGrid.appendChild(item);
  });
  container.appendChild(summaryGrid);
  if (summary.displayScoreFallbackLabel) {
    container.appendChild(createElement("p", "section-meta", summary.displayScoreFallbackLabel));
  }

  const missing = [];
  if (!dataQuality.hasPriceHistory && !dataQuality.hasDailyMarketFeatures) missing.push("price history");
  if (!dataQuality.hasCatalysts) missing.push("catalysts");
  if (!dataQuality.hasFilings) missing.push("SEC filing features");
  if (!dataQuality.hasForwardLabels) missing.push("forward outcome labels");
  if (missing.length) {
    const outcomeNote = missing.includes("forward outcome labels")
      ? " Outcome horizons may not be available yet."
      : "";
    container.appendChild(createElement("p", "section-meta", `Optional sections without rows: ${missing.join(", ")}.${outcomeNote}`));
  }
}

function getTickerEventDate(event) {
  return event.date || event.observation_datetime || event.observation_date || event.event_date || event.filing_date || event.outcome_last_updated || event.created_at || null;
}

function buildTickerTimelineEvents(detail) {
  const events = [];
  (detail.stock_observations || detail.history || []).forEach((row) => {
    events.push({
      type: "scan appearance",
      date: row.observation_datetime || row.observation_date,
      title: (detail.summary?.isSingleAppearance ? "First and only scan appearance so far" : "Scan appearance"),
      body: [
        row.rank_in_scan ? `rank ${row.rank_in_scan}` : null,
        isFiniteDisplayNumber(row.total_score) ? `score ${window.formatters.score(row.total_score)}` : null,
        isFiniteDisplayNumber(row.volume_spike) ? `volume ${window.formatters.multiplier(row.volume_spike)}` : null,
        isFiniteDisplayNumber(row.five_day_gain_pct) ? `5d ${window.formatters.percent(row.five_day_gain_pct)}` : null
      ].filter(Boolean).join(" | ")
    });
  });
  (detail.scoring_snapshots || detail.scoreEvolution || []).forEach((row) => {
    events.push({
      type: "score snapshot",
      date: row.date,
      title: "Score snapshot",
      body: [
        isFiniteDisplayNumber(row.composite_experimental_score) ? `v1 ${window.formatters.score(row.composite_experimental_score)}` : null,
        isFiniteDisplayNumber(row.total_score) ? `total ${window.formatters.score(row.total_score)}` : null,
        row.scoring_model_version || null
      ].filter(Boolean).join(" | ")
    });
  });
  (detail.catalyst_events || detail.catalystEvents || []).forEach((row) => {
    events.push({
      type: "catalyst event",
      date: row.event_date || row.created_at,
      title: row.title || row.event_type || "Catalyst event",
      body: [row.event_type, row.source_name || row.source, row.summary].filter(Boolean).join(" | ")
    });
  });
  (detail.filing_features || detail.filingFeatures || []).forEach((row) => {
    events.push({
      type: "SEC filing feature",
      date: row.filing_date || row.created_at,
      title: row.filing_type || "SEC filing feature",
      body: [
        row.accession_number,
        row.matched_excerpt || row.matched_sentence || row.matched_keywords
      ].filter(Boolean).join(" | ")
    });
  });
  (detail.forward_labels || detail.forwardLabels || []).forEach((row) => {
    events.push({
      type: "forward outcome label",
      date: row.observation_date || row.updated_at || row.created_at,
      title: row.outcome_status ? `Forward label: ${row.outcome_status}` : "Forward outcome label",
      body: [
        isFiniteDisplayNumber(row.forward_return_21d) ? `21d ${window.formatters.percent(row.forward_return_21d)}` : null,
        isFiniteDisplayNumber(row.forward_return_63d) ? `63d ${window.formatters.percent(row.forward_return_63d)}` : null,
        isFiniteDisplayNumber(row.max_gain_63d) ? `max gain ${window.formatters.percent(row.max_gain_63d)}` : null,
        isFiniteDisplayNumber(row.max_drawdown_63d) ? `drawdown ${window.formatters.percent(row.max_drawdown_63d)}` : null
      ].filter(Boolean).join(" | ")
    });
  });
  (detail.daily_market_features || detail.dailyMarketFeatures || []).forEach((row) => {
    if (!isFiniteDisplayNumber(row.close) && !isFiniteDisplayNumber(row.volume_vs_30d)) {
      return;
    }
    events.push({
      type: "daily market feature",
      date: row.date,
      title: "Daily market feature",
      body: [
        isFiniteDisplayNumber(row.close) ? `close ${window.formatters.currency(row.close)}` : null,
        isFiniteDisplayNumber(row.volume_vs_30d) ? `vol/30d ${window.formatters.multiplier(row.volume_vs_30d)}` : null,
        isFiniteDisplayNumber(row.return_5d) ? `5d ${window.formatters.percent(row.return_5d)}` : null
      ].filter(Boolean).join(" | ")
    });
  });

  return events
    .filter((event) => {
      const date = getTickerEventDate(event);
      return date && !Number.isNaN(new Date(date).getTime());
    })
    .sort((left, right) => new Date(getTickerEventDate(left)) - new Date(getTickerEventDate(right)));
}

function renderTickerTimelineEvents(container, detail) {
  const events = buildTickerTimelineEvents(detail);
  container.appendChild(createElement("h3", "ticker-detail-heading", "Timeline Events"));
  if (!events.length) {
    container.appendChild(createElement("p", "section-meta", "No timeline events are available for this ticker yet."));
    return;
  }

  const list = createElement("div", "ticker-timeline-events", "");
  events.forEach((event) => {
    const item = createElement("div", "ticker-timeline-event", "");
    item.appendChild(createElement("span", "detail-badge", event.type));
    item.appendChild(createElement("strong", "", `${window.formatters.date(getTickerEventDate(event))} | ${event.title}`));
    if (event.body) {
      item.appendChild(createElement("p", "section-meta", event.body));
    }
    list.appendChild(item);
  });
  container.appendChild(list);
}

function renderTickerHistory(container, state, handlers) {
  container.innerHTML = "";
  const detail = state.selectedTickerHistory || {};
  const titleRow = createElement("div", "ticker-history-title-row");
  titleRow.appendChild(createElement("h3", "", detail.ticker ? `${detail.ticker} Timeline` : "Ticker Timeline"));
  if (detail.ticker) {
    const googleLink = buildLink("Google", buildGoogleStockSearchLink({
      ticker: detail.ticker,
      companyName: detail.latestObservation?.company_name
    }));
    googleLink.className = "ticker-google-link";
    titleRow.appendChild(googleLink);
  }
  container.appendChild(titleRow);
  renderTickerTimelineSearch(container, state, handlers);

  const rows = detail.stock_observations || detail.history || [];
  if (!rows.length) {
    container.appendChild(createElement("p", "section-meta", detail.ticker
      ? "No research history found for this ticker yet."
      : "Search a ticker or click one in a research table to see its scan appearances, prices, outcomes, catalysts, and filings."));
    return;
  }

  const repeated = rows.length > 1 ? "Repeated appearance" : "Single appearance";
  container.appendChild(createElement("span", "detail-badge score-badge", repeated));
  renderTickerTimelineSummary(container, detail);
  renderTickerChartPanel(container, detail, state, handlers);
  renderTickerTimelineEvents(container, detail);

  const table = document.createElement("table");
  table.className = "detail-table research-table";
  table.innerHTML = `
    <thead>
      <tr>
        <th>Date</th>
        <th>Rank</th>
        <th>Score</th>
        <th>Displayed</th>
        <th>1w</th>
        <th>1m</th>
        <th>Max Gain</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  const tbody = table.querySelector("tbody");
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    appendScanDateCell(tr, row.observation_datetime, row.scan_id, handlers);
    [
      row.rank_in_scan || "",
      window.formatters.score(row.total_score),
      row.displayed_on_dashboard ? "yes" : "no",
      row.return_1w === null || row.return_1w === undefined ? "pending" : window.formatters.percent(row.return_1w),
      row.return_1m === null || row.return_1m === undefined ? "pending" : window.formatters.percent(row.return_1m),
      row.max_future_gain_pct === null || row.max_future_gain_pct === undefined ? "pending" : window.formatters.percent(row.max_future_gain_pct)
    ].forEach((value) => appendCell(tr, value));
    tbody.appendChild(tr);
  });
  const historyWrap = createElement("div", "research-table-wrap compact-table-wrap");
  historyWrap.appendChild(table);
  container.appendChild(historyWrap);

  renderTickerDetailTable(container, "Score History", [
    ["Date", "date"],
    ["Total", "total_score"],
    ["Volume", "volume_score"],
    ["Momentum", "momentum_score"],
    ["Freshness", "freshness_score"],
    ["SEC", "sec_relevance_score"],
    ["Confidence", "confidence_score"]
  ], detail.scoreEvolution || [], (row, key) => {
    if (key === "date") {
      return window.formatters.date(row.date);
    }
    return row[key] === null || row[key] === undefined ? "pending" : window.formatters.score(row[key]);
  });

  renderTickerDetailTable(container, "Future Outcomes", [
    ["Updated", "outcome_last_updated"],
    ["1w", "return_1w"],
    ["1m", "return_1m"],
    ["3m", "return_3m"],
    ["Max Gain", "max_future_gain_pct"],
    ["Drawdown", "max_drawdown_pct"]
  ], detail.futureOutcomes || [], (row, key) => {
    if (key === "outcome_last_updated") {
      return window.formatters.date(row.outcome_last_updated);
    }
    return formatNullablePercent(row[key]);
  });

  renderTickerDetailTable(container, "Forward Labels", [
    ["Observation", "observation_date"],
    ["5d", "forward_return_5d"],
    ["21d", "forward_return_21d"],
    ["63d", "forward_return_63d"],
    ["Max Gain", "max_gain_21d"],
    ["Drawdown", "max_drawdown_21d"]
  ], detail.forwardLabels || [], (row, key) => {
    if (key === "observation_date") {
      return window.formatters.date(row.observation_date);
    }
    return formatNullablePercent(row[key]);
  });

  renderTickerDetailTable(container, "SEC Filing Features", [
    ["Date", "filing_date"],
    ["Type", "filing_type"],
    ["AI", "ai_mentions"],
    ["Data Center", "data_center_mentions"],
    ["Dilution", "dilution_mentions"],
    ["Status", "extraction_status"],
    ["Excerpt", "matched_excerpt"]
  ], detail.filing_features || detail.filingFeatures || [], (row, key) => {
    if (key === "filing_date") {
      return row[key] ? window.formatters.date(row[key]) : "-";
    }
    if (["ai_mentions", "data_center_mentions", "dilution_mentions"].includes(key)) {
      return formatNullableInteger(row[key]);
    }
    return safeText(row[key]);
  });

  renderTickerDetailTable(container, "Daily Market Features", [
    ["Date", "date"],
    ["Close", "close"],
    ["Volume", "volume"],
    ["Dollar Vol.", "dollar_volume"],
    ["5d", "return_5d"],
    ["20d", "return_20d"],
    ["Vol/30d", "volume_vs_30d"],
    ["52W Dist.", "dist_52w_high"],
    ["CLV", "close_location_value"]
  ], (detail.dailyMarketFeatures || []).slice(0, 10), (row, key) => {
    if (key === "date") {
      return window.formatters.date(row.date);
    }
    if (key === "close") {
      return window.formatters.currency(row[key]);
    }
    if (key === "volume" || key === "dollar_volume") {
      return window.formatters.compactNumber(row[key]);
    }
    if (key === "volume_vs_30d") {
      return window.formatters.multiplier(row[key]);
    }
    if (key === "return_5d" || key === "return_20d" || key === "dist_52w_high") {
      return formatNullablePercent(row[key], key !== "dist_52w_high");
    }
    return row[key] === null || row[key] === undefined ? "pending" : String(row[key]);
  });

  const relatedCounts = [
    ["Daily feature rows", detail.dailyMarketFeatures?.length || 0],
    ["Score snapshots", detail.scoreEvolution?.length || 0],
    ["Forward labels", detail.forwardLabels?.length || 0],
    ["Catalysts", detail.catalystEvents?.length || 0],
    ["Filings", (detail.filing_features || detail.filingFeatures || []).length],
    ["Evidence", detail.evidenceItems?.length || 0]
  ];
  const meta = createElement("div", "research-meta");
  relatedCounts.forEach(([label, count]) => {
    meta.appendChild(createElement("span", "health-badge", `${label}: ${count}`));
  });
  container.appendChild(meta);

  renderEvidencePreview(container, "Catalyst Rows", detail.catalystEvents || [], "event_date");
  renderEvidencePreview(container, "Filing Feature Rows", detail.filing_features || detail.filingFeatures || [], "filing_date");
  renderEvidencePreview(container, "Evidence Rows", detail.evidenceItems || [], "evidence_date");
}

function renderScoreExplanationLegacy(state, handlers) {
  const container = document.getElementById("score-explanation-box");
  if (!container) {
    return;
  }
  const explanation = state.scoreExplanation;
  container.innerHTML = "";
  if (!explanation) {
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");

  const button = createElement(
    "button",
    "score-explanation-toggle",
    state.scoreExplanationExpanded ? "Overall score: hide calculation details." : explanation.collapsedText
  );
  button.type = "button";
  button.addEventListener("click", handlers.onToggleScoreExplanation);
  container.appendChild(button);

  if (!state.scoreExplanationExpanded) {
    return;
  }

  const detail = createElement("div", "score-explanation-detail");
  const componentList = createElement("div", "score-explanation-grid");
  explanation.components.forEach((component) => {
    const item = createElement("article", "score-explanation-item");
    item.appendChild(createElement("h3", "", `${component.name} — up to ${component.maxPoints} points`));
    item.appendChild(createElement("p", "", component.explanation));
    item.appendChild(createElement("span", "section-meta", "Scoring factor, not a hard filter"));
    componentList.appendChild(item);
  });
  detail.appendChild(componentList);

  const filters = createElement("div", "score-filter-list");
  filters.appendChild(createElement("h3", "", "Hard Filters"));
  explanation.hardFilters.forEach((filter) => {
    filters.appendChild(createElement("p", "", `${filter.name} — ${filter.threshold}. ${filter.explanation}`));
  });
  detail.appendChild(filters);
  container.appendChild(detail);
}

function renderScoreExplanation(state, handlers) {
  const container = document.getElementById("score-explanation-box");
  if (!container) {
    return;
  }
  const explanation = state.scoreExplanation;
  container.innerHTML = "";
  if (!explanation) {
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");

  const button = createElement(
    "button",
    "score-explanation-toggle",
    state.scoreExplanationExpanded
      ? "Overall score: hide calculation details."
      : `${explanation.collapsedText}${explanation.isFallback ? " Using built-in explanation." : ""}`
  );
  button.type = "button";
  button.addEventListener("click", handlers.onToggleScoreExplanation);
  container.appendChild(button);

  if (!state.scoreExplanationExpanded) {
    return;
  }

  const detail = createElement("div", "score-explanation-detail");
  if (Number.isFinite(Number(explanation.maxPoints))) {
    detail.appendChild(createElement("p", "section-meta", `Total scoring model: ${explanation.maxPoints} max points`));
  }

  const componentList = createElement("div", "score-explanation-grid");
  explanation.components.forEach((component) => {
    const item = createElement("article", "score-explanation-item");
    item.appendChild(createElement("h3", "", `${component.name} - up to ${component.maxPoints} points`));
    item.appendChild(createElement("p", "", component.explanation));
    item.appendChild(
      createElement(
        "span",
        "section-meta",
        component.isHardFilter ? "Hard filter" : "Scoring factor, not a hard filter"
      )
    );
    componentList.appendChild(item);
  });
  detail.appendChild(componentList);

  const filters = createElement("div", "score-filter-list");
  filters.appendChild(createElement("h3", "", "Hard Filters"));
  explanation.hardFilters.forEach((filter) => {
    filters.appendChild(
      createElement(
        "p",
        "",
        `${filter.name} - ${filter.threshold}. ${filter.explanation} Hard filter, not a scoring factor.`
      )
    );
  });
  detail.appendChild(filters);
  container.appendChild(detail);
}

window.dashboardUi = {
  renderSourceHealth,
  renderNotice,
  renderStockGrid,
  renderLatestControls,
  renderDetail,
  renderScanControls,
  renderResearchShell,
  renderScoreExplanation,
  getCategoryLabel
};
