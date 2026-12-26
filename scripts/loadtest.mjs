// Realtime load test, modelled on the hackathon check:
//   N clients on the live link, every ball to every client within 1 s, then reconnect replay.
//
// Usage: node scripts/loadtest.mjs [baseUrl] [clients] [seconds]
//   node scripts/loadtest.mjs https://krikbuzz.example.com 50 30
//
// Latency = client receive time - ball.ts (the server's insert time), corrected for clock offset
// using the hello message's serverTime. "Spread" = slowest client minus fastest client per ball,
// which needs no clock sync at all.
import WebSocket from 'ws';

const base = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const N = Number(process.argv[3] ?? 50);
const SECONDS = Number(process.argv[4] ?? 30);
const wsBase = base.replace(/^http/, 'ws');

const pct = (arr, p) => {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

function client(id, since) {
  return new Promise((resolve, reject) => {
    const c = { id, offset: 0, recv: new Map(), seqs: [], ws: null, open: false };
    const url = `${wsBase}/ws?matchId=demo${since !== undefined ? `&since=${since}` : ''}`;
    const ws = new WebSocket(url);
    c.ws = ws;
    const t0 = Date.now();
    ws.on('message', (data) => {
      const now = Date.now();
      const m = JSON.parse(data.toString());
      if (m.type === 'hello') c.offset = m.serverTime - (t0 + now) / 2; // rough NTP-style midpoint
      if (m.type === 'ball') {
        c.seqs.push(m.seq);
        c.recv.set(m.seq, { at: now, ts: m.ts });
      }
    });
    ws.on('open', () => {
      c.open = true;
      resolve(c);
    });
    ws.on('error', reject);
  });
}

console.log(`\nKrikbuzz load test → ${base}  (${N} clients, ${SECONDS}s)\n`);
const started = Date.now();
const clients = await Promise.all(Array.from({ length: N }, (_, i) => client(i)));
console.log(`connected ${clients.length}/${N} in ${Date.now() - started} ms`);

await new Promise((r) => setTimeout(r, SECONDS * 1000));

// Only judge balls that arrived after every client was connected.
const allSeqs = new Set(clients.flatMap((c) => c.seqs));
const seqs = [...allSeqs].sort((a, b) => a - b).slice(1);
let missing = 0;
const latencies = [];
const spreads = [];
for (const s of seqs) {
  const times = [];
  for (const c of clients) {
    const r = c.recv.get(s);
    if (!r) {
      missing++;
      continue;
    }
    times.push(r.at);
    latencies.push(r.at + c.offset - r.ts);
  }
  if (times.length) spreads.push(Math.max(...times) - Math.min(...times));
}
const ordered = clients.every((c) => c.seqs.every((s, i) => i === 0 || s === c.seqs[i - 1] + 1));
const over1s = latencies.filter((l) => l > 1000).length;

console.log(`balls observed           ${seqs.length}`);
console.log(`deliveries expected      ${seqs.length * N}`);
console.log(`deliveries missing       ${missing}`);
console.log(`in order, no gaps        ${ordered ? 'yes' : 'NO'}`);
console.log(`latency p50 / p95 / max  ${pct(latencies, 50).toFixed(0)} / ${pct(latencies, 95).toFixed(0)} / ${Math.max(...latencies).toFixed(0)} ms (clock-offset corrected)`);
console.log(`spread  p50 / p95 / max  ${pct(spreads, 50)} / ${pct(spreads, 95)} / ${Math.max(...spreads)} ms (fastest→slowest client)`);
console.log(`deliveries over 1 s      ${over1s}`);

// Reconnect replay: drop half the clients, wait, reconnect with their last seq.
const half = clients.slice(0, Math.floor(N / 2));
const lastSeen = new Map(half.map((c) => [c.id, c.seqs[c.seqs.length - 1] ?? 0]));
half.forEach((c) => c.ws.terminate());
console.log(`\nreconnect test: dropped ${half.length} clients, waiting 8 s…`);
await new Promise((r) => setTimeout(r, 8000));
const back = await Promise.all(half.map((c) => client(c.id, lastSeen.get(c.id))));
await new Promise((r) => setTimeout(r, 4000));
let replayOk = 0;
let replayed = 0;
for (const c of back) {
  const since = lastSeen.get(c.id);
  const contiguous = c.seqs.length > 0 && c.seqs[0] === since + 1 && c.seqs.every((s, i) => i === 0 || s === c.seqs[i - 1] + 1);
  if (contiguous) replayOk++;
  replayed += c.seqs.length;
}
console.log(`replay contiguous        ${replayOk}/${back.length} clients (missed balls first, then live, no gaps or dupes)`);
console.log(`balls received after reconnect  ${replayed}`);

const pass = seqs.length > 0 && back.length > 0 && missing === 0 && ordered && over1s === 0 && replayOk === back.length;
console.log(`\nRESULT: ${pass ? 'PASS' : 'FAIL'}\n`);
[...clients, ...back].forEach((c) => c.ws.terminate());
process.exit(pass ? 0 : 1);
