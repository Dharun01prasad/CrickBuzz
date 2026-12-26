// Contract tests for the hackathon API, runnable against any deployment.
// Usage: BASE_URL=https://... [ADMIN_EMAIL=.. ADMIN_PASSWORD=..] node scripts/contract.mjs
import WebSocket from 'ws';

const BASE = (process.env.BASE_URL ?? process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const results = [];
const rnd = Math.random().toString(36).slice(2, 8);

async function call(method, path, { body, token } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not json */
  }
  return { status: res.status, json, headers: res.headers };
}

async function check(name, fn) {
  try {
    await fn();
    results.push([name, true]);
    console.log(`  ✓ ${name}`);
  } catch (e) {
    results.push([name, false, e.message]);
    console.log(`  ✗ ${name}\n      ${e.message}`);
  }
}

function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

console.log(`\nContract tests → ${BASE}\n`);

let fan, fan2, admin;

await check('GET /api/health → {status:"ok"}', async () => {
  const r = await call('GET', '/api/health');
  expect(r.status === 200 && r.json?.status === 'ok', `got ${r.status} ${JSON.stringify(r.json)}`);
});

await check('POST /api/auth/signup → {token,user} with role fan', async () => {
  const r = await call('POST', '/api/auth/signup', { body: { email: `ct-${rnd}@example.com`, password: 'password123', name: 'Contract Fan' } });
  expect(r.status === 200 || r.status === 201, `status ${r.status}`);
  expect(typeof r.json.token === 'string' && r.json.user?.role === 'fan', JSON.stringify(r.json));
  fan = r.json.token;
  const r2 = await call('POST', '/api/auth/signup', { body: { email: `ct2-${rnd}@example.com`, password: 'password123', name: 'Contract Fan 2', role: 'admin' } });
  expect(r2.json.user.role === 'fan', 'role from request body must be ignored');
  fan2 = r2.json.token;
});

await check('POST /api/auth/login → {token,user}; wrong password → 401', async () => {
  const r = await call('POST', '/api/auth/login', { body: { email: `ct-${rnd}@example.com`, password: 'password123' } });
  expect(r.status === 200 && r.json.token && r.json.user, `status ${r.status}`);
  const bad = await call('POST', '/api/auth/login', { body: { email: `ct-${rnd}@example.com`, password: 'nope-nope' } });
  expect(bad.status === 401, `wrong password gave ${bad.status}`);
});

if (process.env.ADMIN_EMAIL) {
  const r = await call('POST', '/api/auth/login', { body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } });
  admin = r.json?.token;
}

let lastSeq = 0;
await check('GET /api/matches includes the live demo match', async () => {
  const r = await call('GET', '/api/matches');
  const demo = r.json?.matches?.find((m) => m.id === 'demo');
  expect(r.status === 200 && demo, JSON.stringify(r.json).slice(0, 200));
  lastSeq = demo.lastSeq;
});

await check('GET /api/matches/demo/balls?since=<seq> → every ball after seq, in order', async () => {
  const since = Math.max(0, lastSeq - 20);
  const r = await call('GET', `/api/matches/demo/balls?since=${since}`);
  const balls = r.json?.balls;
  expect(Array.isArray(balls) && balls.length >= Math.min(20, lastSeq), `got ${balls?.length}`);
  balls.forEach((b, i) => expect(b.seq === since + 1 + i, `gap at index ${i}: ${b.seq}`));
});

await check('demo match is live: at least one ball every 3 s', async () => {
  const a = (await call('GET', '/api/matches/demo')).json.match.lastSeq;
  await new Promise((r) => setTimeout(r, 3200));
  const b = (await call('GET', '/api/matches/demo')).json.match.lastSeq;
  expect(b > a, `lastSeq did not move (${a} → ${b})`);
});

await check('WebSocket /ws?matchId=demo&since=<seq> replays missed balls then streams live, type "ball", increasing seq', async () => {
  const since = Math.max(0, (await call('GET', '/api/matches/demo')).json.match.lastSeq - 5);
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
  const seqs = [];
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`only got ${seqs.length} balls: ${seqs.join(',')}`)), 12000);
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'ball') seqs.push(m.seq);
      if (seqs.length >= 7) {
        clearTimeout(t);
        resolve();
      }
    });
    ws.on('error', reject);
  });
  ws.close();
  seqs.forEach((s, i) => expect(s === since + 1 + i, `expected ${since + 1 + i}, got ${s}`));
});

await check('POST predictions: 201, duplicate rejected, invalid bucket 400, no auth 401', async () => {
  // During the last over of a match there is no next over to predict: wait for the next one.
  let open = null;
  let m = null;
  for (let i = 0; i < 30 && !open; i++) {
    m = (await call('GET', '/api/matches/demo')).json.match;
    open = m.predictionOpenFor;
    if (!open) await new Promise((r) => setTimeout(r, 1000));
  }
  expect(open, 'no open over within 30 s');
  const target = open.over + 1 < m.formatOvers ? { innings: open.innings, over: open.over + 1 } : open;
  const r = await call('POST', '/api/matches/demo/predictions', { token: fan, body: { ...target, bucket: '6-10' } });
  expect(r.status === 201, `first prediction gave ${r.status} ${JSON.stringify(r.json)}`);
  const dup = await call('POST', '/api/matches/demo/predictions', { token: fan, body: { ...target, bucket: '11+' } });
  expect(dup.status === 409, `duplicate gave ${dup.status}`);
  const bad = await call('POST', '/api/matches/demo/predictions', { token: fan, body: { ...target, bucket: '3-4' } });
  expect(bad.status === 400, `bad bucket gave ${bad.status}`);
  const anon = await call('POST', '/api/matches/demo/predictions', { body: { ...target, bucket: '0-5' } });
  expect(anon.status === 401, `no auth gave ${anon.status}`);
});

await check('prediction for an over that already started is locked', async () => {
  const balls = (await call('GET', `/api/matches/demo/balls?since=${Math.max(0, lastSeq - 1)}`)).json.balls;
  const last = (await call('GET', '/api/matches/demo/recent?limit=1')).json.balls[0];
  const r = await call('POST', '/api/matches/demo/predictions', { token: fan2, body: { innings: last.innings, over: last.over, bucket: '0-5' } });
  expect(r.status === 409, `started over gave ${r.status} (${balls.length})`);
});

await check('GET /api/matches/demo/leaderboard', async () => {
  const r = await call('GET', '/api/matches/demo/leaderboard');
  expect(r.status === 200 && Array.isArray(r.json.leaderboard), `status ${r.status}`);
});

await check('POST chat: 201, abuse → 422, 6th message in 10 s → 429', async () => {
  const ok = await call('POST', '/api/matches/demo/chat', { token: fan2, body: { text: 'What a match this is!' } });
  expect(ok.status === 201, `chat gave ${ok.status}`);
  const abuse = await call('POST', '/api/matches/demo/chat', { token: fan2, body: { text: 'you are a f*cking idiot umpire' } });
  expect(abuse.status === 422, `abuse gave ${abuse.status}`);
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await call('POST', '/api/matches/demo/chat', { token: fan2, body: { text: `spam ${i}` } })).status);
  expect(statuses.includes(429), `no 429 in ${statuses}`);
});

await check('POST ask: grounded answer for "who is the top scorer?", refusal for out-of-data', async () => {
  const r = await call('POST', '/api/matches/demo/ask', { token: fan, body: { question: 'Who is the top scorer?' } });
  expect(r.status === 200 && typeof r.json.answer === 'string' && r.json.answer.length > 5, JSON.stringify(r.json));
  const no = await call('POST', '/api/matches/demo/ask', { token: fan, body: { question: "What is the top scorer's IPL career average?" } });
  expect(/can only answer|doesn't cover|not in/i.test(no.json.answer), `did not refuse: ${no.json.answer}`);
});

await check('POST simulate: 401 anonymous, 403 fan' + (admin ? ', 200 admin' : ''), async () => {
  expect((await call('POST', '/api/matches/demo/simulate', { body: {} })).status === 401, 'anonymous not 401');
  expect((await call('POST', '/api/matches/demo/simulate', { token: fan, body: {} })).status === 403, 'fan not 403');
  if (admin) {
    const r = await call('POST', '/api/matches/demo/simulate', { token: admin, body: { action: 'step' } });
    expect(r.status === 200 || r.status === 202, `admin gave ${r.status}`);
  }
});

const passed = results.filter((r) => r[1]).length;
console.log(`\n${passed}/${results.length} passed\n`);
process.exit(passed === results.length ? 0 : 1);
