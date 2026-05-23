/**
 * This file provides small date helpers for stable cache keys, trading-series timestamps, and calendar-day comparisons so every module speaks the same date language without pulling in a heavy library.
 */

function formatDateKey(date = new Date(), timeZone = "America/Chicago") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return `${lookup.year}-${lookup.month}-${lookup.day}`;
}

function formatIsoTimestamp(date = new Date()) {
  return date.toISOString();
}

function toDateValue(input) {
  return input instanceof Date ? input : new Date(input);
}

function calendarDayDiff(fromDate, toDate) {
  const from = toDateValue(fromDate);
  const to = toDateValue(toDate);
  const utcFrom = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const utcTo = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());

  return Math.round((utcTo - utcFrom) / 86_400_000);
}

function isFreshForDateKey(cachedDateKey, currentDateKey) {
  return Boolean(cachedDateKey) && cachedDateKey === currentDateKey;
}

function sortByDateAscending(rows, accessor = (row) => row.date) {
  return [...rows].sort((left, right) => new Date(accessor(left)) - new Date(accessor(right)));
}

module.exports = {
  formatDateKey,
  formatIsoTimestamp,
  calendarDayDiff,
  isFreshForDateKey,
  sortByDateAscending
};
