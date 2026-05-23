/**
 * This file is the dashboard bootstrapper, coordinating the initial data fetch, top-level state, card selection behavior, and chart refreshes so the page behaves like a lightweight single-page app.
 */

function getDefaultLatestFilterDraft() {
  const field = window.latestControls?.LATEST_FIELDS?.[0]?.key || "ticker";
  const operator = window.latestControls?.getOperatorsForField?.(field)?.[0]?.key || "contains";
  return {
    mode: "include",
    field,
    operator,
    value: "",
    value2: ""
  };
}

const appState = {
  results: null,
  selectedTicker: null,
  scan: {
    inProgress: false,
    message: "",
    state: "idle",
    pollingTimerId: null,
    targetTimestamp: null,
    baselineTimestamp: null,
    startedAt: null
  },
  view: "latest",
  research: {
    loading: false,
    error: "",
    scans: [],
    summary: null,
    dbStats: null,
    activeView: "history",
    selectedScanId: null,
    selectedScan: null,
    observations: [],
    allObservations: [],
    observationTotal: 0,
    observationFilters: {
      ticker: "",
      min_score: "",
      date_from: "",
      date_to: "",
      min_v1_composite_score: "",
      min_volume_vs_30d: ""
    },
    selectedTickerHistory: null,
    tickerTimelineSearch: "",
    tickerTimelineLoading: false,
    tickerTimelineError: "",
    tickerChartRange: "3m",
    tickerChartShowVolume: false,
    cohorts: {
      loading: false,
      error: "",
      data: null,
      activeCategory: "Overview",
      filters: {
        horizon: "63d",
        winnerThresholdPct: "50",
        loserMode: "below_winner_threshold",
        marketCapBucket: "all",
        floatBucket: "all",
        catalystType: "all",
        minCohortSize: "3"
      }
    },
    sort: {
      key: "observation_datetime",
      direction: "desc"
    }
  },
  dashboardPreview: {
    active: false,
    scanId: null,
    scanTimestamp: null,
    stocks: []
  },
  latestControls: {
    sort: {
      field: "",
      direction: "desc"
    },
    filters: [],
    filterDraft: getDefaultLatestFilterDraft()
  },
  scoreExplanation: getFallbackScoreExplanation(),
  scoreExplanationExpanded: false
};

const SCAN_POLL_INTERVAL_MS = 5_000;

function safeRenderScanControls() {
  try {
    window.dashboardUi?.renderScanControls?.(appState.scan);
  } catch (error) {
    console.error("[dashboard] scan controls render failed", error);
  }
}

function getFallbackScoreExplanation() {
  return {
    collapsedText: "Overall score: click to see how this is calculated.",
    maxPoints: 120,
    isFallback: true,
    hardFilters: [
      {
        name: "Market cap filter",
        threshold: "Small-cap range",
        maxPoints: 0,
        weight: 0,
        scoringType: "hard_filter",
        isHardFilter: true,
        explanation: "Stocks outside the configured small-cap market-cap range are filtered out before scoring."
      },
      {
        name: "5-day gain filter",
        threshold: "Minimum short-term gain",
        maxPoints: 0,
        weight: 0,
        scoringType: "hard_filter",
        isHardFilter: true,
        explanation: "Stocks need a meaningful recent price move before the scoring model ranks them."
      },
      {
        name: "Volume spike filter",
        threshold: "Minimum unusual volume",
        maxPoints: 0,
        weight: 0,
        scoringType: "hard_filter",
        isHardFilter: true,
        explanation: "Stocks need elevated trading volume before they are scored."
      },
      {
        name: "Recency filter",
        threshold: "Recent move only",
        maxPoints: 0,
        weight: 0,
        scoringType: "hard_filter",
        isHardFilter: true,
        explanation: "Older moves are filtered out so the dashboard focuses on fresher setups."
      }
    ],
    components: [
      {
        name: "Volume score",
        maxPoints: 35,
        weight: 35,
        scoringType: "scoring_factor",
        isHardFilter: false,
        explanation: "Rewards volume that is unusually high compared with recent average trading activity."
      },
      {
        name: "Momentum score",
        maxPoints: 30,
        weight: 30,
        scoringType: "scoring_factor",
        isHardFilter: false,
        explanation: "Rewards strong five-day gains and multiple positive days."
      },
      {
        name: "Freshness score",
        maxPoints: 20,
        weight: 20,
        scoringType: "scoring_factor",
        isHardFilter: false,
        explanation: "Rewards newer moves more than older moves."
      },
      {
        name: "SEC filing relevance score",
        maxPoints: 10,
        weight: 10,
        scoringType: "scoring_factor",
        isHardFilter: false,
        explanation: "Rewards relevant recent filing language tied to the AI infrastructure thesis."
      },
      {
        name: "Data confidence score",
        maxPoints: 5,
        weight: 5,
        scoringType: "scoring_factor",
        isHardFilter: false,
        explanation: "Adds small points when independent data sources agree."
      },
      {
        name: "Sector/category weighting",
        maxPoints: 20,
        weight: 20,
        scoringType: "scoring_factor",
        isHardFilter: false,
        explanation: "Rewards preferred AI infrastructure categories without hard-filtering adjacent candidates."
      }
    ]
  };
}

function getSelectedStock(stocks = appState.results?.stocks || []) {
  if (!stocks.length) {
    return null;
  }

  return (
    stocks.find((stock) => stock.ticker === appState.selectedTicker) ||
    stocks[0]
  );
}

function parseJsonValue(value, fallback) {
  if (!value) {
    return fallback;
  }
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function buildStockLinks(ticker) {
  const symbol = encodeURIComponent(ticker || "");
  return {
    yahoo: `https://finance.yahoo.com/quote/${symbol}`,
    finviz: `https://finviz.com/quote.ashx?t=${symbol}`,
    sec: `https://www.sec.gov/edgar/search/#/q=${symbol}`,
    news: `https://news.google.com/search?q=${symbol}%20supply%20chain%20OR%20AI`
  };
}

function observationToDashboardStock(row) {
  const subScores = parseJsonValue(row.score_breakdown_json, {}) || {};
  const passedRules = parseJsonValue(row.passed_rules_json, []) || [];
  const failedRules = parseJsonValue(row.failed_rules_json, []) || [];
  const sourceConfidence = parseJsonValue(row.source_confidence_json, {}) || {};
  const latestClose = Number(row.price || 0);
  const latestVolume = Number(row.latest_volume || 0);
  const avg30dVolume = Number(row.avg_30d_volume || 0);

  return {
    ticker: row.ticker,
    companyName: row.company_name || row.ticker,
    sourceSector: row.sector || "",
    sourceIndustry: row.industry || "",
    normalizedSector: row.matched_sector_category || row.sector || "",
    matched_sector_category: row.matched_sector_category || "",
    sector: row.sector || "",
    industry: row.industry || "",
    marketCap: Number(row.market_cap || 0),
    latestClose,
    latestQuotePrice: latestClose,
    latestVolume,
    avg30dVolume,
    volumeSpike: Number(row.volume_spike || 0),
    fiveDayReturnPct: Number(row.five_day_gain_pct || 0),
    moveStartDate: row.move_start_date || null,
    moveAgeCalendarDays: row.move_age_calendar_days ?? row.recency_days ?? null,
    distanceTo52WeekHighPct: row.distance_to_52w_high_pct ?? null,
    sparkline7d: [],
    normalized30d: [],
    history90d: [],
    recentFiveDayTable: [],
    links: buildStockLinks(row.ticker),
    secMatchedTerms: [],
    secHits: [],
    secFilingSearchUrl: buildStockLinks(row.ticker).sec,
    score: {
      qualified: Boolean(row.is_dashboard_qualified),
      compositeScore: Number(row.total_score || 0),
      near52WeekHigh:
        row.distance_to_52w_high_pct !== null &&
        row.distance_to_52w_high_pct !== undefined &&
        Number(row.distance_to_52w_high_pct) <= 5,
      subScores: {
        volumeScore: Number(subScores.volumeScore ?? row.volume_score ?? 0),
        sectorRelevanceScore: Number(subScores.sectorRelevanceScore ?? row.sector_relevance_score ?? 0),
        momentumScore: Number(subScores.momentumScore ?? row.momentum_score ?? 0),
        freshnessScore: Number(subScores.freshnessScore ?? row.freshness_score ?? 0),
        filingScore: Number(subScores.filingScore ?? row.sec_relevance_score ?? 0),
        dataConfidenceScore: Number(subScores.dataConfidenceScore ?? row.confidence_score ?? 0)
      }
    },
    rawDataPoints: {
      marketCap: Number(row.market_cap || 0),
      latestVolume,
      avg30dVolume,
      volumeSpike: Number(row.volume_spike || 0),
      latestClose,
      fiveDayReturnPct: Number(row.five_day_gain_pct || 0),
      moveStartDate: row.move_start_date || null,
      moveAgeCalendarDays: row.move_age_calendar_days ?? row.recency_days ?? null
    },
    researchAssessment: {
      observationTier: row.observation_tier || null,
      isDashboardQualified: Boolean(row.is_dashboard_qualified),
      isResearchQualified: Boolean(row.is_research_qualified),
      isNearMiss: Boolean(row.is_near_miss),
      failedRules,
      passedRules,
      nearMissReason: row.near_miss_reason || null,
      researchSupportingSignalCount: row.research_supporting_signal_count ?? null,
      avg30dDollarVolume: row.avg_30d_dollar_volume ?? null,
      sourceConfidence
    },
    rankInScan: row.rank_in_scan,
    displayedOnDashboard: Boolean(row.displayed_on_dashboard),
    rank: row.rank_in_scan
  };
}

function getActiveDashboardStocks() {
  if (appState.dashboardPreview.active) {
    return appState.dashboardPreview.stocks || [];
  }
  return appState.results?.stocks || [];
}

function clearScanPolling() {
  if (appState.scan.pollingTimerId) {
    window.clearInterval(appState.scan.pollingTimerId);
    appState.scan.pollingTimerId = null;
  }
}

function setScanState(nextState) {
  appState.scan = {
    ...appState.scan,
    ...nextState
  };
}

function applyRemoteScanStatus(scanStatus) {
  if (!scanStatus?.inProgress) {
    if (appState.scan.inProgress && scanStatus?.lastError) {
      clearScanPolling();
      setScanState({
        inProgress: false,
        message: `Scan failed: ${scanStatus.lastError}`,
        state: "error",
        baselineTimestamp: null,
        targetTimestamp: null,
        startedAt: null
      });
      safeRenderScanControls();
    }
    return;
  }

  setScanState({
    inProgress: true,
    message: "Scanning in background...",
    state: "running",
    startedAt: scanStatus.startedAt || appState.scan.startedAt
  });
}

async function finalizeCompletedScan(scanStatus) {
  clearScanPolling();

  try {
    const results = await window.dashboardApi.fetchLatestResults();
    appState.results = results;
    appState.selectedTicker = results.stocks[0]?.ticker || appState.selectedTicker;
    setScanState({
      inProgress: false,
      message: "Scan complete",
      state: "complete",
      targetTimestamp: null,
      baselineTimestamp: null,
      startedAt: scanStatus?.startedAt || null
    });
    renderApp();
    window.setTimeout(() => {
      if (!appState.scan.inProgress && appState.scan.message === "Scan complete") {
        setScanState({
          message: "",
          state: "idle"
        });
        safeRenderScanControls();
      }
    }, 4_000);
  } catch (error) {
    setScanState({
      inProgress: false,
      message: error.message || "Scan completed, but fresh results could not be loaded.",
      state: "error",
      targetTimestamp: null,
      baselineTimestamp: null,
      startedAt: null
    });
    safeRenderScanControls();
  }
}

function getCurrentResultsTimestamp() {
  return appState.results?.lastUpdated || null;
}

async function pollForScanCompletion() {
  try {
    const scanStatus = await window.dashboardApi.fetchScanStatus();

    if (scanStatus.inProgress) {
      applyRemoteScanStatus(scanStatus);
      return;
    }

    if (scanStatus.lastError) {
      clearScanPolling();
      setScanState({
        inProgress: false,
        message: `Scan failed: ${scanStatus.lastError}`,
        state: "error",
        baselineTimestamp: null,
        targetTimestamp: null,
        startedAt: null
      });
      safeRenderScanControls();
      return;
    }

    if (scanStatus.completedAt) {
      await finalizeCompletedScan(scanStatus);
      return;
    }

    clearScanPolling();
    setScanState({
      inProgress: false,
      message: "Scan did not report a completion state.",
      state: "error",
      baselineTimestamp: null,
      targetTimestamp: null,
      startedAt: null
    });
    safeRenderScanControls();
  } catch (error) {
    if (!appState.scan.inProgress) {
      return;
    }

    setScanState({
      message: "Waiting for scan status...",
      state: "running"
    });
    safeRenderScanControls();
  }
}

async function handleRunScanClick() {
  const requestId =
    window.crypto?.randomUUID?.() ||
    `scan-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  console.log("[dashboard] Run Scan button click detected " + JSON.stringify({
    inProgress: appState.scan.inProgress,
    currentUrl: window.location.href,
    requestId
  }));

  if (appState.scan.inProgress) {
    console.log("[dashboard] Run Scan click ignored because scan is already marked in progress " + JSON.stringify({
      requestId
    }));
    return;
  }

  clearScanPolling();
  setScanState({
    inProgress: true,
    message: "Starting scan...",
    state: "running",
    baselineTimestamp: getCurrentResultsTimestamp(),
    targetTimestamp: null,
    startedAt: null
  });
  safeRenderScanControls();

  try {
    console.log("[dashboard] calling dashboardApi.runScan " + JSON.stringify({ requestId }));
    const payload = await window.dashboardApi.runScan(requestId);
    console.log("[dashboard] dashboardApi.runScan resolved " + JSON.stringify(payload));

    if (!payload.started) {
      clearScanPolling();
      setScanState({
        inProgress: false,
        message: payload.message || "A scan is already running.",
        state: "idle",
        baselineTimestamp: null,
        targetTimestamp: null,
        startedAt: null
      });
      safeRenderScanControls();
      return;
    }

    setScanState({
      inProgress: true,
      message: "Scanning in background...",
      state: "running"
    });
    safeRenderScanControls();

    await pollForScanCompletion();
    if (appState.scan.inProgress) {
      appState.scan.pollingTimerId = window.setInterval(pollForScanCompletion, SCAN_POLL_INTERVAL_MS);
    }
  } catch (error) {
    console.error("[dashboard] dashboardApi.runScan failed", error);
    clearScanPolling();
    setScanState({
      inProgress: false,
      message: error.message,
      state: "error",
      baselineTimestamp: null,
      targetTimestamp: null
    });
    safeRenderScanControls();
  }
}

function getVisibleLatestStocks() {
  if (!window.latestControls) {
    return getActiveDashboardStocks();
  }
  return window.latestControls.applyLatestControls(getActiveDashboardStocks(), appState.latestControls);
}

function setLatestControls(nextState) {
  appState.latestControls = {
    ...appState.latestControls,
    ...nextState
  };
  renderApp();
}

function handleLatestSortChange(nextSort) {
  setLatestControls({
    sort: {
      ...appState.latestControls.sort,
      ...nextSort
    }
  });
}

function handleLatestFilterDraftChange(nextDraft) {
  setLatestControls({
    filterDraft: {
      ...appState.latestControls.filterDraft,
      ...nextDraft
    }
  });
}

function handleLatestFilterFieldChange(field) {
  const operator = window.latestControls.getOperatorsForField(field)[0].key;
  handleLatestFilterDraftChange({
    field,
    operator,
    value: "",
    value2: ""
  });
}

function handleAddLatestFilter(draftOverride = {}) {
  const draft = {
    ...appState.latestControls.filterDraft,
    ...draftOverride
  };
  if (!String(draft.value || "").trim()) {
    return;
  }
  if (draft.operator === "between" && !String(draft.value2 || "").trim()) {
    return;
  }

  const id =
    window.crypto?.randomUUID?.() ||
    `latest-filter-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  setLatestControls({
    filters: appState.latestControls.filters.concat({
      ...draft,
      id
    }),
    filterDraft: {
      ...draft,
      value: "",
      value2: ""
    }
  });
}

function handleRemoveLatestFilter(filterId) {
  setLatestControls({
    filters: appState.latestControls.filters.filter((filter) => filter.id !== filterId)
  });
}

function handleResetLatestControls() {
  setLatestControls({
    sort: {
      field: "",
      direction: "desc"
    },
    filters: [],
    filterDraft: getDefaultLatestFilterDraft()
  });
}

function renderDashboardPreviewBanner() {
  const container = document.getElementById("dashboard-preview-banner");
  if (!container) {
    return;
  }
  container.innerHTML = "";
  container.classList.toggle("hidden", !appState.dashboardPreview.active);
  if (!appState.dashboardPreview.active) {
    return;
  }

  const copy = document.createElement("div");
  copy.className = "dashboard-preview-copy";
  const title = document.createElement("strong");
  title.textContent = `Scan ${appState.dashboardPreview.scanId} Dashboard`;
  const detail = document.createElement("span");
  detail.textContent = `${window.formatters.timestamp(appState.dashboardPreview.scanTimestamp)} | ${appState.dashboardPreview.stocks.length} stored stocks`;
  copy.appendChild(title);
  copy.appendChild(detail);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "latest-action-button secondary";
  button.textContent = "Return to Current Dashboard";
  button.addEventListener("click", clearDashboardPreview);

  container.appendChild(copy);
  container.appendChild(button);
}

function clearDashboardPreview() {
  appState.dashboardPreview = {
    active: false,
    scanId: null,
    scanTimestamp: null,
    stocks: []
  };
  const currentStocks = appState.results?.stocks || [];
  if (!currentStocks.some((stock) => stock.ticker === appState.selectedTicker)) {
    appState.selectedTicker = currentStocks[0]?.ticker || null;
  }
  renderApp();
}

function renderApp() {
  const results = appState.results;
  if (!window.dashboardUi) {
    document.getElementById("stock-grid").innerHTML = `<div class="empty-state">Dashboard UI failed to load. Refresh the page.</div>`;
    return;
  }

  safeRenderScanControls();

  if (!results) {
    return;
  }

  document.getElementById("app-title").textContent = results.appName;
  document.getElementById("last-updated").textContent = window.formatters.timestamp(results.lastUpdated);
  const activeDashboardStocks = getActiveDashboardStocks();
  document.getElementById("qualified-count").textContent = appState.dashboardPreview.active
    ? `${activeDashboardStocks.length} scan stocks`
    : `${results.stocks.length} qualified`;
  const visibleLatestStocks = getVisibleLatestStocks();
  renderDashboardPreviewBanner();
  console.log("[dashboard] latest display counts " + JSON.stringify({
    qualifiedScanResults: results.filterCounts?.qualified ?? null,
    loadedByFrontend: results.stocks?.length || 0,
    displayedAfterFilters: visibleLatestStocks.length,
    activeFilters: appState.latestControls.filters.length,
    sortField: appState.latestControls.sort.field || "source"
  }));
  const selectedStock = getSelectedStock(visibleLatestStocks);
  if (selectedStock && selectedStock.ticker !== appState.selectedTicker) {
    appState.selectedTicker = selectedStock.ticker;
  }

  window.dashboardUi.renderSourceHealth(results.sourceHealth);
  window.dashboardUi.renderNotice(results.notice);
  window.dashboardUi.renderLatestControls(
    {
      ...appState,
      results: {
        ...results,
        stocks: activeDashboardStocks
      },
      visibleLatestStocks
    },
    {
      onSortChange: handleLatestSortChange,
      onFilterDraftChange: handleLatestFilterDraftChange,
      onFilterFieldChange: handleLatestFilterFieldChange,
      onAddFilter: handleAddLatestFilter,
      onRemoveFilter: handleRemoveLatestFilter,
      onReset: handleResetLatestControls
    }
  );
  window.dashboardUi.renderStockGrid(
    visibleLatestStocks,
    (ticker) => {
      appState.selectedTicker = ticker;
      renderApp();
    },
    appState.selectedTicker
  );
  window.dashboardCharts.renderComparisonChart(
    document.getElementById("comparison-chart"),
    visibleLatestStocks
  );
  window.dashboardUi.renderDetail(selectedStock);
  renderViewState();
  try {
    window.dashboardUi.renderResearchShell(getResearchRenderState(), {
      onSelectScan: selectResearchScan,
      onResearchViewChange: setResearchActiveView,
      onBackToScanHistory: showResearchHistory,
      onSelectTicker: selectResearchTicker,
      onSort: toggleResearchSort,
      onObservationFilterChange: updateResearchObservationFilter,
      onObservationFilterReset: resetResearchObservationFilters,
      onDeleteScan: deleteResearchScan,
      onPreviewScan: previewSelectedScanDashboard,
      onTickerChartRangeChange: setTickerChartRange,
      onTickerChartVolumeToggle: setTickerChartShowVolume,
      onTickerSearchSubmit: searchTickerTimeline,
      onCohortFilterChange: updateCohortFilter,
      onCohortApply: loadCohortComparison,
      onCohortReset: resetCohortFilters,
      onCohortCategoryChange: setCohortCategory
    });
  } catch (error) {
    console.error("[dashboard] research render failed", error);
  }
  try {
    window.dashboardUi.renderScoreExplanation(appState, {
      onToggleScoreExplanation: toggleScoreExplanation
    });
  } catch (error) {
    console.error("[dashboard] score explanation render failed", error);
  }
}

function renderViewState() {
  document.getElementById("latest-view").classList.toggle("hidden", appState.view !== "latest");
  document.getElementById("research-view").classList.toggle("hidden", appState.view !== "research");
  document.getElementById("latest-tab").classList.toggle("active", appState.view === "latest");
  document.getElementById("research-tab").classList.toggle("active", appState.view === "research");
}

function setResearchState(nextState) {
  appState.research = {
    ...appState.research,
    ...nextState
  };
  try {
    window.dashboardUi.renderResearchShell(getResearchRenderState(), {
      onSelectScan: selectResearchScan,
      onResearchViewChange: setResearchActiveView,
      onBackToScanHistory: showResearchHistory,
      onSelectTicker: selectResearchTicker,
      onSort: toggleResearchSort,
      onObservationFilterChange: updateResearchObservationFilter,
      onObservationFilterReset: resetResearchObservationFilters,
      onDeleteScan: deleteResearchScan,
      onPreviewScan: previewSelectedScanDashboard,
      onTickerChartRangeChange: setTickerChartRange,
      onTickerChartVolumeToggle: setTickerChartShowVolume,
      onTickerSearchSubmit: searchTickerTimeline,
      onCohortFilterChange: updateCohortFilter,
      onCohortApply: loadCohortComparison,
      onCohortReset: resetCohortFilters,
      onCohortCategoryChange: setCohortCategory
    });
  } catch (error) {
    console.error("[dashboard] research render failed", error);
  }
}

function getSortValue(row, key) {
  if (key === "category") {
    return window.dashboardUi.getCategoryLabel(row);
  }
  if (key === "displayed_on_dashboard") {
    return Number(Boolean(row.displayed_on_dashboard));
  }
  return row[key];
}

function compareResearchRows(left, right, sort) {
  const leftValue = getSortValue(left, sort.key);
  const rightValue = getSortValue(right, sort.key);
  const leftMissing = leftValue === null || leftValue === undefined || leftValue === "";
  const rightMissing = rightValue === null || rightValue === undefined || rightValue === "";
  if (leftMissing && rightMissing) {
    return 0;
  }
  if (leftMissing) {
    return 1;
  }
  if (rightMissing) {
    return -1;
  }

  const leftNumber = Number(leftValue);
  const rightNumber = Number(rightValue);
  const bothNumbers = Number.isFinite(leftNumber) && Number.isFinite(rightNumber);
  const comparison = bothNumbers
    ? leftNumber - rightNumber
    : String(leftValue).localeCompare(String(rightValue));
  return sort.direction === "asc" ? comparison : -comparison;
}

function getResearchRenderState() {
  const sort = appState.research.sort;
  return {
    ...appState.research,
    researchSort: sort,
    observations: [...appState.research.observations].sort((left, right) => {
      const primary = compareResearchRows(left, right, sort);
      if (primary !== 0) {
        return primary;
      }
      return compareResearchRows(left, right, { key: "total_score", direction: "desc" });
    }),
    allObservations: appState.research.allObservations
  };
}

async function toggleResearchSort(key) {
  const current = appState.research.sort;
  setResearchState({
    sort: {
      key,
      direction: current.key === key && current.direction === "desc" ? "asc" : "desc"
    }
  });
  try {
    await loadResearchObservations();
  } catch (error) {
    setResearchState({ error: error.message });
  }
}

function getResearchObservationQuery() {
  return {
    ...appState.research.observationFilters,
    sort: appState.research.sort.key,
    direction: appState.research.sort.direction,
    limit: 100
  };
}

async function loadResearchObservations() {
  const payload = await window.dashboardApi.fetchResearchObservations(getResearchObservationQuery());
  setResearchState({
    allObservations: payload.observations || [],
    observationTotal: payload.total || 0
  });
}

async function updateResearchObservationFilter(field, value) {
  setResearchState({
    observationFilters: {
      ...appState.research.observationFilters,
      [field]: value
    }
  });
  await loadResearchObservations();
}

async function resetResearchObservationFilters() {
  setResearchState({
    observationFilters: {
      ticker: "",
      min_score: "",
      date_from: "",
      date_to: "",
      min_v1_composite_score: "",
      min_volume_vs_30d: ""
    }
  });
  await loadResearchObservations();
}

function setResearchActiveView(activeView) {
  if (!["history", "detail", "observations", "ticker", "cohorts"].includes(activeView)) {
    setResearchState({ activeView: "history" });
    return;
  }
  if (activeView === "detail" && !appState.research.selectedScan) {
    setResearchState({ activeView: "history" });
    return;
  }
  setResearchState({ activeView });
  if (activeView === "cohorts" && !appState.research.cohorts.data && !appState.research.cohorts.loading) {
    loadCohortComparison();
  }
}

function showResearchHistory() {
  setResearchState({ activeView: "history" });
}

function getCohortQuery() {
  const filters = appState.research.cohorts.filters || {};
  return {
    horizon: filters.horizon || "63d",
    winnerThresholdPct: filters.winnerThresholdPct || "50",
    loserMode: filters.loserMode || "below_winner_threshold",
    marketCapBucket: filters.marketCapBucket || "all",
    floatBucket: filters.floatBucket || "all",
    catalystType: filters.catalystType || "all",
    minCohortSize: filters.minCohortSize || "3"
  };
}

function updateCohortFilter(field, value) {
  setResearchState({
    cohorts: {
      ...appState.research.cohorts,
      filters: {
        ...appState.research.cohorts.filters,
        [field]: value
      }
    }
  });
}

async function loadCohortComparison() {
  setResearchState({
    cohorts: {
      ...appState.research.cohorts,
      loading: true,
      error: ""
    }
  });
  try {
    const payload = await window.dashboardApi.fetchResearchCohorts(getCohortQuery());
    const categories = ["Overview"].concat([...new Set((payload.metrics || []).map((metric) => metric.category).filter(Boolean))]);
    const activeCategory = categories.includes(appState.research.cohorts.activeCategory)
      ? appState.research.cohorts.activeCategory
      : "Overview";
    setResearchState({
      cohorts: {
        ...appState.research.cohorts,
        loading: false,
        error: "",
        data: payload,
        activeCategory
      }
    });
  } catch (error) {
    setResearchState({
      cohorts: {
        ...appState.research.cohorts,
        loading: false,
        error: error.message || "Failed to load cohort comparison.",
        data: appState.research.cohorts.data
      }
    });
  }
}

async function resetCohortFilters() {
  setResearchState({
    cohorts: {
      ...appState.research.cohorts,
      filters: {
        horizon: "63d",
        winnerThresholdPct: "50",
        loserMode: "below_winner_threshold",
        marketCapBucket: "all",
        floatBucket: "all",
        catalystType: "all",
        minCohortSize: "3"
      },
      activeCategory: "Overview"
    }
  });
  await loadCohortComparison();
}

function setCohortCategory(category) {
  setResearchState({
    cohorts: {
      ...appState.research.cohorts,
      activeCategory: category || "Overview"
    }
  });
}

function previewSelectedScanDashboard() {
  if (!appState.research.selectedScan) {
    return;
  }
  const stocks = (appState.research.observations || [])
    .map(observationToDashboardStock)
    .filter((stock) => stock.ticker)
    .sort((left, right) => {
      const leftRank = Number(left.rankInScan || Number.MAX_SAFE_INTEGER);
      const rightRank = Number(right.rankInScan || Number.MAX_SAFE_INTEGER);
      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }
      return Number(right.score.compositeScore || 0) - Number(left.score.compositeScore || 0);
    });

  appState.dashboardPreview = {
    active: true,
    scanId: appState.research.selectedScan.id,
    scanTimestamp: appState.research.selectedScan.timestamp,
    stocks
  };
  appState.selectedTicker = stocks[0]?.ticker || null;
  appState.view = "latest";
  renderApp();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function setTickerChartRange(range) {
  if (!["1m", "3m", "6m", "1y", "all"].includes(range)) {
    return;
  }
  setResearchState({ tickerChartRange: range });
}

function setTickerChartShowVolume(showVolume) {
  setResearchState({ tickerChartShowVolume: Boolean(showVolume) });
}

async function searchTickerTimeline(ticker) {
  const normalizedTicker = String(ticker || appState.research.tickerTimelineSearch || "").trim().toUpperCase();
  if (!normalizedTicker) {
    setResearchState({ tickerTimelineError: "Enter a ticker to load its timeline." });
    return;
  }

  setResearchState({
    tickerTimelineSearch: normalizedTicker,
    tickerTimelineLoading: true,
    tickerTimelineError: "",
    activeView: "ticker"
  });
  try {
    const payload = await window.dashboardApi.fetchTickerHistory(normalizedTicker);
    setResearchState({
      selectedTickerHistory: payload,
      tickerTimelineLoading: false,
      tickerTimelineError: ""
    });
  } catch (error) {
    setResearchState({
      tickerTimelineLoading: false,
      tickerTimelineError: error.message,
      selectedTickerHistory: null
    });
  }
}

function toggleScoreExplanation() {
  appState.scoreExplanationExpanded = !appState.scoreExplanationExpanded;
  window.dashboardUi.renderScoreExplanation(appState, {
    onToggleScoreExplanation: toggleScoreExplanation
  });
}

async function loadResearchScans() {
  setResearchState({ loading: true, error: "" });
  try {
    const [scanResult, dbStatusResult, observationResult] = await Promise.allSettled([
      window.dashboardApi.fetchScans(),
      window.dashboardApi.fetchDbStats(),
      window.dashboardApi.fetchResearchObservations(getResearchObservationQuery())
    ]);
    if (scanResult.status === "rejected" && dbStatusResult.status === "rejected") {
      throw scanResult.reason;
    }
    const payload = scanResult.status === "fulfilled" ? scanResult.value : { scans: [], summary: null };
    const dbStatus = dbStatusResult.status === "fulfilled" ? dbStatusResult.value : { stats: null };
    const observationPayload = observationResult.status === "fulfilled"
      ? observationResult.value
      : { observations: [], total: 0 };
    const selectedScanId = appState.research.selectedScanId || null;
    const partialErrors = [scanResult, dbStatusResult, observationResult]
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason?.message || "Research API request failed.");
    setResearchState({
      loading: false,
      scans: payload.scans || [],
      summary: payload.summary || null,
      dbStats: dbStatus.stats || null,
      allObservations: observationPayload.observations || [],
      observationTotal: observationPayload.total || 0,
      selectedScanId,
      error: partialErrors.join(" ")
    });
    if (selectedScanId && appState.research.activeView === "detail") {
      await selectResearchScan(selectedScanId);
    }
  } catch (error) {
    setResearchState({
      loading: false,
      error: error.message,
      scans: [],
      selectedScan: null,
      observations: [],
      allObservations: []
    });
  }
}

async function loadScoreExplanation() {
  try {
    const payload = await window.dashboardApi.fetchScoreExplanation();
    appState.scoreExplanation = payload.scoreExplanation || getFallbackScoreExplanation();
    window.dashboardUi.renderScoreExplanation(appState, {
      onToggleScoreExplanation: toggleScoreExplanation
    });
  } catch {
    appState.scoreExplanation = getFallbackScoreExplanation();
    window.dashboardUi.renderScoreExplanation(appState, {
      onToggleScoreExplanation: toggleScoreExplanation
    });
  }
}

async function selectResearchScan(scanId) {
  setResearchState({ selectedScanId: scanId, error: "" });
  try {
    const payload = await window.dashboardApi.fetchScanDetail(scanId);
    const observations = payload.observations || [];
    setResearchState({
      selectedScan: payload.scan,
      observations,
      selectedTickerHistory: null,
      tickerChartRange: appState.research.tickerChartRange || "3m",
      tickerChartShowVolume: Boolean(appState.research.tickerChartShowVolume),
      activeView: "detail"
    });
    const firstTicker = observations.find((row) => row.ticker)?.ticker;
    if (firstTicker) {
      try {
        const tickerPayload = await window.dashboardApi.fetchTickerHistory(firstTicker);
        if (appState.research.selectedScanId === scanId) {
          setResearchState({ selectedTickerHistory: tickerPayload });
        }
      } catch (error) {
        if (appState.research.selectedScanId === scanId) {
          setResearchState({ error: error.message });
        }
      }
    }
  } catch (error) {
    setResearchState({
      activeView: "history",
      selectedScanId: null,
      selectedScan: null,
      observations: [],
      error: error.message
    });
  }
}

async function selectResearchTicker(ticker) {
  setResearchState({ activeView: "ticker", tickerTimelineSearch: String(ticker || "").toUpperCase(), tickerTimelineLoading: true, tickerTimelineError: "" });
  try {
    const payload = await window.dashboardApi.fetchTickerHistory(ticker);
    setResearchState({ selectedTickerHistory: payload, tickerTimelineLoading: false, tickerTimelineError: "" });
  } catch (error) {
    setResearchState({ tickerTimelineLoading: false, tickerTimelineError: error.message });
  }
}

async function deleteResearchScan(scanId) {
  const confirmed = window.confirm(
    "Delete this historical scan report? This removes the scan and linked observations/outcomes/rejections from the research database only. It does not affect today’s live dashboard cache."
  );
  if (!confirmed) {
    return;
  }

  try {
    await window.dashboardApi.deleteScan(scanId);
    const deletingSelectedScan = appState.research.selectedScanId === scanId;
    setResearchState({
      selectedScanId: deletingSelectedScan ? null : appState.research.selectedScanId,
      selectedScan: deletingSelectedScan ? null : appState.research.selectedScan,
      observations: deletingSelectedScan ? [] : appState.research.observations,
      selectedTickerHistory: null,
      error: ""
    });
    await loadResearchScans();
  } catch (error) {
    setResearchState({ error: error.message });
  }
}

async function switchView(view) {
  appState.view = view;
  renderViewState();
  if (view === "research" && !appState.research.scans.length && !appState.research.loading) {
    await loadResearchScans();
  }
}

async function initApp() {
  document.getElementById("run-scan-button").addEventListener("click", handleRunScanClick);
  document.getElementById("latest-tab").addEventListener("click", () => switchView("latest"));
  document.getElementById("research-tab").addEventListener("click", () => switchView("research"));
  document.getElementById("refresh-research-button").addEventListener("click", loadResearchScans);

  try {
    const [results, scanStatus] = await Promise.all([
      window.dashboardApi.fetchLatestResults(),
      window.dashboardApi.fetchScanStatus()
    ]);
    appState.results = results;
    appState.selectedTicker = results.stocks[0]?.ticker || null;
    applyRemoteScanStatus(scanStatus);
    if (scanStatus.inProgress) {
      appState.scan.pollingTimerId = window.setInterval(pollForScanCompletion, SCAN_POLL_INTERVAL_MS);
    }
    renderApp();
    await loadScoreExplanation();
  } catch (error) {
    document.getElementById("last-updated").textContent = "No cached run yet";
    document.getElementById("stock-grid").innerHTML = `<div class="empty-state">${error.message}</div>`;
    safeRenderScanControls();
    renderViewState();
    await loadScoreExplanation();
  }
}

window.addEventListener("DOMContentLoaded", initApp);
