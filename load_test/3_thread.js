/**
 * Measures how quickly a server acknowledges requests (time until response status/headers arrive).
 * Works in Node.js (v18+) and modern browsers.
 */
async function measureAckSpeed({
  url,
  method = "POST",
  headers = {},
  body = undefined,
  requests = 20,
  concurrency = 1,
  timeoutMs = 5000,
}) {
  const results = [];
  let nextIndex = 0;

  async function runSingleRequest(reqId) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const start = performance.now();
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body !== undefined && typeof body !== "string" ? JSON.stringify(body) : body,
        signal: controller.signal,
      });

      // `fetch()` resolves once the response status & headers (the ACK) are received,
      // before the full response body finishes streaming.
      const ackMs = performance.now() - start;

      // Optional: read body if you also want full response text/time
      const rawText = await res.text();
      const totalMs = performance.now() - start;

      results.push({
        reqId,
        ok: res.ok,
        status: res.status,
        ackMs: Number(ackMs.toFixed(2)),
        totalMs: Number(totalMs.toFixed(2)),
        bodyPreview: rawText.slice(0, 120),
      });
    } catch (err) {
      const elapsedMs = performance.now() - start;
      results.push({
        reqId,
        ok: false,
        status: err.name === "AbortError" ? "TIMEOUT" : "ERROR",
        ackMs: null,
        totalMs: Number(elapsedMs.toFixed(2)),
        error: err.message,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  // Worker pool for controlled concurrency (1 = sequential, >1 = parallel threads/tasks)
  const workers = Array.from({ length: Math.min(concurrency, requests) }, async () => {
    while (nextIndex < requests) {
      const current = nextIndex++;
      await runSingleRequest(current + 1);
    }
  });

  await Promise.all(workers);

  const ackTimes = results
    .map((r) => r.ackMs)
    .filter((v) => typeof v === "number")
    .sort((a, b) => a - b);

  const percentile = (arr, p) => {
    if (!arr.length) return null;
    const idx = Math.ceil((p / 100) * arr.length) - 1;
    return arr[Math.max(0, idx)];
  };

  const avgAckMs = ackTimes.length
    ? Number((ackTimes.reduce((sum, v) => sum + v, 0) / ackTimes.length).toFixed(2))
    : null;

  const summary = {
    totalRequests: requests,
    concurrency,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    ackMinMs: ackTimes[0] ?? null,
    ackAvgMs: avgAckMs,
    ackP95Ms: percentile(ackTimes, 95),
    ackMaxMs: ackTimes.at(-1) ?? null,
  };

  console.table(summary);
  console.table(results);

  return { summary, results };
}

// --- Example Usage ---
measureAckSpeed({
  url: "https://deliveroojs.bears.disi.unitn.it/",
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjdlMjE5MiIsIm5hbWUiOiJOb21hZEFnZW50IiwidGVhbUlkIjoiN2YzYTA2IiwidGVhbU5hbWUiOiJOb21hZEFnZW50Iiwicm9sZSI6InVzZXIiLCJpYXQiOjE3OTUyMjA3OTB9.JX-mo0Janx3ViXnLSjmxdhFUuUjIc74To5kG-ryEHwM",
  },
  body: { ping: "ack-check" },
  requests: 15,
  concurrency: 3, // Test 1 first, then bump up to see if concurrency slows ACK
});