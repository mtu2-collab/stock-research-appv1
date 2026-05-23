/**
 * This file wraps the dashboard's backend HTTP calls so the view layer can request cached results and handle empty-state errors without mixing fetch plumbing into rendering code.
 */

async function parseApiResponse(response) {
  const responseText = await response.text();
  const contentType = response.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");

  if (isJson) {
    try {
      return JSON.parse(responseText);
    } catch {
      throw new Error("The server returned invalid JSON.");
    }
  }

  if (responseText.includes("<!DOCTYPE") || responseText.includes("<html")) {
    throw new Error("The server returned an HTML error page instead of JSON. Restart `npm start` and try again.");
  }

  return {
    message: responseText
  };
}

window.dashboardApi = {
  async fetchLatestResults() {
    const response = await fetch("/api/results/latest", {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.notice || payload.message || "Failed to load cached results.");
    }

    console.log("[dashboard] latest API loaded " + JSON.stringify({
      qualifiedScanResults: payload.filterCounts?.qualified ?? null,
      returnedByLatestApi: payload.stocks?.length || 0,
      dashboardShown: payload.filterCounts?.dashboardShown ?? null,
      runId: payload.runId || null
    }));

    return payload;
  },

  async runScan(requestId) {
    console.log("[dashboard] fetch starting " + JSON.stringify({
      url: "/api/scan/run",
      method: "POST",
      requestId
    }));
    const response = await fetch("/api/scan/run", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json"
      },
      body: JSON.stringify({ requestId })
    });
    console.log("[dashboard] fetch response " + JSON.stringify({
      url: response.url,
      status: response.status,
      ok: response.ok,
      requestId
    }));
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to start scan.");
    }

    return payload;
  },

  async fetchScanStatus() {
    const response = await fetch("/api/scan/status", {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to load scan status.");
    }

    return payload;
  },

  async fetchScans() {
    const response = await fetch("/api/research/scans", {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to load scan history.");
    }

    return payload;
  },

  async fetchDbStats() {
    const response = await fetch("/api/debug/db-stats", {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to load database status.");
    }

    return payload;
  },

  async fetchResearchObservations(params = {}) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== null && value !== undefined && value !== "") {
        searchParams.set(key, value);
      }
    });
    const query = searchParams.toString();
    const response = await fetch(`/api/research/observations${query ? `?${query}` : ""}`, {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to load research observations.");
    }

    return payload;
  },

  async fetchResearchCohorts(params = {}) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== null && value !== undefined && value !== "") {
        searchParams.set(key, value);
      }
    });
    const query = searchParams.toString();
    const response = await fetch(`/api/research/cohorts${query ? `?${query}` : ""}`, {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok || payload.ok === false) {
      throw new Error(payload.message || payload.error || "Failed to load cohort comparison.");
    }

    return payload;
  },

  async fetchScanDetail(scanId) {
    const response = await fetch(`/api/research/scan/${encodeURIComponent(scanId)}`, {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to load scan detail.");
    }

    return payload;
  },

  async fetchTickerHistory(ticker) {
    const response = await fetch(`/api/research/ticker/${encodeURIComponent(ticker)}`, {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to load ticker history.");
    }

    return payload;
  },

  async deleteScan(scanId) {
    const response = await fetch(`/api/scans/${encodeURIComponent(scanId)}`, {
      method: "DELETE",
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to delete scan.");
    }

    return payload;
  },

  async fetchScoreExplanation() {
    const response = await fetch("/api/score-explanation", {
      headers: {
        accept: "application/json"
      }
    });
    const payload = await parseApiResponse(response);

    if (!response.ok) {
      throw new Error(payload.message || "Failed to load score explanation.");
    }

    return payload;
  }
};
