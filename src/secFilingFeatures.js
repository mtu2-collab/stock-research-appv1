/**
 * Builds lightweight SEC filing feature rows from existing relevance-search hits and optional filing text.
 * This is intentionally deterministic and shallow: no 10-Q parser, no ML, and no full filing body persistence.
 */

const { createHash } = require("crypto");
const { SEC_BASE_URL } = require("./config");
const { roundTo } = require("./utils/math");

const KEYWORD_GROUPS = Object.freeze({
  ai_mentions: [
    "artificial intelligence",
    " ai ",
    "ai-enabled",
    "ai enabled",
    "machine learning",
    "accelerated computing"
  ],
  data_center_mentions: [
    "data center",
    "data centers",
    "datacenter",
    "hyperscale",
    "cloud infrastructure"
  ],
  backlog_mentions: [
    "backlog",
    "bookings",
    "book-to-bill",
    "order book"
  ],
  customer_mentions: [
    "customer",
    "customers",
    "design win",
    "supply agreement",
    "purchase order"
  ],
  demand_acceleration_mentions: [
    "strong demand",
    "accelerating demand",
    "demand acceleration",
    "increased demand",
    "robust demand",
    "record demand"
  ],
  supply_constraint_mentions: [
    "supply constraint",
    "supply constraints",
    "supply shortage",
    "component shortage",
    "capacity constrained",
    "lead times"
  ],
  capacity_expansion_mentions: [
    "capacity expansion",
    "expand production capacity",
    "expanding production capacity",
    "expanded production capacity",
    "expanding manufacturing capacity",
    "new facility",
    "manufacturing expansion",
    "capex plan",
    "capital expenditure plan",
    "data center capacity",
    "production ramp",
    "capacity ramp",
    "new production line"
  ],
  dilution_mentions: [
    "atm program",
    "at-the-market offering",
    "shelf registration",
    "registered direct offering",
    "public offering",
    "warrants",
    "convertible notes",
    "convertible debt",
    "may issue shares",
    "equity financing"
  ],
  going_concern_mentions: [
    "going concern",
    "substantial doubt",
    "continue as a going concern"
  ]
});

const OPTIMISM_TERMS = [
  "strong demand",
  "record backlog",
  "increased guidance",
  "customer expansion",
  "visibility",
  "accelerating demand",
  "backlog growth",
  "capacity expansion"
];

const CAUTION_TERMS = [
  "risk factor",
  "supply constraint",
  "supply shortage",
  "going concern",
  "substantial doubt",
  "shelf registration",
  "convertible debt",
  "public offering"
];

const MANAGEMENT_CONFIDENCE_TERMS = [
  "strong demand",
  "record backlog",
  "increased guidance",
  "customer expansion",
  "visibility",
  "confident",
  "momentum"
];

function stableHash(value, length = 32) {
  return createHash("sha256").update(String(value || "")).digest("hex").slice(0, length);
}

function normalizeText(value) {
  return String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function getHitSource(hit = {}) {
  return hit._source || hit.source || hit;
}

function firstArrayValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

function normalizeCik(value) {
  const cik = String(firstArrayValue(value) || "").replace(/\D/g, "");
  return cik || null;
}

function normalizeAccession(value) {
  const accession = String(value || "").trim();
  return accession || null;
}

function accessionNoDashes(accession) {
  return String(accession || "").replace(/-/g, "");
}

function filenameFromHit(hit = {}, source = getHitSource(hit)) {
  const candidates = [
    source.file_name,
    source.filename,
    source.document,
    source.primaryDocument,
    source.primary_document,
    source.file,
    typeof hit._id === "string" && hit._id.includes(":") ? hit._id.split(":").pop() : null
  ];
  return candidates.map((value) => String(value || "").trim()).find(Boolean) || null;
}

function buildFilingUrl({ cik, accessionNumber, filename, hit, source }) {
  if (cik && accessionNumber && filename) {
    return `${SEC_BASE_URL}/Archives/edgar/data/${Number(cik)}/${accessionNoDashes(accessionNumber)}/${filename}`;
  }

  const fallback = [
    source.file_link,
    source.link,
    source.url,
    source.filing_url,
    source.filingUrl,
    hit.url,
    hit.link
  ].map((value) => String(value || "").trim()).find(Boolean);

  if (!fallback) {
    return null;
  }
  return fallback.startsWith("http") ? fallback : `${SEC_BASE_URL}${fallback.startsWith("/") ? "" : "/"}${fallback}`;
}

function extractSecHitMetadata(hit = {}) {
  const source = getHitSource(hit);
  const accessionNumber = normalizeAccession(
    source.adsh ||
    source.accession_number ||
    source.accessionNumber ||
    (typeof hit._id === "string" && hit._id.includes(":") ? hit._id.split(":")[0] : null)
  );
  const cik = normalizeCik(source.ciks || source.cik || source.centralIndexKey);
  const filename = filenameFromHit(hit, source);
  const filingUrl = buildFilingUrl({ cik, accessionNumber, filename, hit, source });
  const filingId = accessionNumber ||
    (cik && filename ? `${cik}:${filename}` : null) ||
    (hit._id ? String(hit._id) : null) ||
    `filing_${stableHash(JSON.stringify({ source, hitId: hit._id || null }))}`;

  return {
    source,
    cik,
    filename,
    filing_id: filingId,
    filing_date: source.file_date || source.filing_date || source.filedAt || source.filed_at || null,
    filing_type: source.form || source.file_type || firstArrayValue(source.root_forms) || null,
    accession_number: accessionNumber,
    filing_url: filingUrl
  };
}

function countOccurrences(text, phrase) {
  const normalizedPhrase = normalizeText(phrase).trim();
  if (!normalizedPhrase) {
    return 0;
  }
  const escaped = normalizedPhrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "g");
  return [...text.matchAll(pattern)].length;
}

function collectMatches(text) {
  const matched = {};
  const counts = {};
  Object.entries(KEYWORD_GROUPS).forEach(([field, terms]) => {
    const termsWithCounts = terms
      .map((term) => ({ term, count: countOccurrences(text, term) }))
      .filter((item) => item.count > 0);
    counts[field] = termsWithCounts.reduce((total, item) => total + item.count, 0);
    if (termsWithCounts.length) {
      matched[field] = termsWithCounts;
    }
  });
  return { counts, matched };
}

function hasAny(text, terms) {
  return terms.some((term) => countOccurrences(text, term) > 0);
}

function hasNear(text, leftTerms, rightTerms, windowSize = 80) {
  return leftTerms.some((left) => {
    const leftPhrase = normalizeText(left);
    let index = text.indexOf(leftPhrase);
    while (index !== -1) {
      const windowText = text.slice(Math.max(0, index - windowSize), index + leftPhrase.length + windowSize);
      if (rightTerms.some((right) => windowText.includes(normalizeText(right)))) {
        return true;
      }
      index = text.indexOf(leftPhrase, index + leftPhrase.length);
    }
    return false;
  });
}

function firstMatchedExcerpt(text, matched) {
  const firstTerm = Object.values(matched)
    .flat()
    .map((item) => item.term)
    .find(Boolean);
  if (!firstTerm) {
    return null;
  }
  const term = normalizeText(firstTerm);
  const index = text.indexOf(term);
  if (index === -1) {
    return null;
  }
  const start = Math.max(0, index - 120);
  const end = Math.min(text.length, index + term.length + 180);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function boundedScore(value, max) {
  return Math.min(max, roundTo(Number(value || 0), 2));
}

function buildFeatureValues(filingText) {
  const text = normalizeText(filingText);
  if (!text) {
    return {
      counts: {},
      matched: {},
      matched_excerpt: null,
      scores: {},
      flags: {}
    };
  }

  const { counts, matched } = collectMatches(text);
  const aiRevenueLanguage = hasNear(
    text,
    ["artificial intelligence", " ai ", "ai-enabled", "machine learning"],
    ["revenue", "sales", "commercial", "customer", "customers", "business"]
  );
  const namedCustomerLanguage = hasNear(
    text,
    ["customer", "customers", "design win", "supply agreement"],
    ["named", "major", "leading", "strategic", "hyperscale", "fortune", "tier 1"]
  );
  const backlogGrowthLanguage = hasNear(
    text,
    ["backlog", "bookings", "order book"],
    ["growth", "increase", "increased", "record", "acceleration", "expanded"]
  );
  const newRiskFactor = hasNear(
    text,
    ["risk factor", "risk factors"],
    ["new", "updated", "additional", "material"]
  );

  const financingRiskScore = boundedScore(
    (counts.dilution_mentions || 0) * 1.5 + (counts.going_concern_mentions || 0) * 3,
    10
  );
  const optimismScore = boundedScore(
    (counts.demand_acceleration_mentions || 0) * 1.5 +
    (counts.backlog_mentions || 0) +
    (counts.capacity_expansion_mentions || 0) +
    (aiRevenueLanguage ? 2 : 0) +
    (namedCustomerLanguage ? 1.5 : 0) +
    (backlogGrowthLanguage ? 1.5 : 0),
    10
  );
  const cautionScore = boundedScore(
    (counts.supply_constraint_mentions || 0) * 1.5 +
    (counts.dilution_mentions || 0) +
    (counts.going_concern_mentions || 0) * 2 +
    (hasAny(text, CAUTION_TERMS) ? 1 : 0),
    10
  );
  const managementConfidenceScore = boundedScore(
    MANAGEMENT_CONFIDENCE_TERMS.reduce((total, term) => total + countOccurrences(text, term), 0) +
    (aiRevenueLanguage ? 1 : 0),
    10
  );

  return {
    counts,
    matched,
    matched_excerpt: firstMatchedExcerpt(text, matched),
    scores: {
      financing_risk_score: financingRiskScore,
      optimism_score: optimismScore || boundedScore(OPTIMISM_TERMS.reduce((total, term) => total + countOccurrences(text, term), 0), 10),
      caution_score: cautionScore,
      management_confidence_score: managementConfidenceScore
    },
    flags: {
      new_risk_factor_flag: newRiskFactor ? 1 : 0,
      ai_revenue_language_flag: aiRevenueLanguage ? 1 : 0,
      named_customer_language_flag: namedCustomerLanguage ? 1 : 0,
      backlog_growth_language_flag: backlogGrowthLanguage ? 1 : 0
    }
  };
}

function buildFilingFeatureId(stockObservationId, filingId) {
  return `filefeat_${stableHash(`${stockObservationId || ""}|${filingId || ""}`)}`;
}

function buildSecFilingFeatureRow({
  stock = {},
  observation = {},
  scanId = null,
  hit = {},
  filingText = null,
  fetchError = null,
  matchedTerms = [],
  featureValueBuilder = buildFeatureValues
} = {}) {
  const ticker = String(stock.ticker || observation.ticker || "").trim().toUpperCase();
  if (!ticker) {
    return null;
  }

  const metadata = extractSecHitMetadata(hit);
  const stockObservationId = String(observation.id ?? stock.stock_observation_id ?? stock.stockObservationId ?? "");
  let extractionStatus = metadata.filing_url
    ? fetchError
      ? "text_fetch_failed"
      : filingText
        ? "text_fetched"
        : "metadata_only"
    : "url_unavailable";
  let parseError = null;
  let featureValues = { counts: {}, matched: {}, matched_excerpt: null, scores: {}, flags: {} };

  if (extractionStatus === "text_fetched") {
    try {
      featureValues = featureValueBuilder(filingText);
    } catch (error) {
      extractionStatus = "parse_failed";
      parseError = error;
    }
  }

  const rawJson = {
    secHit: {
      id: hit._id || null,
      index: hit._index || null,
      score: hit._score ?? null,
      source: metadata.source
    },
    cik: metadata.cik,
    filename: metadata.filename,
    accessionNumber: metadata.accession_number,
    filingUrl: metadata.filing_url,
    matchedTerms,
    extractionStatus,
    extraction_status: extractionStatus,
    fetchError: fetchError ? String(fetchError.message || fetchError).slice(0, 500) : null,
    parseError: parseError ? String(parseError.message || parseError).slice(0, 500) : null
  };

  return {
    filing_feature_id: buildFilingFeatureId(stockObservationId, metadata.filing_id),
    filing_id: metadata.filing_id,
    stock_observation_id: stockObservationId || null,
    scan_id: scanId ?? observation.scan_id ?? null,
    stock_id: stock.stock_id ?? stock.stockId ?? null,
    ticker,
    filing_date: metadata.filing_date,
    filing_type: metadata.filing_type,
    accession_number: metadata.accession_number,
    filing_url: metadata.filing_url,
    ai_mentions: featureValues.counts.ai_mentions ?? null,
    data_center_mentions: featureValues.counts.data_center_mentions ?? null,
    backlog_mentions: featureValues.counts.backlog_mentions ?? null,
    customer_mentions: featureValues.counts.customer_mentions ?? null,
    demand_acceleration_mentions: featureValues.counts.demand_acceleration_mentions ?? null,
    supply_constraint_mentions: featureValues.counts.supply_constraint_mentions ?? null,
    capacity_expansion_mentions: featureValues.counts.capacity_expansion_mentions ?? null,
    dilution_mentions: featureValues.counts.dilution_mentions ?? null,
    going_concern_mentions: featureValues.counts.going_concern_mentions ?? null,
    financing_risk_score: featureValues.scores.financing_risk_score ?? null,
    optimism_score: featureValues.scores.optimism_score ?? null,
    caution_score: featureValues.scores.caution_score ?? null,
    management_confidence_score: featureValues.scores.management_confidence_score ?? null,
    new_risk_factor_flag: featureValues.flags.new_risk_factor_flag ?? null,
    ai_revenue_language_flag: featureValues.flags.ai_revenue_language_flag ?? null,
    named_customer_language_flag: featureValues.flags.named_customer_language_flag ?? null,
    backlog_growth_language_flag: featureValues.flags.backlog_growth_language_flag ?? null,
    matched_keywords_json: Object.keys(featureValues.matched).length ? featureValues.matched : null,
    matched_excerpt: featureValues.matched_excerpt,
    raw_json: rawJson,
    extraction_status: extractionStatus,
    created_at: new Date().toISOString(),
    matched_keywords: Object.keys(featureValues.matched).length ? JSON.stringify(featureValues.matched) : null,
    matched_sentence: featureValues.matched_excerpt
  };
}

function buildSecFilingFeatureRows({
  stock = {},
  observation = {},
  scanId = null
} = {}) {
  const hits = Array.isArray(stock.secFilingFeatureSources)
    ? stock.secFilingFeatureSources
    : Array.isArray(stock.secHits)
      ? stock.secHits.map((hit) => ({ hit }))
      : [];

  return hits
    .map((entry) => buildSecFilingFeatureRow({
      stock,
      observation,
      scanId,
      hit: entry.hit || entry,
      filingText: entry.filingText || null,
      fetchError: entry.fetchError || null,
      matchedTerms: Array.isArray(stock.secMatchedTerms) ? stock.secMatchedTerms : []
    }))
    .filter(Boolean);
}

module.exports = {
  KEYWORD_GROUPS,
  buildFeatureValues,
  buildFilingFeatureId,
  buildSecFilingFeatureRow,
  buildSecFilingFeatureRows,
  extractSecHitMetadata,
  normalizeText
};
