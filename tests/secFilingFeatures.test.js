/**
 * Verifies SEC filing feature extraction stays deterministic, shallow, and conservative.
 */

const assert = require("node:assert/strict");
const {
  buildFilingFeatureId,
  buildSecFilingFeatureRow,
  buildSecFilingFeatureRows,
  extractSecHitMetadata
} = require("../src/secFilingFeatures");

function buildHit(overrides = {}) {
  return {
    _id: "0001234567-26-000010:example-20260501.htm",
    _score: 12,
    _source: {
      ciks: ["0001234567"],
      adsh: "0001234567-26-000010",
      form: "10-Q",
      file_date: "2026-05-02",
      ...overrides
    }
  };
}

function run() {
  const hit = buildHit();
  const metadata = extractSecHitMetadata(hit);
  assert.equal(metadata.filing_id, "0001234567-26-000010");
  assert.equal(
    metadata.filing_url,
    "https://www.sec.gov/Archives/edgar/data/1234567/000123456726000010/example-20260501.htm"
  );

  const row = buildSecFilingFeatureRow({
    stock: {
      ticker: "test",
      secMatchedTerms: ["artificial intelligence", "data center"]
    },
    observation: {
      id: 42,
      scan_id: 7,
      ticker: "TEST"
    },
    scanId: 7,
    hit,
    filingText: `
      Our artificial intelligence revenue increased with commercial customer deployments.
      Strong demand and record backlog growth improved visibility.
      We began a manufacturing expansion and production ramp for data center capacity.
      Supply constraints remain a risk factor.
      The company maintains an ATM program, shelf registration, warrants, and convertible debt.
      Management is confident in strategic customer expansion.
    `
  });

  assert.equal(row.filing_feature_id, buildFilingFeatureId("42", "0001234567-26-000010"));
  assert.equal(row.stock_observation_id, "42");
  assert.equal(row.ticker, "TEST");
  assert.equal(row.extraction_status, "text_fetched");
  assert.equal(row.ai_mentions > 0, true);
  assert.equal(row.data_center_mentions, 1);
  assert.equal(row.backlog_mentions, 1);
  assert.equal(row.capacity_expansion_mentions, 3);
  assert.equal(row.dilution_mentions, 4);
  assert.equal(row.supply_constraint_mentions, 1);
  assert.equal(row.ai_revenue_language_flag, 1);
  assert.equal(row.backlog_growth_language_flag, 1);
  assert.equal(row.named_customer_language_flag, 1);
  assert.equal(row.optimism_score > 0, true);
  assert.equal(row.caution_score > 0, true);
  assert.equal(row.financing_risk_score > 0, true);
  assert.equal(row.management_confidence_score > 0, true);
  assert.equal(row.matched_excerpt.includes("artificial intelligence"), true);
  assert.equal(row.raw_json.accessionNumber, "0001234567-26-000010");
  assert.equal(row.raw_json.extractionStatus, "text_fetched");

  const falsePositiveRow = buildSecFilingFeatureRow({
    stock: { ticker: "CAP" },
    observation: { id: 43, scan_id: 7, ticker: "CAP" },
    scanId: 7,
    hit,
    filingText: "We may expand our facility lease and review available borrowing capacity."
  });
  assert.equal(falsePositiveRow.capacity_expansion_mentions, 0);

  const financingFalsePositiveRow = buildSecFilingFeatureRow({
    stock: { ticker: "FIN" },
    observation: { id: 47, scan_id: 7, ticker: "FIN" },
    scanId: 7,
    hit,
    filingText: "The public market for our shares includes common equity research, a warehouse shelf, and convertible product demand."
  });
  assert.equal(financingFalsePositiveRow.dilution_mentions, 0);
  assert.equal(financingFalsePositiveRow.going_concern_mentions, 0);
  assert.equal(financingFalsePositiveRow.financing_risk_score, 0);

  const concreteFinancingRow = buildSecFilingFeatureRow({
    stock: { ticker: "CONC" },
    observation: { id: 48, scan_id: 7, ticker: "CONC" },
    scanId: 7,
    hit,
    filingText: "The company entered an at-the-market offering and may issue shares under an equity financing plan."
  });
  assert.equal(concreteFinancingRow.dilution_mentions, 3);
  assert.equal(concreteFinancingRow.financing_risk_score > 0, true);

  const fallbackUrlRow = buildSecFilingFeatureRow({
    stock: { ticker: "FALL" },
    observation: { id: 49, scan_id: 7, ticker: "FALL" },
    scanId: 7,
    hit: {
      _id: "fallback-only-hit",
      _source: {
        form: "8-K",
        file_date: "2026-05-04",
        link: "/Archives/edgar/data/999999/fallback-index.html"
      }
    }
  });
  assert.equal(fallbackUrlRow.filing_url, "https://www.sec.gov/Archives/edgar/data/999999/fallback-index.html");
  assert.notEqual(fallbackUrlRow.extraction_status, "url_unavailable");
  assert.equal(fallbackUrlRow.extraction_status, "metadata_only");

  const unavailableRow = buildSecFilingFeatureRow({
    stock: { ticker: "MISS" },
    observation: { id: 44, scan_id: 7, ticker: "MISS" },
    scanId: 7,
    hit: { _id: "no-url", _source: { form: "8-K", file_date: "2026-05-03" } }
  });
  assert.equal(unavailableRow.extraction_status, "url_unavailable");
  assert.equal(unavailableRow.filing_url, null);

  const failedRow = buildSecFilingFeatureRow({
    stock: { ticker: "FAIL" },
    observation: { id: 45, scan_id: 7, ticker: "FAIL" },
    scanId: 7,
    hit,
    fetchError: new Error("network failed")
  });
  assert.equal(failedRow.extraction_status, "text_fetch_failed");
  assert.equal(failedRow.raw_json.fetchError, "network failed");
  assert.equal(failedRow.ai_mentions, null);

  const fullFilingText = "artificial intelligence revenue should not be stored in raw_json when parsing fails";
  const parseFailedRow = buildSecFilingFeatureRow({
    stock: { ticker: "PARSE" },
    observation: { id: 50, scan_id: 7, ticker: "PARSE" },
    scanId: 7,
    hit,
    filingText: fullFilingText,
    featureValueBuilder: () => {
      throw new Error("synthetic parser failure");
    }
  });
  assert.equal(parseFailedRow.extraction_status, "parse_failed");
  assert.equal(parseFailedRow.filing_id, "0001234567-26-000010");
  assert.equal(parseFailedRow.filing_feature_id, buildFilingFeatureId("50", "0001234567-26-000010"));
  assert.equal(parseFailedRow.raw_json.extractionStatus, "parse_failed");
  assert.equal(parseFailedRow.raw_json.extraction_status, "parse_failed");
  assert.equal(parseFailedRow.raw_json.parseError, "synthetic parser failure");
  assert.equal(parseFailedRow.raw_json.accessionNumber, "0001234567-26-000010");
  assert.equal(parseFailedRow.raw_json.cik, "0001234567");
  assert.equal(parseFailedRow.raw_json.filename, "example-20260501.htm");
  assert.equal(JSON.stringify(parseFailedRow.raw_json).includes(fullFilingText), false);
  assert.equal(parseFailedRow.ai_mentions, null);
  assert.equal(parseFailedRow.financing_risk_score, null);

  const rows = buildSecFilingFeatureRows({
    stock: {
      ticker: "BULK",
      secFilingFeatureSources: [{ hit, filingText: "strong demand for artificial intelligence revenue" }]
    },
    observation: { id: 46, scan_id: 7, ticker: "BULK" },
    scanId: 7
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].extraction_status, "text_fetched");
}

module.exports = {
  run
};
