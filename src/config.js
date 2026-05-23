/**
 * This file centralizes all tunable thresholds, schedules, source settings, paths, and user-agent defaults so the stock-selection logic stays transparent and easy to adjust without hunting through the codebase.
 */

const path = require("path");
const dotenv = require("dotenv");

dotenv.config();

const ROOT_DIR = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(ROOT_DIR, "cache");
const RAW_CACHE_DIR = path.join(CACHE_DIR, "raw");
const RESULTS_DIR = path.join(ROOT_DIR, "results");
const LOGS_DIR = path.join(ROOT_DIR, "logs");
const DATA_DIR = path.join(ROOT_DIR, "data");
const DATABASE_PATH = process.env.DATABASE_PATH || path.join(DATA_DIR, "research.sqlite");

const APP_TIMEZONE = process.env.APP_TIMEZONE || "America/Chicago";
const PORT = Number(process.env.PORT || 3000);
const OPEN_BROWSER_ON_START = String(process.env.OPEN_BROWSER_ON_START || "true") === "true";
const MANUAL_SCAN_HTTP_TIMEOUT_MS = Number(process.env.MANUAL_SCAN_HTTP_TIMEOUT_MS || 110_000);
const EXTERNAL_FETCH_TIMEOUT_MS = Number(process.env.EXTERNAL_FETCH_TIMEOUT_MS || 20_000);
const ALPHA_VANTAGE_API_KEY = process.env.ALPHA_VANTAGE_API_KEY || "";

const REQUEST_USER_AGENT_BROWSER =
  process.env.REQUEST_USER_AGENT_BROWSER ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const SEC_USER_AGENT = process.env.SEC_USER_AGENT || "StockResearchApp/1.0 contact@example.com";

const SCHEDULE_CRON = "30 6 * * 1-5";

const MARKET_CAP_MIN = 275_000_000;
const MARKET_CAP_MAX = 3_500_000_000;
const VOLUME_SPIKE_MIN = 2.5;
const VOLUME_SPIKE_BONUS = 5.0;
const SECTOR_RELEVANCE_WEIGHT = 20;
const FIVE_DAY_GAIN_MIN_PCT = 12.5;
const FIVE_DAY_LOOKBACK_TRADING_DAYS = 5;
const THIRTY_DAY_AVG_LOOKBACK = 30;
const RECENCY_GATE_CALENDAR_DAYS = 26;
const EXHAUSTION_WARNING_DISTANCE_TO_52W_HIGH_PCT = 0.05;
const TOP_STOCK_COUNT = 15;
const SCAN_VERSION = "v1-longitudinal-baseline";
const RESEARCH_MARKET_CAP_MIN = 250_000_000;
const RESEARCH_MARKET_CAP_MAX = 4_000_000_000;
const RESEARCH_VOLUME_SPIKE_MIN = 2.0;
const RESEARCH_FIVE_DAY_GAIN_MIN_PCT = 10;
const RESEARCH_RECENCY_GATE_CALENDAR_DAYS = 30;
const RESEARCH_MIN_PRICE = 2;
const RESEARCH_MIN_AVG_DOLLAR_VOLUME = 1_000_000;
const RESEARCH_MIN_SUPPORTING_SIGNALS = 2;
const RESEARCH_NEAR_MISS_VOLUME_SPIKE_MIN = 1.6;
const RESEARCH_NEAR_MISS_FIVE_DAY_GAIN_MIN_PCT = 8;
const RESEARCH_NEAR_MISS_RECENCY_MAX_DAYS = 36;
const RESEARCH_DISTANCE_TO_52W_HIGH_MIN_PCT = 2;
const RESEARCH_DISTANCE_TO_52W_HIGH_MAX_PCT = 35;
const SPARKLINE_LOOKBACK_DAYS = 7;
const NORMALIZED_CHART_LOOKBACK_DAYS = 30;
const DETAIL_CHART_LOOKBACK_DAYS = 90;
const YAHOO_HISTORY_LOOKBACK_CALENDAR_DAYS = 120;
const FINVIZ_REFETCH_INTERVAL_CALENDAR_DAYS = 1;
const FINVIZ_DELAY_MIN_MS = 2_000;
const FINVIZ_DELAY_MAX_MS = 3_000;
const FINVIZ_PAGE_SIZE = 20;
const FINVIZ_MAX_PAGES = 10;
const YAHOO_DELAY_MS = 750;
const YAHOO_MAX_RETRIES = 1;
const YAHOO_RETRY_DELAY_MS = 1_000;
const SEC_DELAY_MS = 500;
const YAHOO_CANDIDATE_CONCURRENCY = 3;
const SEC_ENRICHMENT_CONCURRENCY = 2;
const ALPHA_VANTAGE_MAX_REQUESTS_PER_DAY = 25;
const ALPHA_VANTAGE_DELAY_MS = 15_000;
const ALPHA_MARKET_CAP_MATCH_TOLERANCE_RATIO = 0.2;
const SEC_RELEVANCE_RESULT_LIMIT = 5;
const SEC_FILING_FEATURE_TEXT_FETCH_LIMIT = Number(process.env.SEC_FILING_FEATURE_TEXT_FETCH_LIMIT || 3);
const SEC_RELEVANCE_START_DATE = "2024-01-01";
const SEC_RECENT_FORMS_LOOKBACK = 5;
const PIPELINE_RUN_NOTICE_MIN_RESULTS = 8;

const SCORE_WEIGHTS = {
  volumePrimaryMax: 25,
  volumeBonusMax: 10,
  sectorRelevanceMax: SECTOR_RELEVANCE_WEIGHT,
  momentumPrimaryMax: 24,
  momentumConsistencyMax: 6,
  freshnessMax: 20,
  filingMatchPerHit: 3,
  filingMatchCap: 9,
  filingRecentBonus: 1,
  confidenceAlphaMarketCap: 2,
  confidenceAlphaEarnings: 2,
  confidenceSectorAgreement: 1
};

const SECTOR_WHITELIST = [
  "semiconductors",
  "AI software",
  "data center infrastructure",
  "energy (AI/grid)",
  "electronic components",
  "printed circuit",
  "cooling systems",
  "power management"
];

const FINVIZ_BASE_URL = "https://finviz.com";
const ALPHA_VANTAGE_BASE_URL = "https://www.alphavantage.co";
const SEC_BASE_URL = "https://www.sec.gov";
const SEC_DATA_BASE_URL = "https://data.sec.gov";
const SEC_FULL_TEXT_BASE_URL = "https://efts.sec.gov/LATEST/search-index";
const YAHOO_QUOTE_BASE_URL = "https://finance.yahoo.com";

const FINVIZ_SCREENERS = [
  {
    name: "top-gainers",
    url: `${FINVIZ_BASE_URL}/screener.ashx?v=111&s=ta_topgainers&f=cap_smallover,geo_usa,sh_avgvol_o100,sh_price_o1`
  },
  {
    name: "unusual-volume",
    url: `${FINVIZ_BASE_URL}/screener.ashx?v=111&s=ta_unusualvolume&f=cap_smallover,geo_usa,sh_avgvol_o100,sh_price_o1`
  }
];

const SEC_RELEVANCE_TERMS = [
  "artificial intelligence",
  "AI",
  "\"data center\"",
  "semiconductor",
  "\"supply chain\"",
  "cooling",
  "\"power management\"",
  "\"printed circuit\"",
  "substrate"
];

module.exports = {
  ROOT_DIR,
  CACHE_DIR,
  RAW_CACHE_DIR,
  RESULTS_DIR,
  LOGS_DIR,
  DATA_DIR,
  DATABASE_PATH,
  PORT,
  APP_TIMEZONE,
  OPEN_BROWSER_ON_START,
  MANUAL_SCAN_HTTP_TIMEOUT_MS,
  EXTERNAL_FETCH_TIMEOUT_MS,
  ALPHA_VANTAGE_API_KEY,
  REQUEST_USER_AGENT_BROWSER,
  SEC_USER_AGENT,
  SCHEDULE_CRON,
  MARKET_CAP_MIN,
  MARKET_CAP_MAX,
  VOLUME_SPIKE_MIN,
  VOLUME_SPIKE_BONUS,
  SECTOR_RELEVANCE_WEIGHT,
  FIVE_DAY_GAIN_MIN_PCT,
  FIVE_DAY_LOOKBACK_TRADING_DAYS,
  THIRTY_DAY_AVG_LOOKBACK,
  RECENCY_GATE_CALENDAR_DAYS,
  EXHAUSTION_WARNING_DISTANCE_TO_52W_HIGH_PCT,
  TOP_STOCK_COUNT,
  SCAN_VERSION,
  RESEARCH_MARKET_CAP_MIN,
  RESEARCH_MARKET_CAP_MAX,
  RESEARCH_VOLUME_SPIKE_MIN,
  RESEARCH_FIVE_DAY_GAIN_MIN_PCT,
  RESEARCH_RECENCY_GATE_CALENDAR_DAYS,
  RESEARCH_MIN_PRICE,
  RESEARCH_MIN_AVG_DOLLAR_VOLUME,
  RESEARCH_MIN_SUPPORTING_SIGNALS,
  RESEARCH_NEAR_MISS_VOLUME_SPIKE_MIN,
  RESEARCH_NEAR_MISS_FIVE_DAY_GAIN_MIN_PCT,
  RESEARCH_NEAR_MISS_RECENCY_MAX_DAYS,
  RESEARCH_DISTANCE_TO_52W_HIGH_MIN_PCT,
  RESEARCH_DISTANCE_TO_52W_HIGH_MAX_PCT,
  SPARKLINE_LOOKBACK_DAYS,
  NORMALIZED_CHART_LOOKBACK_DAYS,
  DETAIL_CHART_LOOKBACK_DAYS,
  YAHOO_HISTORY_LOOKBACK_CALENDAR_DAYS,
  FINVIZ_REFETCH_INTERVAL_CALENDAR_DAYS,
  FINVIZ_DELAY_MIN_MS,
  FINVIZ_DELAY_MAX_MS,
  FINVIZ_PAGE_SIZE,
  FINVIZ_MAX_PAGES,
  YAHOO_DELAY_MS,
  YAHOO_MAX_RETRIES,
  YAHOO_RETRY_DELAY_MS,
  SEC_DELAY_MS,
  YAHOO_CANDIDATE_CONCURRENCY,
  SEC_ENRICHMENT_CONCURRENCY,
  ALPHA_VANTAGE_MAX_REQUESTS_PER_DAY,
  ALPHA_VANTAGE_DELAY_MS,
  ALPHA_MARKET_CAP_MATCH_TOLERANCE_RATIO,
  SEC_RELEVANCE_RESULT_LIMIT,
  SEC_FILING_FEATURE_TEXT_FETCH_LIMIT,
  SEC_RELEVANCE_START_DATE,
  SEC_RECENT_FORMS_LOOKBACK,
  PIPELINE_RUN_NOTICE_MIN_RESULTS,
  SCORE_WEIGHTS,
  SECTOR_WHITELIST,
  FINVIZ_BASE_URL,
  ALPHA_VANTAGE_BASE_URL,
  SEC_BASE_URL,
  SEC_DATA_BASE_URL,
  SEC_FULL_TEXT_BASE_URL,
  YAHOO_QUOTE_BASE_URL,
  FINVIZ_SCREENERS,
  SEC_RELEVANCE_TERMS
};
