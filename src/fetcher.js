/**
 * This file implements the source-specific fetch adapters for Finviz, Yahoo Finance, Alpha Vantage, and SEC EDGAR so each external dependency has one clear async entrypoint, explicit rate limiting, and raw-payload caching.
 */

const cheerio = require("cheerio");
const YahooFinance = require("yahoo-finance2").default;
const {
  APP_TIMEZONE,
  REQUEST_USER_AGENT_BROWSER,
  SEC_USER_AGENT,
  FINVIZ_SCREENERS,
  FINVIZ_PAGE_SIZE,
  FINVIZ_MAX_PAGES,
  FINVIZ_DELAY_MIN_MS,
  FINVIZ_DELAY_MAX_MS,
  YAHOO_DELAY_MS,
  YAHOO_MAX_RETRIES,
  YAHOO_RETRY_DELAY_MS,
  YAHOO_HISTORY_LOOKBACK_CALENDAR_DAYS,
  EXTERNAL_FETCH_TIMEOUT_MS,
  SEC_DELAY_MS,
  ALPHA_VANTAGE_DELAY_MS,
  ALPHA_VANTAGE_BASE_URL,
  SEC_DATA_BASE_URL,
  SEC_FULL_TEXT_BASE_URL,
  SEC_RELEVANCE_START_DATE
} = require("./config");
const { loadUniverseCache, saveUniverseCache, writeRawResponse } = require("./cacheStore");
const { logInfo, logError } = require("./logger");
const { formatDateKey, isFreshForDateKey, sortByDateAscending } = require("./utils/dates");
const { delay, delayRandom } = require("./utils/delay");
const { parseNumberString, parsePercentString } = require("./utils/format");
const { normalizeSectorLabel } = require("./sectorMap");

function classifyFetchFailure(error) {
  if (error?.name === "AbortError" || error?.name === "TimeoutError") {
    return "timeout";
  }

  if (error instanceof SyntaxError) {
    return "parse";
  }

  if (error?.message?.includes("status ")) {
    return "http";
  }

  return "network";
}

function buildRequestContext(context = {}) {
  return {
    provider: context.provider || "unknown",
    source: context.source || context.url || "unknown",
    url: context.url || null,
    runId: context.runId || null,
    recoverable: context.recoverable !== false,
    timeoutMs: context.timeoutMs || EXTERNAL_FETCH_TIMEOUT_MS
  };
}

async function logExternalFetchStart(context) {
  await logInfo("External fetch started.", context);
}

async function logExternalFetchSuccess(context, extra = {}) {
  await logInfo("External fetch succeeded.", {
    ...context,
    ...extra
  });
}

async function logExternalFetchFailure(context, error) {
  await logError("External fetch failed.", error, {
    ...context,
    failureType: classifyFetchFailure(error),
    pipelineWillExit: !context.recoverable
  });
}

async function fetchWithDiagnostics(url, headers, context, parser) {
  const requestContext = buildRequestContext({ ...context, url });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), requestContext.timeoutMs);

  try {
    await logExternalFetchStart(requestContext);
    const response = await fetch(url, {
      headers,
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`Request failed with status ${response.status} for ${url}`);
    }

    const payload = await parser(response);
    await logExternalFetchSuccess(requestContext, { status: response.status });
    return payload;
  } catch (error) {
    await logExternalFetchFailure(requestContext, error);
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchText(url, headers, context = {}) {
  return fetchWithDiagnostics(url, headers, context, (response) => response.text());
}

async function fetchJson(url, headers, context = {}) {
  return fetchWithDiagnostics(url, headers, context, (response) => response.json());
}

async function runYahooRequest({ symbol, source, runId, recoverable = true }, executor) {
  const context = buildRequestContext({
    provider: "yahoo",
    source,
    runId,
    recoverable,
    url: `yahoo-finance2:${symbol}:${source}`
  });

  try {
    await logExternalFetchStart(context);
    const payload = await withYahooRetry(executor);
    await logExternalFetchSuccess(context);
    return payload;
  } catch (error) {
    await logExternalFetchFailure(context, error);
    throw error;
  }
}

function getBrowserHeaders() {
  return {
    "user-agent": REQUEST_USER_AGENT_BROWSER,
    accept: "text/html,application/json;q=0.9,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9"
  };
}

function getSecHeaders() {
  return {
    "user-agent": SEC_USER_AGENT,
    accept: "application/json,text/html;q=0.9,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9"
  };
}

function createYahooFinanceClient() {
  return new YahooFinance({
    fetchOptions: {
      headers: getBrowserHeaders()
    },
    validation: {
      logErrors: false
    },
    suppressNotices: ["yahooSurvey", "ripHistorical"]
  });
}

let yahooFinance = createYahooFinanceClient();

function shouldRetryYahooRequest(error) {
  const message = error?.message || "";
  return message.includes("Invalid Crumb");
}

async function withYahooRetry(executor) {
  for (let attempt = 0; attempt <= YAHOO_MAX_RETRIES; attempt += 1) {
    try {
      return await executor();
    } catch (error) {
      if (!shouldRetryYahooRequest(error) || attempt >= YAHOO_MAX_RETRIES) {
        throw error;
      }

      yahooFinance = createYahooFinanceClient();
      await delay(YAHOO_RETRY_DELAY_MS);
    }
  }

  throw new Error("Yahoo request retry loop exited unexpectedly.");
}

function extractFinvizRows(html) {
  const $ = cheerio.load(html);
  const styledRows = $("tr.styled-row").toArray();

  if (!styledRows.length) {
    return [];
  }

  return styledRows
    .map((rowNode) => {
      const cells = $(rowNode)
        .find("td")
        .toArray()
        .map((cellNode) => $(cellNode).text().trim());

      if (cells.length < 11) {
        return null;
      }

      return {
        ticker: cells[1].toUpperCase(),
        companyName: cells[2],
        sector: cells[3] || "",
        industry: cells[4] || "",
        marketCapText: cells[6] || "",
        priceText: cells[8] || "",
        changeText: cells[9] || "",
        volumeText: cells[10] || "",
        avgVolumeText: "",
        relVolumeText: "",
        raw: {
          No: cells[0],
          Ticker: cells[1],
          Company: cells[2],
          Sector: cells[3],
          Industry: cells[4],
          Country: cells[5],
          "Market Cap": cells[6],
          "P/E": cells[7],
          Price: cells[8],
          Change: cells[9],
          Volume: cells[10]
        }
      };
    })
    .filter(Boolean);
}

async function fetchFinvizUniverse({ runId, logInfo, logError, forceRefresh = false }) {
  const dateKey = formatDateKey(new Date(), APP_TIMEZONE);
  const cachedUniverse = await loadUniverseCache();

  if (
    !forceRefresh &&
    cachedUniverse &&
    cachedUniverse.stocks?.length &&
    isFreshForDateKey(cachedUniverse.dateKey, dateKey)
  ) {
    await logInfo("Using cached Finviz universe for today.", {
      dateKey,
      cachedTickers: cachedUniverse.stocks.length
    });
    return {
      ...cachedUniverse,
      source: "cache"
    };
  }

  const tickerMap = new Map();

  try {
    for (const screener of FINVIZ_SCREENERS) {
      for (let pageIndex = 0; pageIndex < FINVIZ_MAX_PAGES; pageIndex += 1) {
        const rowOffset = pageIndex * FINVIZ_PAGE_SIZE + 1;
        const pageUrl = `${screener.url}&r=${rowOffset}`;

        await logInfo("Fetching Finviz screener page.", {
          screener: screener.name,
          pageIndex: pageIndex + 1,
          rowOffset
        });
        const html = await fetchText(pageUrl, getBrowserHeaders(), {
          provider: "finviz",
          source: `${screener.name}-page-${pageIndex + 1}`,
          runId,
          recoverable: Boolean(cachedUniverse?.stocks?.length)
        });
        const rows = extractFinvizRows(html);
        await writeRawResponse({
          source: "finviz",
          name: `${screener.name}-page-${pageIndex + 1}`,
          payload: { url: pageUrl, html },
          runId
        });

        if (!rows.length) {
          break;
        }

        rows.forEach((row) => {
          tickerMap.set(row.ticker, row);
        });

        if (rows.length < FINVIZ_PAGE_SIZE) {
          break;
        }

        const delayedBy = await delayRandom(FINVIZ_DELAY_MIN_MS, FINVIZ_DELAY_MAX_MS);
        await logInfo("Applied Finviz courtesy delay before next page.", { delayedBy });
      }
    }
  } catch (error) {
    await logError("Finviz universe refresh failed; checking for stale cached universe.", error);
    if (cachedUniverse?.stocks?.length) {
      return {
        ...cachedUniverse,
        source: "stale-cache"
      };
    }
    throw error;
  }

  const stocks = [...tickerMap.values()].map((row) => ({
    ...row,
    finvizMarketCap: parseNumberString(row.marketCapText),
    finvizPrice: parseNumberString(row.priceText),
    finvizChangePct: parsePercentString(row.changeText),
    finvizVolume: parseNumberString(row.volumeText),
    finvizAvgVolume: parseNumberString(row.avgVolumeText),
    finvizRelVolume: parseNumberString(row.relVolumeText),
    finvizSectorHint: normalizeSectorLabel({
      sector: row.sector,
      industry: row.industry,
      companyName: row.companyName
    })
  }));

  const payload = {
    dateKey,
    fetchedAt: new Date().toISOString(),
    stocks
  };

  await saveUniverseCache(payload);
  await logInfo("Saved refreshed Finviz universe cache.", { dateKey, stocks: stocks.length });

  return {
    ...payload,
    source: "finviz"
  };
}

async function fetchYahooQuote(symbol, { runId }) {
  const quote = await runYahooRequest(
    { symbol, source: "quote", runId },
    () => yahooFinance.quote(symbol)
  );
  await writeRawResponse({
    source: "yahoo",
    name: `${symbol}-quote`,
    payload: quote,
    runId
  });
  await delay(YAHOO_DELAY_MS);
  return quote;
}

async function fetchYahooQuoteSummary(symbol, { runId }) {
  const quoteSummary = await runYahooRequest(
    { symbol, source: "quote-summary", runId },
    () =>
      yahooFinance.quoteSummary(symbol, {
        modules: ["price", "summaryDetail", "assetProfile", "defaultKeyStatistics"]
      })
  );
  await writeRawResponse({
    source: "yahoo",
    name: `${symbol}-quote-summary`,
    payload: quoteSummary,
    runId
  });
  await delay(YAHOO_DELAY_MS);
  return quoteSummary;
}

async function fetchYahooHistoryBetween(symbol, { period1, period2, runId }) {
  const historyRows = await runYahooRequest(
    { symbol, source: "historical", runId },
    () =>
      yahooFinance.historical(symbol, {
        period1,
        period2,
        interval: "1d"
      })
  );
  await writeRawResponse({
    source: "yahoo",
    name: `${symbol}-history`,
    payload: historyRows,
    runId
  });
  await delay(YAHOO_DELAY_MS);
  const normalizedRows = Array.isArray(historyRows)
    ? historyRows
    : Array.isArray(historyRows?.quotes)
      ? historyRows.quotes
      : [];

  return sortByDateAscending(
    normalizedRows
      .filter((row) =>
        [row.open, row.high, row.low, row.close, row.volume].every((value) => Number.isFinite(Number(value)))
      )
      .map((row) => ({
        date: new Date(row.date).toISOString(),
        open: Number(row.open),
        high: Number(row.high),
        low: Number(row.low),
        close: Number(row.close),
        adjClose: Number.isFinite(Number(row.adjClose ?? row.adjclose ?? row.adjustedClose))
          ? Number(row.adjClose ?? row.adjclose ?? row.adjustedClose)
          : null,
        volume: Number(row.volume)
      }))
  );
}

async function fetchYahooHistory(symbol, { runId }) {
  const period1 = new Date(Date.now() - YAHOO_HISTORY_LOOKBACK_CALENDAR_DAYS * 86_400_000).toISOString();
  const period2 = new Date().toISOString();
  return fetchYahooHistoryBetween(symbol, { period1, period2, runId });
}

async function fetchAlphaFundamentals(symbol, apiKey, { runId }) {
  const url = `${ALPHA_VANTAGE_BASE_URL}/query?function=OVERVIEW&symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`;
  const payload = await fetchJson(url, getBrowserHeaders(), {
    provider: "alpha-vantage",
    source: `${symbol}-overview`,
    runId,
    recoverable: true
  });
  await writeRawResponse({
    source: "alpha-vantage",
    name: `${symbol}-overview`,
    payload,
    runId
  });
  await delay(ALPHA_VANTAGE_DELAY_MS);
  return payload;
}

async function fetchAlphaEarnings(symbol, apiKey, { runId }) {
  const url = `${ALPHA_VANTAGE_BASE_URL}/query?function=EARNINGS&symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`;
  const payload = await fetchJson(url, getBrowserHeaders(), {
    provider: "alpha-vantage",
    source: `${symbol}-earnings`,
    runId,
    recoverable: true
  });
  await writeRawResponse({
    source: "alpha-vantage",
    name: `${symbol}-earnings`,
    payload,
    runId
  });
  await delay(ALPHA_VANTAGE_DELAY_MS);
  return payload;
}

async function fetchSecCompanyTickers({ runId }) {
  const url = `${SEC_DATA_BASE_URL.replace("data.", "")}/files/company_tickers_exchange.json`;
  const payload = await fetchJson(url, getSecHeaders(), {
    provider: "sec",
    source: "company-tickers-exchange",
    runId,
    recoverable: true
  });
  await writeRawResponse({
    source: "sec",
    name: "company-tickers-exchange",
    payload,
    runId
  });
  await delay(SEC_DELAY_MS);
  return payload;
}

async function fetchSecSubmissions(cik, { runId }) {
  const normalizedCik = String(cik).padStart(10, "0");
  const url = `${SEC_DATA_BASE_URL}/submissions/CIK${normalizedCik}.json`;
  const payload = await fetchJson(url, getSecHeaders(), {
    provider: "sec",
    source: `${normalizedCik}-submissions`,
    runId,
    recoverable: true
  });
  await writeRawResponse({
    source: "sec",
    name: `${normalizedCik}-submissions`,
    payload,
    runId
  });
  await delay(SEC_DELAY_MS);
  return payload;
}

async function fetchSecFilingsRelevance(symbol, companyName, searchTerms, { runId }) {
  const query = `${symbol} (${searchTerms.join(" OR ")})`;
  const url = `${SEC_FULL_TEXT_BASE_URL}?q=${encodeURIComponent(query)}&dateRange=all&category=custom&forms=8-K%2C10-Q%2C10-K&startdt=${SEC_RELEVANCE_START_DATE}`;
  const payload = await fetchJson(url, getSecHeaders(), {
    provider: "sec",
    source: `${symbol}-full-text-search`,
    runId,
    recoverable: true
  });
  await writeRawResponse({
    source: "sec",
    name: `${symbol}-full-text-search`,
    payload,
    runId
  });
  await delay(SEC_DELAY_MS);

  const hits = Array.isArray(payload?.hits?.hits) ? payload.hits.hits : [];
  const matchedTerms = searchTerms.filter((term) => JSON.stringify(payload).toLowerCase().includes(term.toLowerCase().replace(/"/g, "")));

  return {
    symbol,
    companyName,
    url,
    hits,
    matchedTerms,
    hitCount: hits.length
  };
}

async function fetchSecFilingText(url, { runId, name = "filing-text" } = {}) {
  const text = await fetchText(url, getSecHeaders(), {
    provider: "sec",
    source: name,
    runId,
    recoverable: true
  });
  await writeRawResponse({
    source: "sec",
    name,
    payload: { url, text },
    runId
  });
  await delay(SEC_DELAY_MS);
  return text;
}

module.exports = {
  fetchFinvizUniverse,
  fetchYahooQuote,
  fetchYahooQuoteSummary,
  fetchYahooHistory,
  fetchYahooHistoryBetween,
  fetchAlphaFundamentals,
  fetchAlphaEarnings,
  fetchSecCompanyTickers,
  fetchSecSubmissions,
  fetchSecFilingsRelevance,
  fetchSecFilingText
};
