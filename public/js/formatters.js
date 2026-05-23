/**
 * This file contains display formatting helpers for prices, market caps, percentages, and timestamps so the UI stays readable and consistent without repeating locale logic in every render function.
 */

window.formatters = {
  currency(value) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: value >= 100 ? 2 : 3
    }).format(Number(value || 0));
  },

  compactNumber(value) {
    return new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 2
    }).format(Number(value || 0));
  },

  percent(value) {
    const numericValue = Number(value || 0);
    return `${numericValue >= 0 ? "+" : ""}${numericValue.toFixed(2)}%`;
  },

  multiplier(value) {
    return `${Number(value || 0).toFixed(2)}x`;
  },

  score(value) {
    return Number(value || 0).toFixed(2);
  },

  timestamp(value) {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(new Date(value));
  },

  date(value) {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric"
    }).format(new Date(value));
  }
};
