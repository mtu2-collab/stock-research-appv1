/**
 * This file covers the category normalization heuristics so the strict whitelist filter keeps mapping messy sector and description strings into the intended AI supply-chain buckets.
 */

const assert = require("node:assert/strict");
const { normalizeSectorLabel } = require("../src/sectorMap");

function run() {
  assert.equal(
    normalizeSectorLabel({ industry: "Semiconductor Equipment & Materials" }),
    "semiconductors"
  );

  assert.equal(
    normalizeSectorLabel({
      industry: "Specialty Industrial Machinery",
      businessSummary: "Provides thermal cooling systems for high-density data center racks."
    }),
    "cooling systems"
  );

  assert.equal(
    normalizeSectorLabel({
      industry: "Restaurants",
      businessSummary: "Operates casual dining stores."
    }),
    null
  );
}

module.exports = {
  run
};
