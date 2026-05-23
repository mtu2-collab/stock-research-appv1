/**
 * This file runs the project's focused assertions in a single process so automated verification works reliably in restricted environments where the default Node test runner cannot spawn worker processes.
 */

const testSuites = [
  { name: "scorer", path: "./scorer.test" },
  { name: "researchQualification", path: "./researchQualification.test" },
  { name: "researchFeatures", path: "./researchFeatures.test" },
  { name: "secFilingFeatures", path: "./secFilingFeatures.test" },
  { name: "prompt2bValidation", path: "./prompt2bValidation.test" },
  { name: "pipeline", path: "./pipeline.test" },
  { name: "db", path: "./db.test" },
  { name: "cohorts", path: "./cohorts.test" },
  { name: "outcomes", path: "./outcomes.test" },
  { name: "latestControls", path: "./latestControls.test" },
  { name: "scripts", path: "./scripts.test" },
  { name: "sectorMap", path: "./sectorMap.test" }
];

async function main() {
  let failed = false;

  for (const suite of testSuites) {
    try {
      const module = require(suite.path);
      const result = module.run();
      if (result && typeof result.then === "function") {
        await result;
      }
      console.log(`PASS ${suite.name}`);
    } catch (error) {
      failed = true;
      console.error(`FAIL ${suite.name}`);
      console.error(error);
    }
  }

  if (failed) {
    process.exit(1);
  }
}

main();
