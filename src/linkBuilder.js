/**
 * This file generates the outbound research links shown on each stock card so the frontend can render consistent destinations without reconstructing finance and filing URLs itself.
 */

const { SEC_BASE_URL } = require("./config");

function buildStockLinks(ticker) {
  const encodedTicker = encodeURIComponent(ticker);
  const encodedNewsQuery = encodeURIComponent(`${ticker} supply chain OR AI`);

  return {
    yahoo: `https://finance.yahoo.com/quote/${encodedTicker}`,
    finviz: `https://finviz.com/quote.ashx?t=${encodedTicker}`,
    sec: `${SEC_BASE_URL}/edgar/search/#/q=${encodedTicker}`,
    news: `https://news.google.com/search?q=${encodedNewsQuery}`
  };
}

module.exports = {
  buildStockLinks
};
