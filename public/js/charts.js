/**
 * This file owns the Chart.js renderers for sparklines, normalized comparison lines, and the 90-day candlestick-plus-volume drawer chart so visual updates stay isolated from DOM construction logic.
 */

const chartState = {
  sparklines: new Map(),
  comparison: null,
  detail: null,
  researchTicker: null,
  tickerTimeline: null,
  cohortComparison: null
};

function isChartRuntimeAvailable() {
  return typeof window.Chart === "function";
}

function destroyChart(chart) {
  if (chart) {
    chart.destroy();
  }
}

function createChartSafely(canvas, config) {
  if (!isChartRuntimeAvailable()) {
    return null;
  }

  try {
    return new Chart(canvas, config);
  } catch (error) {
    console.error("Chart render skipped.", error);
    return null;
  }
}

function renderSparkline(canvas, stock) {
  const key = stock.ticker;
  destroyChart(chartState.sparklines.get(key));

  const chart = createChartSafely(canvas, {
    type: "line",
    data: {
      labels: stock.sparkline7d.map((point) => window.formatters.date(point.date)),
      datasets: [
        {
          data: stock.sparkline7d.map((point) => point.normalized),
          borderColor: stock.score.near52WeekHigh ? "#b45309" : "#2463eb",
          borderWidth: 2,
          pointRadius: 0,
          fill: true,
          backgroundColor: stock.score.near52WeekHigh ? "rgba(180, 83, 9, 0.08)" : "rgba(36, 99, 235, 0.08)",
          tension: 0.3
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(context) {
              const percentFromBaseline = context.raw - 100;
              return `${stock.ticker}: ${percentFromBaseline >= 0 ? "+" : ""}${percentFromBaseline.toFixed(2)}%`;
            }
          }
        }
      },
      scales: {
        x: { display: false },
        y: { display: false }
      }
    }
  });

  chartState.sparklines.set(key, chart);
}

function renderComparisonChart(canvas, stocks) {
  destroyChart(chartState.comparison);

  const palette = ["#2463eb", "#0f766e", "#b45309", "#7c3aed", "#0b7a3e", "#c2410c", "#0284c7", "#a21caf"];

  chartState.comparison = createChartSafely(canvas, {
    type: "line",
    data: {
      datasets: stocks.map((stock, index) => ({
        label: stock.ticker,
        data: stock.normalized30d.map((point) => ({
          x: point.date,
          y: point.normalized,
          percentFromBaseline: point.percentFromBaseline
        })),
        borderColor: palette[index % palette.length],
        pointRadius: 0,
        borderWidth: 2,
        tension: 0.24
      }))
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "nearest",
        intersect: false
      },
      plugins: {
        legend: {
          position: "bottom"
        },
        tooltip: {
          callbacks: {
            label(context) {
              const delta = context.raw.percentFromBaseline;
              return `${context.dataset.label}: ${delta >= 0 ? "+" : ""}${delta.toFixed(2)}%`;
            }
          }
        }
      },
      scales: {
        x: {
          type: "time",
          time: {
            unit: "day"
          },
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        },
        y: {
          ticks: {
            callback(value) {
              return `${((value / 100) - 1) * 100 >= 0 ? "+" : ""}${(((value / 100) - 1) * 100).toFixed(0)}%`;
            }
          },
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        }
      }
    }
  });
}

function renderDetailChart(canvas, stock) {
  destroyChart(chartState.detail);

  chartState.detail = createChartSafely(canvas, {
    data: {
      datasets: [
        {
          type: "candlestick",
          label: `${stock.ticker} OHLC`,
          data: stock.history90d.map((point) => ({
            x: point.date,
            o: point.open,
            h: point.high,
            l: point.low,
            c: point.close
          })),
          color: {
            up: "#0b7a3e",
            down: "#b42318",
            unchanged: "#5a6572"
          }
        },
        {
          type: "bar",
          label: "Volume",
          yAxisID: "volume",
          data: stock.history90d.map((point) => ({
            x: point.date,
            y: point.volume
          })),
          backgroundColor: "rgba(36, 99, 235, 0.22)"
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false
      },
      plugins: {
        legend: {
          position: "bottom"
        }
      },
      scales: {
        x: {
          type: "time",
          time: {
            unit: "day"
          },
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        },
        y: {
          position: "left",
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        },
        volume: {
          position: "right",
          grid: {
            display: false
          },
          ticks: {
            callback(value) {
              return window.formatters.compactNumber(value);
            }
          }
        }
      }
    }
  });
}

function filterRowsByRange(rows, range) {
  const orderedRows = [...rows]
    .filter((row) => row?.date && Number.isFinite(Number(row.close)))
    .sort((left, right) => new Date(left.date) - new Date(right.date));
  if (range === "all" || !orderedRows.length) {
    return orderedRows;
  }

  const daysByRange = {
    "1m": 31,
    "3m": 93,
    "6m": 186,
    "1y": 366
  };
  const days = daysByRange[range] || daysByRange["3m"];
  const latestDate = new Date(orderedRows.at(-1).date);
  const earliestDate = new Date(latestDate);
  earliestDate.setDate(earliestDate.getDate() - days);
  return orderedRows.filter((row) => new Date(row.date) >= earliestDate);
}

function renderResearchTickerChart(canvas, rows, options = {}) {
  destroyChart(chartState.researchTicker);

  const ticker = options.ticker || "Ticker";
  const visibleRows = filterRowsByRange(rows || [], options.range || "3m");
  const priceDataset = {
    type: "line",
    label: `${ticker} price`,
    data: visibleRows.map((row) => ({
      x: row.date,
      y: Number(row.close),
      volume: row.volume,
      return5d: row.return_5d
    })),
    borderColor: "#2463eb",
    backgroundColor: "rgba(36, 99, 235, 0.08)",
    pointRadius: 0,
    pointHoverRadius: 4,
    borderWidth: 2,
    fill: true,
    tension: 0.22,
    yAxisID: "price"
  };
  const volumeDataset = {
    type: "bar",
    label: `${ticker} volume`,
    data: visibleRows.map((row) => ({
      x: row.date,
      y: Number(row.volume || 0),
      close: row.close
    })),
    backgroundColor: "rgba(15, 118, 110, 0.16)",
    borderColor: "rgba(15, 118, 110, 0.24)",
    borderWidth: 1,
    yAxisID: "volume",
    order: 2
  };
  const datasets = options.showVolume ? [volumeDataset, priceDataset] : [priceDataset];

  chartState.researchTicker = createChartSafely(canvas, {
    data: {
      datasets
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "nearest",
        intersect: false
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(context) {
              if (context.dataset.yAxisID === "volume") {
                return `Volume: ${window.formatters.compactNumber(context.raw.y)}`;
              }
              const close = window.formatters.currency(context.raw.y);
              const volume = window.formatters.compactNumber(context.raw.volume);
              const returnText = context.raw.return5d === null || context.raw.return5d === undefined
                ? ""
                : ` | 5d ${window.formatters.percent(context.raw.return5d)}`;
              return `${ticker}: ${close} | Vol ${volume}${returnText}`;
            }
          }
        }
      },
      scales: {
        x: {
          type: "time",
          time: { unit: "day" },
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        },
        price: {
          position: "left",
          ticks: {
            callback(value) {
              return window.formatters.currency(value);
            }
          },
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        },
        volume: {
          display: Boolean(options.showVolume),
          position: "right",
          grid: {
            display: false
          },
          ticks: {
            callback(value) {
              return window.formatters.compactNumber(value);
            }
          }
        }
      }
    }
  });
}

function sanitizeTimelineRows(rows = []) {
  const byDate = new Map();
  rows.forEach((row) => {
    const date = row?.date ? String(row.date).slice(0, 10) : null;
    const close = Number(row?.close ?? row?.adjusted_close);
    if (!date || Number.isNaN(new Date(date).getTime()) || !Number.isFinite(close)) {
      return;
    }
    byDate.set(date, {
      date,
      close,
      volume: Number.isFinite(Number(row.volume)) ? Number(row.volume) : null,
      return_5d: Number.isFinite(Number(row.return_5d)) ? Number(row.return_5d) : null
    });
  });
  return [...byDate.values()].sort((left, right) => new Date(left.date) - new Date(right.date));
}

function renderTickerTimelineChart(canvas, rows, options = {}) {
  clearTickerTimelineChart();

  const ticker = options.ticker || "Ticker";
  const visibleRows = filterRowsByRange(sanitizeTimelineRows(rows), options.range || "3m");
  if (!canvas || !visibleRows.length) {
    return null;
  }

  const hasMultipleRows = visibleRows.length > 1;
  const hasVolume = visibleRows.some((row) => Number.isFinite(Number(row.volume)));
  const priceDataset = {
    type: "line",
    label: `${ticker} price`,
    data: visibleRows.map((row) => ({
      x: row.date,
      y: row.close,
      volume: row.volume,
      return5d: row.return_5d
    })),
    borderColor: "#2463eb",
    backgroundColor: "rgba(36, 99, 235, 0.08)",
    pointRadius: hasMultipleRows ? 2 : 5,
    pointHoverRadius: 5,
    borderWidth: 2,
    fill: hasMultipleRows,
    tension: hasMultipleRows ? 0.22 : 0,
    yAxisID: "price"
  };
  const volumeDataset = {
    type: "bar",
    label: `${ticker} volume`,
    data: visibleRows.map((row) => ({
      x: row.date,
      y: Number(row.volume || 0)
    })),
    backgroundColor: "rgba(15, 118, 110, 0.16)",
    borderColor: "rgba(15, 118, 110, 0.24)",
    borderWidth: 1,
    yAxisID: "volume",
    order: 2
  };
  const datasets = options.showVolume && hasVolume ? [volumeDataset, priceDataset] : [priceDataset];

  chartState.tickerTimeline = createChartSafely(canvas, {
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "nearest",
        intersect: false
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(context) {
              if (context.dataset.yAxisID === "volume") {
                return `Volume: ${window.formatters.compactNumber(context.raw.y)}`;
              }
              const close = window.formatters.currency(context.raw.y);
              const volume = Number.isFinite(Number(context.raw.volume))
                ? ` | Vol ${window.formatters.compactNumber(context.raw.volume)}`
                : "";
              const returnText = context.raw.return5d === null || context.raw.return5d === undefined
                ? ""
                : ` | 5d ${window.formatters.percent(context.raw.return5d)}`;
              return `${ticker}: ${close}${volume}${returnText}`;
            }
          }
        }
      },
      scales: {
        x: {
          type: "time",
          time: { unit: "day" },
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        },
        price: {
          position: "left",
          ticks: {
            callback(value) {
              return window.formatters.currency(value);
            }
          },
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        },
        volume: {
          display: Boolean(options.showVolume && hasVolume),
          position: "right",
          grid: {
            display: false
          },
          ticks: {
            callback(value) {
              return window.formatters.compactNumber(value);
            }
          }
        }
      }
    }
  });
  return chartState.tickerTimeline;
}

function clearTickerTimelineChart() {
  destroyChart(chartState.tickerTimeline);
  chartState.tickerTimeline = null;
}

function renderCohortComparisonChart(canvas, chartData = []) {
  clearCohortComparisonChart();
  if (!canvas || !Array.isArray(chartData) || !chartData.length) {
    return null;
  }

  chartState.cohortComparison = createChartSafely(canvas, {
    type: "bar",
    data: {
      labels: chartData.map((item) => item.label),
      datasets: [
        {
          label: "Winner median",
          data: chartData.map((item) => item.winnerMedian),
          backgroundColor: "rgba(15, 118, 110, 0.72)",
          borderColor: "#0f766e",
          borderWidth: 1
        },
        {
          label: "Loser median",
          data: chartData.map((item) => item.loserMedian),
          backgroundColor: "rgba(180, 83, 9, 0.65)",
          borderColor: "#b45309",
          borderWidth: 1
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false
      },
      plugins: {
        legend: {
          position: "bottom"
        },
        tooltip: {
          callbacks: {
            label(context) {
              const metric = chartData[context.dataIndex] || {};
              const value = Number(context.raw);
              const formatted = metric.type === "percent"
                ? `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`
                : value.toFixed(Math.abs(value) >= 100 ? 1 : 2);
              return `${context.dataset.label}: ${formatted}`;
            }
          }
        }
      },
      scales: {
        x: {
          ticks: {
            maxRotation: 35,
            minRotation: 0
          },
          grid: {
            display: false
          }
        },
        y: {
          grid: {
            color: "rgba(90, 101, 114, 0.08)"
          }
        }
      }
    }
  });
  return chartState.cohortComparison;
}

function clearCohortComparisonChart() {
  destroyChart(chartState.cohortComparison);
  chartState.cohortComparison = null;
}

window.dashboardCharts = {
  renderSparkline,
  renderComparisonChart,
  renderDetailChart,
  renderResearchTickerChart,
  renderTickerTimelineChart,
  clearTickerTimelineChart,
  renderCohortComparisonChart,
  clearCohortComparisonChart
};
