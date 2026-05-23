/**
 * This file wires the weekday 06:30 local cron job to the scan pipeline so the app can refresh itself automatically each morning while leaving a clear operational breadcrumb in the logs.
 */

const cron = require("node-cron");
const { APP_TIMEZONE, SCHEDULE_CRON } = require("./config");
const { logInfo, logError } = require("./logger");
const { runPipeline } = require("./pipeline");

function startScheduler() {
  const scheduledTask = cron.schedule(
    SCHEDULE_CRON,
    async () => {
      try {
        await logInfo("Scheduled weekday scan started.", {
          cron: SCHEDULE_CRON,
          timezone: APP_TIMEZONE
        });
        await runPipeline({ trigger: "scheduled", forceUniverseRefresh: false });
      } catch (error) {
        await logError("Scheduled scan failed.", error, {
          cron: SCHEDULE_CRON,
          timezone: APP_TIMEZONE
        });
      }
    },
    {
      timezone: APP_TIMEZONE
    }
  );

  return scheduledTask;
}

module.exports = {
  startScheduler
};
