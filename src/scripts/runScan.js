/**
 * This file is the manual command-line entrypoint for the research pipeline so `npm run scan` can exercise the exact same fetch, filter, score, and cache flow used by the scheduled morning run.
 */

const { runPipeline } = require("../pipeline");
const { logError } = require("../logger");

async function runManualScan() {
  const forceUniverseRefresh = process.argv.includes("--refresh-universe");
  const results = await runPipeline({ trigger: "manual", forceUniverseRefresh });

  console.log(
    JSON.stringify(
      {
        runDateKey: results.runDateKey,
        qualified: results.filterCounts?.qualified ?? results.stocks.length,
        writtenToLatestCache: results.stocks.length,
        dashboardShown: results.filterCounts?.dashboardShown ?? results.stocks.length,
        tickers: results.stocks.map((stock) => stock.ticker),
        notice: results.notice
      },
      null,
      2
    )
  );
}

if (require.main === module) {
  runManualScan().catch(async (error) => {
    await logError("Manual scan command failed.", error);
    process.exit(1);
  });
}

module.exports = {
  runManualScan
};
