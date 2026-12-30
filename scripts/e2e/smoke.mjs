#!/usr/bin/env node
/**
 * M4 Smoke Test against a running `npm start` server (default http://localhost:8080).
 * Usage: node scripts/e2e/smoke.mjs [BASE_URL]
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpuInput, createMatch, MAX_TICKS, step } from '../../src/sim/index.ts';

const BASE = (process.argv[2] ?? process.env.BASE_URL ?? 'http://localhost:8080').replace(/\/$/, '');

async function main() {
  // 1. Health check & static pages
  const health = await fetch(`${BASE}/api/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const indexHtml = await fetch(`${BASE}/`);
  assert.equal(indexHtml.status, 200);
  assert.ok((await indexHtml.text()).includes('QRCode Fighter'));

  const viewerHtml = await fetch(`${BASE}/viewer.html`);
  assert.equal(viewerHtml.status, 200);

  // 2. Signup
  const signup = await fetch(`${BASE}/api/players`, { method: 'POST' });
  assert.equal(signup.status, 201);
  const { playerId, token } = await signup.json();
  assert.ok(playerId && token);

  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  // 3. Initial /api/me -> balance 5, 0 fighters
  const me1 = await (await fetch(`${BASE}/api/me`, { headers: authHeaders })).json();
  assert.equal(me1.balance, 5);
  assert.equal(me1.fighters.length, 0);

  // 4. Scan QR -> balance 4, 1 fighter
  const hash = createHash('sha256').update(`smoke-${Date.now()}`).digest('hex');
  const scanRes = await fetch(`${BASE}/api/scans`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ qrHash: hash }),
  });
  assert.equal(scanRes.status, 200);
  const scan = await scanRes.json();
  assert.equal(scan.charged, true);
  assert.equal(scan.balance, 4);

  // 5. Start CPU match & submit authoritative replay
  const matchRes = await fetch(`${BASE}/api/matches`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ fighterId: scan.fighter.id, mode: 'free' }),
  });
  assert.equal(matchRes.status, 201);
  const started = await matchRes.json();

  let state = createMatch({ fighters: started.fighters, seed: started.seed });
  const inputs = [];
  while (state.winner === null && state.tick < MAX_TICKS) {
    const inA = cpuInput(state, 0);
    const inB = cpuInput(state, 1);
    inputs.push(inA);
    state = step(state, [inA, inB]);
  }
  assert.notEqual(state.winner, null);

  const settleRes = await fetch(`${BASE}/api/matches/${started.matchId}/result`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ inputs }),
  });
  // Immediate submission of a multi-second replay must either settle (if <2s) or return 425 too_early
  assert.ok(settleRes.status === 200 || settleRes.status === 425, `unexpected status ${settleRes.status}`);
  const settled = await settleRes.json();
  if (settleRes.status === 200) {
    assert.ok(settled.gainedXp === 100 || settled.gainedXp === 40);
  } else {
    assert.equal(settled.error, 'too_early');
  }

  // 6. Delete fighter
  const delRes = await fetch(`${BASE}/api/fighters/${scan.fighter.id}`, {
    method: 'DELETE',
    headers: authHeaders,
  });
  assert.equal(delRes.status, 200);

  console.log(`M4 smoke OK against ${BASE} (player=${playerId}, settleStatus=${settleRes.status})`);
}

main().catch((err) => {
  console.error('M4 smoke FAILED:', err);
  process.exit(1);
});
