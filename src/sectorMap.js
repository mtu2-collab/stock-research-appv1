/**
 * This file translates noisy sector, industry, company-name, and description text into AI-supply-chain categories so sector relevance can be scored without hard-filtering adjacent leaders.
 */

function normalizeSectorLabel(rawInputs = {}) {
  const haystack = [
    rawInputs.sector,
    rawInputs.industry,
    rawInputs.companyName,
    rawInputs.businessSummary,
    rawInputs.profileSector
  ]
    .filter(Boolean)
    .join(" | ")
    .toLowerCase();

  if (!haystack) {
    return null;
  }

  if (haystack.includes("printed circuit") || haystack.includes("pcb") || haystack.includes("substrate")) {
    return "printed circuit";
  }

  if (haystack.includes("power management") || haystack.includes("power semiconduct") || haystack.includes("voltage regulator")) {
    return "power management";
  }

  if (haystack.includes("cooling") || haystack.includes("thermal") || haystack.includes("hvac")) {
    return "cooling systems";
  }

  if (haystack.includes("semiconductor")) {
    return "semiconductors";
  }

  if (haystack.includes("electronic component") || haystack.includes("connector") || haystack.includes("passive component")) {
    return "electronic components";
  }

  if (
    haystack.includes("data center") ||
    haystack.includes("server") ||
    haystack.includes("rack") ||
    haystack.includes("communication equipment") ||
    haystack.includes("network equipment")
  ) {
    return "data center infrastructure";
  }

  if (
    haystack.includes("grid") ||
    haystack.includes("electrical equipment") ||
    haystack.includes("energy storage") ||
    haystack.includes("transformer") ||
    haystack.includes("power distribution")
  ) {
    return "energy (AI/grid)";
  }

  if (
    haystack.includes("software - infrastructure") ||
    haystack.includes("software - application") ||
    haystack.includes("artificial intelligence") ||
    haystack.includes("machine learning")
  ) {
    return "AI software";
  }

  return null;
}

module.exports = {
  normalizeSectorLabel
};
