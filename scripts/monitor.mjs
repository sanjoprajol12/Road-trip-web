// The latency sample targets only the local browser-test server.
const sample = process.argv[2] === '--benchmark';
const port = sample ? 4001 : Number(process.env.PORT ?? 4000);
const paths = ['/health/live', '/health/ready'];
if (sample) paths.push('/api/v1/routes', '/api/v1/route-matches?experience=easy&hours=3&days=1&km=50');

for (const path of paths) {
  const times = [];
  try {
    for (let i = 0; i < (sample ? 21 : 1); i++) {
      const start = performance.now();
      const response = await fetch('http://127.0.0.1:' + port + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new Error('http');
      const { data } = await response.json();
      if (
        path.startsWith('/health')
          ? data?.status !== 'ok' || (path.endsWith('/ready') && data.database !== 'ok')
          : !Array.isArray(data)
      )
        throw new Error('payload');
      if (!sample || i) times.push(Math.round((performance.now() - start) * 10) / 10);
    }
    times.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        path,
        ok: true,
        samples: times.length,
        medianMs: times[sample ? 9 : 0],
        p95Ms: times[sample ? 18 : 0],
      }),
    );
  } catch {
    console.error(JSON.stringify({ path, ok: false }));
    process.exitCode = 1;
  }
}
