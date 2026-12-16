// S1 load generator. Zero deps (Node >= 22: global fetch + WebSocket).
// usage: node load.mjs <device-ip> [hours=72] [ws=3] [http=6] [hz=5]
// Writes spike.csv (1 row/min from /state) and prints PASS/FAIL against 09 §7 thresholds.
import { appendFileSync, writeFileSync } from 'node:fs';

const [host, hours = '72', nWs = '3', nHttp = '6', hz = '5'] = process.argv.slice(2);
if (!host) { console.error('usage: node load.mjs <device-ip> [hours] [ws] [http] [hz]'); process.exit(1); }
const base = `http://${host}`;
const end = Date.now() + Number(hours) * 3600e3;
let httpErr = 0, wsMsgs = 0, wsReconnects = 0;

// HTTP hammer: each worker hits /state at `hz`, plus /history every 30 s on worker 0 (backfill model)
for (let i = 0; i < Number(nHttp); i++) (async () => {
  let lastHist = 0;
  while (Date.now() < end) {
    try {
      await (await fetch(`${base}/state`, { signal: AbortSignal.timeout(3000) })).json();
      if (i === 0 && Date.now() - lastHist > 30e3) {
        lastHist = Date.now();
        const j = await (await fetch(`${base}/history`, { signal: AbortSignal.timeout(5000) })).json();
        if (j.samples.length !== 500) httpErr++;
      }
    } catch { httpErr++; }
    await new Promise(r => setTimeout(r, 1000 / Number(hz)));
  }
})();

// WS clients: reconnect forever
for (let i = 0; i < Number(nWs); i++) (function open() {
  if (Date.now() >= end) return;
  const ws = new WebSocket(`ws://${host}/ws`);
  ws.onmessage = () => wsMsgs++;
  ws.onclose = () => { wsReconnects++; setTimeout(open, 2000); };
  ws.onerror = () => {};
})();

// Probe: a 5th WS must be refused (cap 4: 3 here + this probe = 4, so open 2 extra to test overflow)
setTimeout(async () => {
  const extra = [0, 1].map(() => new WebSocket(`ws://${host}/ws`));
  await new Promise(r => setTimeout(r, 3000));
  const open = extra.filter(w => w.readyState === 1).length;
  console.log(`cap probe: ${open}/2 extra sockets accepted (expect 1)`);
  extra.forEach(w => w.close());
}, 10e3);

writeFileSync('spike.csv', 'ts,uptime_s,free_heap,min_free_heap,largest_block,ws_clients,jitter_max_us,b0,b1,b2,b3,b4,reset_reason,http_err,ws_reconnects\n');
let first, last;
const tick = setInterval(async () => {
  try {
    const s = await (await fetch(`${base}/state`, { signal: AbortSignal.timeout(3000) })).json();
    first ??= s; last = s;
    const row = [new Date().toISOString(), s.uptime_s, s.free_heap, s.min_free_heap, s.largest_block,
      s.ws_clients, s.jitter_max_us, ...s.jitter_buckets, s.reset_reason, httpErr, wsReconnects].join(',');
    appendFileSync('spike.csv', row + '\n');
    console.log('CSV,' + row);                       // visible via `kubectl logs` too
  } catch { httpErr++; }
  if (Date.now() >= end) { clearInterval(tick); report(); }
}, 60e3);

function report() {
  const days = (last.uptime_s - first.uptime_s) / 86400 || 1e-9;
  const total = last.jitter_buckets.reduce((a, b) => a + b, 0);
  const slow = last.jitter_buckets[3] + last.jitter_buckets[4];            // >= 20 ms
  const checks = {
    'min_free_heap >= 60 KB': last.min_free_heap >= 60000,
    'no reboot (uptime >= run length)': last.uptime_s >= Number(hours) * 3600 - 120,
    'jitter: 0 ticks >= 50 ms': last.jitter_buckets[4] === 0,
    'jitter: p99 < 50 ms': total === 0 || (last.jitter_buckets[4] / total) < 0.01,
    'heap growth < 2 KB/day': Number(hours) < 1 || (first.free_heap - last.free_heap) / days < 2048,   // meaningless on short runs
    'http errors < 0.1 %': httpErr < 0.001 * Number(nHttp) * Number(hz) * Number(hours) * 3600,
  };
  console.log('slow(>=20ms) ticks:', slow, 'of', total, '| ws msgs:', wsMsgs, '| reconnects:', wsReconnects);
  for (const [k, v] of Object.entries(checks)) console.log(v ? 'PASS' : 'FAIL', k);
  console.log('Also verify on a logic analyser: GPIO26 period 1.000 s ± 50 ms (jitter above is self-measured).');
  process.exit(Object.values(checks).every(Boolean) ? 0 : 2);
}
