# Small-Cap AI Supply Chain Radar

This app runs a morning stock scan for small-cap companies that may be quietly benefiting from AI infrastructure spending: semiconductors, electronic components, power-management vendors, printed-circuit suppliers, cooling businesses, and other less glamorous links in the supply chain. It pulls a broad small-cap universe from Finviz, cross-checks price action and market-cap data with Yahoo Finance, layers in Alpha Vantage fundamentals when available, and adds SEC filing relevance so the dashboard can surface names where the business language lines up with the market move.

## What It Does

At 06:30 every weekday, the app:

1. Loads or refreshes the Finviz universe once per day.
2. Fetches Yahoo Finance quote and 90-day history data for each candidate.
3. Filters for:
   - market cap between `$300M` and `$3B`
   - `5-day gain >= 15%`
   - `latest session volume / 30-day average volume >= 3.0`
   - move start no older than `21 calendar days`
   - sector/category relevance must match the current AI infrastructure whitelist
4. Queries SEC EDGAR for filing relevance around AI, semiconductors, data centers, cooling, power, and supply-chain language.
5. Cross-checks top candidates with Alpha Vantage fundamentals and earnings.
6. Saves the ranked output to `cache/latest.json` and `results/YYYY-MM-DD.json`.
7. Persists all qualified observations to a local SQLite database for longitudinal research.

The frontend loads cached JSON, so once a scan has completed the page should feel effectively instant on reload.
SQLite is server-side only and does not replace the JSON cache or existing API surface.

## Free Data Sources Used

- **Finviz public screener**: free HTML pages, scraped politely with a browser-like user-agent and a `2–3 second` delay between page fetches.
- **Yahoo Finance via `yahoo-finance2`**: free, unofficial, no API key required.
- **Alpha Vantage**: free API key, no credit card required.
- **SEC EDGAR**: free, no API key required, with a declared SEC-friendly user-agent string.

## Quick Start

### Prerequisites

Install Node.js 20 or newer:
[https://nodejs.org/](https://nodejs.org/)

Confirm Node and npm are available:

```bash
node --version
npm --version
```

### Install

Clone the repository, then install dependencies:

```bash
git clone <repository-url>
cd <repository-folder>
npm install
```

### Configure Environment

Copy the example environment file:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Edit `.env` and set:

- `ALPHA_VANTAGE_API_KEY`: free key from [Alpha Vantage](https://www.alphavantage.co/support/#api-key)
- `SEC_USER_AGENT`: app name plus a real contact email, for example `StockResearchApp/1.0 you@example.com`
- `PORT`: optional local web port, defaults to `3000`
- `APP_TIMEZONE`: scheduler timezone, defaults to `America/Chicago`
- `OPEN_BROWSER_ON_START`: `true` to open the dashboard automatically, `false` to open it manually
- `REQUEST_USER_AGENT_BROWSER`: optional browser-style header for Yahoo/Finviz requests

### Run

Start the web server, dashboard, and weekday scheduler:

```bash
npm start
```

Then open:

```text
http://localhost:3000
```

If you changed `PORT`, use that port instead.

On first startup, if no cached results exist yet, the app starts a background scan. A scan can take several minutes because the app intentionally waits between external data-source requests.

### Run A Manual Scan

```bash
npm run scan
```

Force a fresh Finviz universe instead of reusing today's cached universe:

```bash
npm run scan -- --refresh-universe
```

### Test

```bash
npm test
```

### Useful Maintenance Commands

```bash
npm run update-outcomes
npm run inspect-db
npm run export-research
```

Generated local files are written under `cache/`, `data/`, `results/`, `logs/`, and `exports/`.

## Tuning the Strategy

All thresholds live in [src/config.js](src/config.js):

- `MARKET_CAP_MIN`
- `MARKET_CAP_MAX`
- `VOLUME_SPIKE_MIN`
- `VOLUME_SPIKE_BONUS`
- `FIVE_DAY_GAIN_MIN_PCT`
- `RECENCY_GATE_CALENDAR_DAYS`
- `TOP_STOCK_COUNT`
- `EXHAUSTION_WARNING_DISTANCE_TO_52W_HIGH_PCT`

That file also controls:

- weekday cron schedule
- Finviz daily-cache behavior
- per-source delay settings
- SEC relevance terms

## Generated Files

- `cache/latest.json`: newest dashboard payload
- `cache/universe.json`: once-per-day Finviz universe cache
- `cache/raw/`: raw snapshots from every source for debugging
- `data/research.sqlite`: local SQLite research history
- `results/YYYY-MM-DD.json`: historical daily selections
- `logs/scan.log`: pipeline progress
- `logs/error.log`: timestamped errors

## Longitudinal Research Store

SQLite was added so the app can evolve from a daily dashboard into a longitudinal research system. It records scans, qualified stock observations, decomposed score components, stable observation timing, and future outcome measurements. This is intentionally not a production trading system, not a machine-learning prediction engine, and not a frontend database dependency.

The JSON cache remains the runtime source for the latest dashboard. SQLite runs alongside it so future analysis can ask questions such as which score components correlated with later returns, how fresh breakouts behaved, or how scan settings performed over time. If SQLite logging fails, the scanner should still write `cache/latest.json` and `results/YYYY-MM-DD.json`.

Prompt 2 expanded the app from simple SQLite persistence into a lightweight historical research workstation. The live dashboard still reads from `cache/latest.json`. SQLite remains additive and failure-safe. New research tables were added for future point-in-time stock snapshots, richer features, evidence tracking, scoring snapshots, and forward labels. Most future fields are nullable until reliable data sources are added.

The database lives at `data/research.sqlite` and stores:

- scan metadata, config snapshots, source health, filter counts, and raw snapshot references
- all qualified hard-gate survivors, including rows not displayed in the top dashboard cards
- rank/display flags, decomposed score components, source-confidence notes, and stable observation timing
- lightweight rejection rows showing which hard gate rejected a candidate
- future outcome measurements from `node src/scripts/updateOutcomes.js`

The browser now includes a **Research** tab. The latest dashboard still reads `cache/latest.json`; the Research tab reads SQLite through server-side endpoints so you can browse previous scans, inspect all stored observations for a scan, click a ticker to see repeated appearances, and compare outcome history where it has been updated.

Useful browser/API checks while the server is running:

- `http://localhost:3000/api/debug/db-stats`
- `http://localhost:3000/api/research/scans`
- `http://localhost:3000/api/research/observations`
- `http://localhost:3000/api/score-explanation`

Normal local commands:

```bash
node src/server.js
node src/scripts/runScan.js
node src/scripts/updateOutcomes.js
```

Future research TODOs:

- float analysis
- ATR compression
- relative strength
- first breakout detection
- narrative emergence scoring
- volume acceleration
- verticality scoring
- base breakout analysis
- institutional accumulation detection

## Notes About Real-World Behavior

- The scheduled `06:30` run uses the latest completed trading session volume because the regular US session has not opened yet.
- Finviz is scraped defensively because free HTML layouts can change.
- If one source fails, the scan keeps going and scores whatever data remains available.
- If fewer than 8 names qualify, the dashboard shows the smaller set and explains that thresholds in `config.js` can be loosened.
