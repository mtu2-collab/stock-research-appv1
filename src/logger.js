/**
 * This file provides timestamped scan and error logging so the scheduler, fetch pipeline, and manual runs can leave a durable operational trail without each module reinventing file append logic.
 */

const fs = require("fs/promises");
const path = require("path");
const { LOGS_DIR } = require("./config");
const { formatIsoTimestamp } = require("./utils/dates");

const SCAN_LOG_PATH = path.join(LOGS_DIR, "scan.log");
const ERROR_LOG_PATH = path.join(LOGS_DIR, "error.log");

async function appendLine(filePath, line) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.appendFile(filePath, `${line}\n`, "utf8");
}

function buildLogLine(level, message, context = {}) {
  const serializedContext =
    Object.keys(context).length > 0 ? ` ${JSON.stringify(context)}` : "";

  return `[${formatIsoTimestamp()}] [${level}] ${message}${serializedContext}`;
}

async function logInfo(message, context = {}) {
  const line = buildLogLine("INFO", message, context);
  console.log(line);
  await appendLine(SCAN_LOG_PATH, line);
}

async function logError(message, error, context = {}) {
  const errorContext = {
    ...context,
    errorMessage: error?.message || String(error),
    stack: error?.stack || null
  };
  const line = buildLogLine("ERROR", message, errorContext);
  console.error(line);
  await appendLine(ERROR_LOG_PATH, line);
}

module.exports = {
  SCAN_LOG_PATH,
  ERROR_LOG_PATH,
  logInfo,
  logError
};
