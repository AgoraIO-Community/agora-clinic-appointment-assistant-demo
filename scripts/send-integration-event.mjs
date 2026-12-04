// One request per child. Only the sender waits for the collector.
const [url, body] = process.argv.slice(2);
try {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel();
} catch { /* Best effort, with no retry. */ }
