import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Firestore } from '@google-cloud/firestore';
import { describe, expect, it } from 'vitest';
import { generateFighter, qrHash, SAMPLE_QR_HASH, signatureSlot } from '../gen/generate.ts';
import { cpuInput, createMatch, MAX_TICKS, step, TICKS_PER_SECOND } from '../sim/index.ts';
import type { Input } from '../sim/index.ts';
import { ServerFighterSource } from '../client/serverFighterSource.ts';
import type { StorageLike } from '../client/fighterSource.ts';
import { createRequestHandler, createServerApp } from './app.ts';
import { FirestoreStore } from './firestoreStore.ts';
import { MemoryStore } from './memoryStore.ts';
import { defineStoreContractTests } from './storeContract.ts';

const SERVER_ENTRY = fileURLToPath(new URL('./index.ts', import.meta.url));

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
}

// 1. Run shared store contract tests against MemoryStore
defineStoreContractTests('MemoryStore', () => new MemoryStore(), true);

// 2. Run identical store contract tests against FirestoreStore when FIRESTORE_EMULATOR_HOST is set
defineStoreContractTests(
  'FirestoreStore (emulator)',
  () => new FirestoreStore(new Firestore({ projectId: 'qrf-test-emulator' })),
  Boolean(process.env.FIRESTORE_EMULATOR_HOST),
);

// 3. Full HTTP API + ServerFighterSource integration tests (in-process fetch adapter, zero socket deps)
describe('M4 HTTP API & replay settlement', () => {
  const store = new MemoryStore();
  let currentTime = Date.UTC(2026, 6, 1, 4, 0, 0);
  const dispatch = createRequestHandler({
    store,
    genSecret: 'm4-test-server-secret',
    now: () => currentTime,
    silentLog: true,
  });

  function makeFetch(): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      const headers: Record<string, string | undefined> = {};
      if (init?.headers) {
        const h = new Headers(init.headers);
        h.forEach((v, k) => {
          headers[k.toLowerCase()] = v;
        });
      }
      const rawBody =
        typeof init?.body === 'string' ? Buffer.from(init.body, 'utf8') : Buffer.alloc(0);

      const res = await dispatch({ method, url, headers, rawBody });
      return new Response(new Uint8Array(res.body), {
        status: res.status,
        headers: res.headers,
      });
    }) as typeof fetch;
  }

  async function signupPlayer(): Promise<{ playerId: string; token: string }> {
    const res = await makeFetch()('/api/players', { method: 'POST' });
    expect(res.status).toBe(201);
    return (await res.json()) as { playerId: string; token: string };
  }

  it('serves GET /api/health with 200 {ok:true} without auth or store access', async () => {
    const res = await makeFetch()('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('rejects unauthenticated requests and invalid qrHash with clean {error: code} JSON', async () => {
    const f = makeFetch();
    const noAuth = await f('/api/me');
    expect(noAuth.status).toBe(401);
    expect(await noAuth.json()).toEqual({ error: 'unauthorized' });

    const { token } = await signupPlayer();
    const badScan = await f('/api/scans', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ qrHash: 'NOT-HEX' }),
    });
    expect(badScan.status).toBe(400);
    expect(await badScan.json()).toEqual({ error: 'invalid_qr_hash' });
  });

  it('handles 20 concurrent scans of the same QR via API (1 charge, 1 fighter)', async () => {
    const f = makeFetch();
    const { token } = await signupPlayer();
    const hash = qrHash('http-same-qr');

    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        f('/api/scans', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ qrHash: hash }),
        }).then((r) => r.json() as Promise<{ charged: boolean; balance: number }>),
      ),
    );

    expect(responses.filter((r) => r.charged)).toHaveLength(1);

    const meRes = await f('/api/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const me = (await meRes.json()) as { balance: number; fighters: unknown[] };
    expect(me.balance).toBe(4);
    expect(me.fighters).toHaveLength(1);
  });

  it('never allows negative balance on 10 concurrent scans of different QRs via API', async () => {
    const f = makeFetch();
    const { token } = await signupPlayer();

    const statuses = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        f('/api/scans', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ qrHash: qrHash(`http-diff-${i}`) }),
        }).then((r) => r.status),
      ),
    );

    expect(statuses.filter((s) => s === 200)).toHaveLength(5);
    expect(statuses.filter((s) => s === 402)).toHaveLength(5);

    const meRes = await f('/api/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const me = (await meRes.json()) as { balance: number; fighters: unknown[] };
    expect(me.balance).toBe(0);
    expect(me.fighters).toHaveLength(5);
  });

  it('rejects forged/unfinished/foreign/expired match settlements and settles valid replay once via ServerFighterSource', async () => {
    const clientA = new ServerFighterSource('', new MemoryStorage(), makeFetch());
    const clientB = new ServerFighterSource('', new MemoryStorage(), makeFetch());

    const scanA = await clientA.scan(qrHash('replay-fighter-A'));
    expect(scanA.charged).toBe(true);
    expect(clientA.getBalance()).toBe(4);

    await clientB.list();

    const started = await clientA.startCpuMatch(scanA.fighter.id, 'free');

    // 1) Forged short/unfinished inputs -> rejected (400 match_not_finished), no XP
    await expect(clientA.submitCpuMatchResult(started.matchId, [0, 0, 0])).rejects.toMatchObject({
      code: 'match_not_finished',
      status: 400,
    });

    // 2) Another player trying to settle player A's matchId -> 404 match_not_found
    await expect(clientB.submitCpuMatchResult(started.matchId, [0, 0, 0])).rejects.toMatchObject({
      code: 'match_not_found',
      status: 404,
    });

    // 3) Real complete match replay
    let state = createMatch({
      fighters: started.fighters,
      seed: started.seed,
      singleSpecial: started.singleSpecial,
      signatureRule: started.signatureRule ?? 1,
    });
    const inputs: Input[] = [];
    while (state.winner === null && state.tick < MAX_TICKS) {
      const inA = cpuInput(state, 0);
      const inB = cpuInput(state, 1, started.cpuSkill);
      inputs.push(inA);
      state = step(state, [inA, inB]);
    }
    expect(state.winner).not.toBeNull();

    // 3a) Submitting before real elapsed time (now - createdAt < tick/60s - 2s) -> 425 too_early, NO XP
    if (state.tick > TICKS_PER_SECOND * 3) {
      await expect(clientA.submitCpuMatchResult(started.matchId, inputs)).rejects.toMatchObject({
        code: 'too_early',
        status: 425,
      });
    }

    // 3b) Advance wall clock to match replay duration -> settles & awards XP
    currentTime += Math.ceil((state.tick / TICKS_PER_SECOND) * 1000);
    const settled1 = await clientA.submitCpuMatchResult(started.matchId, inputs);
    const expectedOutcome =
      state.winner === 0 ? 'win' : state.winner === 1 ? 'loss' : 'draw';
    expect(settled1.outcome).toBe(expectedOutcome);
    expect(settled1.gainedXp).toBe(expectedOutcome === 'win' ? 100 : 40);

    // 4) Resend same matchId -> returns identical result, NO extra XP
    const settled2 = await clientA.submitCpuMatchResult(started.matchId, inputs);
    expect(settled2).toEqual(settled1);

    const listA = await clientA.list();
    expect(listA[0]!.level).toBe(settled1.fighter.level);
    expect(listA[0]!.xp).toBe(settled1.fighter.xp);

    // 5) Expired match (> 10 minutes) -> 410 match_expired
    const started2 = await clientA.startCpuMatch(scanA.fighter.id, 'fair');
    currentTime += 11 * 60 * 1000;
    await expect(clientA.submitCpuMatchResult(started2.matchId, [0])).rejects.toMatchObject({
      code: 'match_expired',
      status: 410,
    });
  });

  it('allows 20 consecutive POST /api/players from the same source with unique playerId/token and balance 5', async () => {
    const f = makeFetch();
    const playerIds = new Set<string>();
    const tokens = new Set<string>();

    for (let i = 0; i < 20; i += 1) {
      const res = await f('/api/players', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.99' },
      });
      expect(res.status).toBe(201);
      const { playerId, token } = (await res.json()) as { playerId: string; token: string };
      playerIds.add(playerId);
      tokens.add(token);

      const meRes = await f('/api/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(meRes.status).toBe(200);
      const me = (await meRes.json()) as { playerId: string; balance: number };
      expect(me.playerId).toBe(playerId);
      expect(me.balance).toBe(5);
    }

    expect(playerIds.size).toBe(20);
    expect(tokens.size).toBe(20);
  });

  it('refuses to start in production mode when GEN_SECRET or FIRESTORE_DATABASE is unset', () => {
    const noSecret = spawnSync(process.execPath, [SERVER_ENTRY], {
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production', GEN_SECRET: '', FIRESTORE_DATABASE: 'qrcode-fighter' },
    });
    expect(noSecret.status).not.toBe(0);
    expect(noSecret.stderr).toContain('GEN_SECRET');

    const noDb = spawnSync(process.execPath, [SERVER_ENTRY], {
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production', GEN_SECRET: 'prod-secret', FIRESTORE_DATABASE: '' },
    });
    expect(noDb.status).not.toBe(0);
    expect(noDb.stderr).toContain('FIRESTORE_DATABASE');
  });

  it('rejects malformed entity IDs (bad %, /, __reserved__, .., too long) with 400/404, never 500', async () => {
    const f = makeFetch();
    const { token } = await signupPlayer();
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const badIds = ['%E0%A4%A', '__reserved__', '..', 'a/b', 'x'.repeat(100)];
    for (const id of badIds) {
      const delRes = await f(`/api/fighters/${id}`, { method: 'DELETE', headers });
      expect([400, 404]).toContain(delRes.status);

      const resMatch = await f(`/api/matches/${id}/result`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ inputs: [0] }),
      });
      expect([400, 404]).toContain(resMatch.status);

      const createRes = await f('/api/matches', {
        method: 'POST',
        headers,
        body: JSON.stringify({ fighterId: id, mode: 'free' }),
      });
      expect([400, 404]).toContain(createRes.status);
    }
  });

  it('supports challenge cards (QRFC1:) without leaking qrHash/playerId, rejects tampered cards 400, and settles challenge matches', async () => {
    const srcA = new ServerFighterSource('', new MemoryStorage(), makeFetch());
    const srcB = new ServerFighterSource('', new MemoryStorage(), makeFetch());

    const scanA = await srcA.scan(qrHash('card-owner-a'));
    const scanB = await srcB.scan(qrHash('card-challenger-b'));
    expect(srcB.getBalance()).toBe(4);

    // Export challenge card for A's fighter
    const card = await srcA.createChallengeCard(scanA.fighter.id);
    expect(card.startsWith('QRFC1:')).toBe(true);

    // Payload must NOT contain qrHash or playerId
    const payloadB64 = card.slice('QRFC1:'.length).split('.')[0]!;
    const decodedPayload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(decodedPayload.qrHash).toBeUndefined();
    expect(decodedPayload.playerId).toBeUndefined();
    expect(decodedPayload.characterId).toBe(scanA.fighter.characterId);
    expect(decodedPayload.level).toBe(1);

    // Verify valid card
    const verified = await srcB.verifyChallengeCard(card);
    expect(verified.fighter.characterId).toBe(scanA.fighter.characterId);
    expect(verified.level).toBe(1);

    // Tampered signature / malformed card -> 400 invalid_challenge_card
    const tamperedSig = `${card.slice(0, -1)}${card.endsWith('A') ? 'B' : 'A'}`;
    await expect(srcB.verifyChallengeCard(tamperedSig)).rejects.toMatchObject({
      code: 'invalid_challenge_card',
      status: 400,
    });
    await expect(srcB.startCpuMatch(scanB.fighter.id, 'free', tamperedSig)).rejects.toMatchObject({
      code: 'invalid_challenge_card',
      status: 400,
    });
    await expect(srcB.verifyChallengeCard('QRFC1:not-valid')).rejects.toMatchObject({
      code: 'invalid_challenge_card',
      status: 400,
    });

    // B challenges A's card -> does NOT charge scan, does NOT add A's fighter to B's collection, settles XP normally
    const started = await srcB.startCpuMatch(scanB.fighter.id, 'free', card);
    expect(started.fighters[1].fighter.characterId).toBe(scanA.fighter.characterId);
    expect(started.fighters[1].fighter.base).toEqual(scanA.fighter.base);

    let simState = createMatch({
      fighters: started.fighters,
      seed: started.seed,
      singleSpecial: started.singleSpecial,
      signatureRule: started.signatureRule ?? 1,
    });
    const inputs: Input[] = [];
    while (simState.winner === null && inputs.length < MAX_TICKS) {
      const myIn = 0;
      inputs.push(myIn);
      simState = step(simState, [myIn, cpuInput(simState, 1, started.cpuSkill)]);
    }
    expect(simState.winner).not.toBeNull();
    currentTime += Math.ceil((simState.tick / TICKS_PER_SECOND) * 1000) + 1000;

    const settled = await srcB.submitCpuMatchResult(started.matchId, inputs);
    expect(settled.gainedXp).toBeGreaterThan(0);
    expect(settled.cpuSkill).toEqual({ old: 0, new: 0 });

    const bList = await srcB.list();
    expect(bList).toHaveLength(1); // A's fighter was NOT added to B's collection
    expect(srcB.getBalance()).toBe(4); // no scan charged
  });

  it('supports one-time transfer codes (QRFM1:) via HTTP & ServerFighterSource and rejects invalid format 400', async () => {
    const srcA = new ServerFighterSource('', new MemoryStorage(), makeFetch());
    const srcB = new ServerFighterSource('', new MemoryStorage(), makeFetch());

    const scanA = await srcA.scan(qrHash('transfer-http-fighter'));
    const { code, expiresAt } = await srcA.createTransferCode(scanA.fighter.id);
    expect(code.startsWith('QRFM1:')).toBe(true);
    expect(code.length).toBe('QRFM1:'.length + 64);
    expect(expiresAt).toBeGreaterThan(currentTime);

    // Invalid format -> 400
    await expect(srcB.redeemTransferCode('QRFM1:short')).rejects.toMatchObject({
      code: 'invalid_transfer_code',
      status: 400,
    });

    // B redeems -> fighter moves from A to B
    const received = await srcB.redeemTransferCode(code);
    expect(received.id).toBe(scanA.fighter.id);
    expect(await srcA.list()).toHaveLength(0);
    expect(await srcB.list()).toHaveLength(1);

    // Second redemption -> 409
    await expect(srcB.redeemTransferCode(code)).rejects.toMatchObject({
      code: 'transfer_already_redeemed',
      status: 409,
    });
  });

  it('returns isNew=true on first free sample QR scan and isNew=false on repeat via ServerFighterSource', async () => {
    const src = new ServerFighterSource('', new MemoryStorage(), makeFetch());

    const first = await src.scan(SAMPLE_QR_HASH);
    expect(first.isNew).toBe(true);
    expect(first.charged).toBe(false);
    expect(first.balance).toBe(5);

    const repeat = await src.scan(SAMPLE_QR_HASH);
    expect(repeat.isNew).toBe(false);
    expect(repeat.charged).toBe(false);
    expect(repeat.balance).toBe(5);
  });

  it('upgrades legacy (69b073a) MemoryStore accounts without rescan_grants: free rescan after delete, paid rescan after transfer, ledger never overwritten', async () => {
    const legacyStore = new MemoryStore();
    const now = Date.UTC(2026, 7, 10, 4, 0, 0);
    const pid = 'p_legacy_mem';
    const p2 = 'p_legacy_mem_rx';
    const hash = qrHash('legacy-mem-fighter');
    const fid = `f_${hash.slice(0, 16)}`;
    const gen = generateFighter(hash, 'legacy-secret');

    legacyStore.seedLegacyPlayerWithScan({
      playerId: pid,
      tokenHash: 'th_legacy_mem',
      qrHash: hash,
      fighterId: fid,
      generatedFighter: gen,
      nowMs: now,
    });
    await legacyStore.createPlayer({
      playerId: p2,
      tokenHash: 'th_legacy_mem_rx',
      nowMs: now,
    });

    // Delete & rescan legacy fighter -> free rescan (not charged), balanceCache === ledger sum
    expect(await legacyStore.deleteFighter(pid, fid)).toBe(true);
    const rescan = await legacyStore.scanQr({
      playerId: pid,
      qrHash: hash,
      fighterId: fid,
      generatedFighter: gen,
      nowMs: now + 1000,
    });
    expect(rescan.charged).toBe(false);
    expect(rescan.balance).toBe(4);
    expect(await legacyStore.getLedgerSum(pid)).toBe(4);

    // Transfer legacy fighter out -> rescanning original QR MUST charge -1 and keep balanceCache === ledger sum
    const codeHash = qrHash('legacy-mem-transfer');
    await legacyStore.createTransferCode({ playerId: pid, fighterId: fid, codeHash, nowMs: now + 2000 });
    await legacyStore.redeemTransferCode({ toPlayerId: p2, codeHash, nowMs: now + 2100 });

    const afterTransfer = await legacyStore.scanQr({
      playerId: pid,
      qrHash: hash,
      fighterId: fid,
      generatedFighter: gen,
      nowMs: now + 3000,
    });
    expect(afterTransfer.charged).toBe(true);
    expect(afterTransfer.balance).toBe(3);
    expect(await legacyStore.getLedgerSum(pid)).toBe(3);
  });
});

(process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip)(
  'FirestoreStore legacy (69b073a) upgrade compatibility',
  () => {
    it('treats pre-rescan_grants ledger scan doc as free rescan without overwriting ledger, and charges after transfer', async () => {
      const db = new Firestore({ projectId: 'qrf-test-emulator' });
      const fsStore = new FirestoreStore(db);
      const now = Date.UTC(2026, 7, 11, 4, 0, 0);
      const rand = Math.random().toString(16).slice(2, 10);
      const pid = `p_legacy_fs_${rand}`;
      const p2 = `p_legacy_fs_rx_${rand}`;
      const hash = qrHash(`legacy-fs-fighter-${rand}`);
      const fid = `f_${hash.slice(0, 16)}`;
      const gen = generateFighter(hash, 'legacy-fs-secret');

      // Directly write 69b073a-shaped documents (NO rescan_grants subcollection)
      const legacyScanCreatedAt = now - 86_400_000;
      const scanDocId = `scan:${pid}:${hash}`;
      const pRef = db.collection('players').doc(pid);
      await pRef.set({
        playerId: pid,
        tokenHash: `th_${pid}`,
        createdAt: legacyScanCreatedAt,
        balanceCache: 4,
        fighterCount: 1,
        activeMatches: [],
      });
      await pRef.collection('ledger').doc(`signup:${pid}`).set({
        id: `signup:${pid}`,
        playerId: pid,
        type: 'signup',
        delta: 5,
        idempotencyKey: `signup:${pid}`,
        createdAt: legacyScanCreatedAt,
      });
      await pRef.collection('ledger').doc(scanDocId).set({
        id: scanDocId,
        playerId: pid,
        type: 'consume',
        delta: -1,
        idempotencyKey: scanDocId,
        createdAt: legacyScanCreatedAt,
      });
      await pRef.collection('fighters').doc(fid).set({
        ...gen,
        id: fid,
        playerId: pid,
        qrHash: hash,
        level: 1,
        xp: 0,
      });

      await fsStore.createPlayer({
        playerId: p2,
        tokenHash: `th_${p2}`,
        nowMs: now,
      });

      // 1. Delete & rescan legacy fighter -> free rescan, ledger NOT overwritten, balanceCache === ledger sum
      expect(await fsStore.deleteFighter(pid, fid)).toBe(true);
      const rescan = await fsStore.scanQr({
        playerId: pid,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: gen,
        nowMs: now,
      });
      expect(rescan.charged).toBe(false);
      expect(rescan.balance).toBe(4);
      expect(await fsStore.getLedgerSum(pid)).toBe(4);

      const legacyDocAfter = await pRef.collection('ledger').doc(scanDocId).get();
      expect(legacyDocAfter.data()?.createdAt).toBe(legacyScanCreatedAt);

      // 2. Transfer legacy fighter out -> rescanning original QR charges -1 into :1 doc, original doc untouched
      const codeHash = qrHash(`legacy-fs-transfer-${rand}`);
      await fsStore.createTransferCode({ playerId: pid, fighterId: fid, codeHash, nowMs: now + 100 });
      await fsStore.redeemTransferCode({ toPlayerId: p2, codeHash, nowMs: now + 200 });

      const afterTransfer = await fsStore.scanQr({
        playerId: pid,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: gen,
        nowMs: now + 300,
      });
      expect(afterTransfer.charged).toBe(true);
      expect(afterTransfer.balance).toBe(3);
      expect(await fsStore.getLedgerSum(pid)).toBe(3);

      const legacyDocFinal = await pRef.collection('ledger').doc(scanDocId).get();
      expect(legacyDocFinal.data()?.createdAt).toBe(legacyScanCreatedAt);
      const epoch1Doc = await pRef.collection('ledger').doc(`${scanDocId}:1`).get();
      expect(epoch1Doc.exists).toBe(true);
      expect(epoch1Doc.data()?.delta).toBe(-1);
    });
  },
);

function rawTcpSend(port: number, payload: string, abortAfterMs?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      socket.write(payload);
      if (abortAfterMs !== undefined) {
        setTimeout(() => {
          socket.destroy();
          resolve('ABORTED');
        }, abortAfterMs);
      }
    });
    let data = '';
    socket.on('data', (chunk) => {
      data += chunk.toString('utf8');
    });
    socket.on('end', () => resolve(data));
    socket.on('close', () => resolve(data));
    socket.on('error', (err) => {
      if (abortAfterMs !== undefined) {
        resolve('ABORTED');
      } else {
        reject(err);
      }
    });
  });
}

function httpGetJson(port: number, path: string): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, body: JSON.parse(buf) });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function httpPostLarge(port: number, path: string, body: Buffer): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body.length,
        },
      },
      (res) => {
        let buf = '';
        res.on('data', (c) => { buf += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: buf }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

describe('Real HTTP/TCP socket crash hardening', () => {
  it('survives >128KB POST (413), malformed GET //[ (400), and mid-upload disconnect, then serves /api/health 200', async () => {
    const srv = createServerApp({
      store: new MemoryStore(),
      genSecret: 'socket-hardening-secret',
      silentLog: true,
    });

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const { port } = srv.address() as AddressInfo;

    try {
      // (a) Oversized POST body (>128KB) -> 413 payload_too_large, no crash
      const bigBody = Buffer.alloc(200 * 1024, 0x61);
      const res413 = await httpPostLarge(port, '/api/scans', bigBody);
      expect(res413.status).toBe(413);
      expect(JSON.parse(res413.body)).toEqual({ error: 'payload_too_large' });

      // (b) Malformed request line 'GET //[' -> 400 invalid_url, no crash
      const rawBadUrl = await rawTcpSend(
        port,
        'GET //[ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n',
      );
      expect(rawBadUrl).toContain('400');

      // (c) Mid-upload client disconnect (Error: aborted) -> no crash
      await rawTcpSend(
        port,
        'POST /api/scans HTTP/1.1\r\nHost: localhost\r\nContent-Length: 5000\r\n\r\n{"partial":true',
        30,
      );

      // Server must still be healthy and respond 200 {ok:true}
      const health = await httpGetJson(port, '/api/health');
      expect(health.status).toBe(200);
      expect(health.body).toEqual({ ok: true });
    } finally {
      await new Promise<void>((resolve, reject) => srv.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it('serves /sprites/*.webp, /stage/*.webp (image/webp) and /sfx/*.flac (audio/flac)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qrf-webp-test-'));
    try {
      mkdirSync(join(dir, 'sprites'), { recursive: true });
      mkdirSync(join(dir, 'stage'), { recursive: true });
      mkdirSync(join(dir, 'sfx'), { recursive: true });
      const dummyWebp = Buffer.from('RIFF\x1a\x00\x00\x00WEBPVP8L', 'binary');
      const dummyFlac = Buffer.from('fLaC\x00\x00\x00\x22', 'binary');
      writeFileSync(join(dir, 'sprites/forge.webp'), dummyWebp);
      writeFileSync(join(dir, 'stage/sky.webp'), dummyWebp);
      writeFileSync(join(dir, 'sfx/sfx.flac'), dummyFlac);

      const handle = createRequestHandler({
        store: new MemoryStore(),
        genSecret: 'webp-mime-secret',
        staticDir: dir,
        silentLog: true,
      });

      const spriteRes = await handle({
        method: 'GET',
        url: '/sprites/forge.webp',
        headers: {},
        rawBody: Buffer.alloc(0),
      });
      expect(spriteRes.status).toBe(200);
      expect(spriteRes.headers['Content-Type']).toBe('image/webp');
      expect(spriteRes.body.equals(dummyWebp)).toBe(true);

      const stageRes = await handle({
        method: 'GET',
        url: '/stage/sky.webp',
        headers: {},
        rawBody: Buffer.alloc(0),
      });
      expect(stageRes.status).toBe(200);
      expect(stageRes.headers['Content-Type']).toBe('image/webp');
      expect(stageRes.body.equals(dummyWebp)).toBe(true);

      const flacRes = await handle({
        method: 'GET',
        url: '/sfx/sfx.flac',
        headers: {},
        rawBody: Buffer.alloc(0),
      });
      expect(flacRes.status).toBe(200);
      expect(flacRes.headers['Content-Type']).toBe('audio/flac');
      expect(flacRes.body.equals(dummyFlac)).toBe(true);

      const dummyMp3 = Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00', 'binary');
      writeFileSync(join(dir, 'sfx/voice.mp3'), dummyMp3);
      const mp3Res = await handle({
        method: 'GET',
        url: '/sfx/voice.mp3',
        headers: {},
        rawBody: Buffer.alloc(0),
      });
      expect(mp3Res.status).toBe(200);
      expect(mp3Res.headers['Content-Type']).toBe('audio/mpeg');
      expect(mp3Res.body.equals(dummyMp3)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces server-decided cpuSkill on POST /api/matches, validates cpuSkillSupported flag, and keeps legacy clients at skill 10', async () => {
    let clock = Date.UTC(2026, 8, 1, 4, 0, 0);
    const store = new MemoryStore();
    const handle = createRequestHandler({
      store,
      genSecret: 'cpu-skill-api-secret',
      now: () => clock,
      silentLog: true,
    });

    const pRes = await handle({
      method: 'POST',
      url: '/api/players',
      headers: {},
      rawBody: Buffer.alloc(0),
    });
    const { token } = JSON.parse(pRes.body.toString('utf8')) as { token: string };
    const auth = { authorization: `Bearer ${token}` };

    const sRes = await handle({
      method: 'POST',
      url: '/api/scans',
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ qrHash: SAMPLE_QR_HASH })),
    });
    const { fighter } = JSON.parse(sRes.body.toString('utf8')) as { fighter: { id: string } };

    // 1. Non-boolean cpuSkillSupported -> 400 invalid_cpu_skill_flag
    const badFlag = await handle({
      method: 'POST',
      url: '/api/matches',
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ fighterId: fighter.id, mode: 'free', cpuSkillSupported: 'yes' })),
    });
    expect(badFlag.status).toBe(400);
    expect(JSON.parse(badFlag.body.toString('utf8'))).toEqual({ error: 'invalid_cpu_skill_flag' });

    // 2. Legacy client (no cpuSkillSupported) -> omits cpuSkill in response
    const legacyMatch = await handle({
      method: 'POST',
      url: '/api/matches',
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ fighterId: fighter.id, mode: 'free' })),
    });
    expect(legacyMatch.status).toBe(201);
    const legacyBody = JSON.parse(legacyMatch.body.toString('utf8')) as Record<string, unknown>;
    expect('cpuSkill' in legacyBody).toBe(false);

    // 3. New client with cpuSkillSupported: true (and spoofed cpuSkill: 9 ignored!) -> returns server-decided cpuSkill: 0
    const newMatch = await handle({
      method: 'POST',
      url: '/api/matches',
      headers: auth,
      rawBody: Buffer.from(
        JSON.stringify({ fighterId: fighter.id, mode: 'free', cpuSkillSupported: true, cpuSkill: 9 }),
      ),
    });
    expect(newMatch.status).toBe(201);
    const newBody = JSON.parse(newMatch.body.toString('utf8')) as {
      matchId: string;
      seed: number;
      fighters: [Parameters<typeof createMatch>[0]['fighters'][0], Parameters<typeof createMatch>[0]['fighters'][1]];
      cpuSkill: number;
    };
    expect(newBody.cpuSkill).toBe(0);

    // Replay with skill 0 so player wins, settle, and verify skill advances 0 -> 1
    let st = createMatch({ fighters: newBody.fighters, seed: newBody.seed });
    const inputs: Input[] = [];
    while (st.winner === null && st.tick < MAX_TICKS) {
      const inA = cpuInput(st, 0, 10); // strong P1 beats skill-0 CPU
      const inB = cpuInput(st, 1, 0);
      inputs.push(inA);
      st = step(st, [inA, inB]);
    }
    expect(st.winner).toBe(0);
    clock += Math.ceil((st.tick / TICKS_PER_SECOND) * 1000) + 1000;

    const resSettle = await handle({
      method: 'POST',
      url: `/api/matches/${newBody.matchId}/result`,
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ inputs })),
    });
    expect(resSettle.status).toBe(200);
    const settled = JSON.parse(resSettle.body.toString('utf8')) as {
      outcome: string;
      cpuSkill?: { old: number; new: number };
    };
    expect(settled.outcome).toBe('win');
    expect(settled.cpuSkill).toEqual({ old: 0, new: 1 });

    // 4. singleSpecialSupported validation & single-special replay
    const badSs = await handle({
      method: 'POST',
      url: '/api/matches',
      headers: auth,
      rawBody: Buffer.from(
        JSON.stringify({ fighterId: fighter.id, mode: 'free', singleSpecialSupported: 1 }),
      ),
    });
    expect(badSs.status).toBe(400);
    expect(JSON.parse(badSs.body.toString('utf8'))).toEqual({
      error: 'invalid_single_special_flag',
    });

    const ssMatch = await handle({
      method: 'POST',
      url: '/api/matches',
      headers: auth,
      rawBody: Buffer.from(
        JSON.stringify({
          fighterId: fighter.id,
          mode: 'free',
          cpuSkillSupported: true,
          singleSpecialSupported: true,
        }),
      ),
    });
    expect(ssMatch.status).toBe(201);
    const ssBody = JSON.parse(ssMatch.body.toString('utf8')) as {
      matchId: string;
      seed: number;
      fighters: [Parameters<typeof createMatch>[0]['fighters'][0], Parameters<typeof createMatch>[0]['fighters'][1]];
      cpuSkill: number;
      singleSpecial?: boolean;
    };
    expect(ssBody.singleSpecial).toBe(true);
    expect(ssBody.cpuSkill).toBe(1);

    let ssState = createMatch({
      fighters: ssBody.fighters,
      seed: ssBody.seed,
      singleSpecial: true,
    });
    const ssInputs: Input[] = [];
    while (ssState.winner === null && ssState.tick < MAX_TICKS) {
      const inA = cpuInput(ssState, 0, 9);
      const inB = cpuInput(ssState, 1, ssBody.cpuSkill);
      ssInputs.push(inA);
      ssState = step(ssState, [inA, inB]);
    }
    expect(ssState.winner).not.toBeNull();
    clock += Math.ceil((ssState.tick / TICKS_PER_SECOND) * 1000) + 1000;

    const ssSettle = await handle({
      method: 'POST',
      url: `/api/matches/${ssBody.matchId}/result`,
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ inputs: ssInputs })),
    });
    expect(ssSettle.status).toBe(200);
  });

  it('supports signatureRule 1 (old tab) vs rule 2 (new client) replay divergence and tolerates invalid signatureRuleSupported', async () => {
    const store = new MemoryStore();
    let clock = Date.UTC(2026, 9, 1, 10, 0, 0);
    const secret = 'sig-rule-compat-secret';
    const handle = createRequestHandler({
      store,
      genSecret: secret,
      now: () => clock,
    });

    const pRes = await handle({
      method: 'POST',
      url: '/api/players',
      headers: {},
      rawBody: Buffer.alloc(0),
    });
    const { token } = JSON.parse(pRes.body.toString('utf8')) as { token: string };
    const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    // Find a QR whose fighter picks DIFFERENT signature slots under rule 1 vs rule 2
    let divergeHash = '';
    for (let i = 0; i < 200; i += 1) {
      const h = qrHash(`sig-diverge-${i}`);
      const gen = generateFighter(h, secret);
      if (signatureSlot(gen, 1) !== signatureSlot(gen, 2)) {
        divergeHash = h;
        break;
      }
    }
    expect(divergeHash.length).toBe(64);

    const scanRes = await handle({
      method: 'POST',
      url: '/api/scans',
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ qrHash: divergeHash })),
    });
    expect(scanRes.status).toBe(200);
    const { fighter } = JSON.parse(scanRes.body.toString('utf8')) as {
      fighter: { id: string } & Parameters<typeof signatureSlot>[0];
    };
    const slotR1 = signatureSlot(fighter, 1);
    const slotR2 = signatureSlot(fighter, 2);
    expect(slotR1).not.toBe(slotR2);

    // 1) Invalid signatureRuleSupported values never cause 500 -> safely default to rule 1 (omitted)
    for (const badVal of ['2', 99, null, { v: 2 }, -1]) {
      const r = await handle({
        method: 'POST',
        url: '/api/matches',
        headers: auth,
        rawBody: Buffer.from(
          JSON.stringify({
            fighterId: fighter.id,
            mode: 'free',
            cpuSkillSupported: true,
            singleSpecialSupported: true,
            signatureRuleSupported: badVal,
          }),
        ),
      });
      expect(r.status).toBe(201);
      const body = JSON.parse(r.body.toString('utf8')) as Record<string, unknown>;
      expect('signatureRule' in body).toBe(false);
    }

    // 2) Old tab (only sends singleSpecialSupported: true) -> starts rule 1, fires slotR1, settles 200
    const oldRes = await handle({
      method: 'POST',
      url: '/api/matches',
      headers: auth,
      rawBody: Buffer.from(
        JSON.stringify({
          fighterId: fighter.id,
          mode: 'free',
          cpuSkillSupported: true,
          singleSpecialSupported: true,
        }),
      ),
    });
    expect(oldRes.status).toBe(201);
    const oldBody = JSON.parse(oldRes.body.toString('utf8')) as {
      matchId: string;
      seed: number;
      fighters: [Parameters<typeof createMatch>[0]['fighters'][0], Parameters<typeof createMatch>[0]['fighters'][1]];
      cpuSkill: number;
      singleSpecial?: boolean;
      signatureRule?: 1 | 2;
    };
    expect(oldBody.singleSpecial).toBe(true);
    expect(oldBody.signatureRule).toBeUndefined();

    let stOld = createMatch({
      fighters: oldBody.fighters,
      seed: oldBody.seed,
      singleSpecial: true,
      signatureRule: 1,
    });
    const oldInputs: Input[] = [];
    let firedOldSlot: number | null = null;
    while (stOld.winner === null && stOld.tick < MAX_TICKS) {
      const inA = stOld.tick === 10 ? (1 << 6) | (1 << 4) : cpuInput(stOld, 0, 9);
      const inB = cpuInput(stOld, 1, oldBody.cpuSkill);
      oldInputs.push(inA);
      stOld = step(stOld, [inA, inB]);
      if (stOld.fighters[0].action === 'special' && stOld.fighters[0].specialSlot !== null) {
        firedOldSlot = stOld.fighters[0].specialSlot;
      }
    }
    expect(firedOldSlot).toBe(slotR1);
    expect(stOld.winner).not.toBeNull();
    clock += Math.ceil((stOld.tick / TICKS_PER_SECOND) * 1000) + 1000;
    const oldSettle = await handle({
      method: 'POST',
      url: `/api/matches/${oldBody.matchId}/result`,
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ inputs: oldInputs })),
    });
    expect(oldSettle.status).toBe(200);

    // 3) New client (singleSpecialSupported: true, signatureRuleSupported: 2) -> starts rule 2, fires slotR2, settles 200
    const newRes = await handle({
      method: 'POST',
      url: '/api/matches',
      headers: auth,
      rawBody: Buffer.from(
        JSON.stringify({
          fighterId: fighter.id,
          mode: 'free',
          cpuSkillSupported: true,
          singleSpecialSupported: true,
          signatureRuleSupported: 2,
        }),
      ),
    });
    expect(newRes.status).toBe(201);
    const newBody = JSON.parse(newRes.body.toString('utf8')) as {
      matchId: string;
      seed: number;
      fighters: [Parameters<typeof createMatch>[0]['fighters'][0], Parameters<typeof createMatch>[0]['fighters'][1]];
      cpuSkill: number;
      singleSpecial?: boolean;
      signatureRule?: 1 | 2;
    };
    expect(newBody.singleSpecial).toBe(true);
    expect(newBody.signatureRule).toBe(2);

    let stNew = createMatch({
      fighters: newBody.fighters,
      seed: newBody.seed,
      singleSpecial: true,
      signatureRule: 2,
    });
    const newInputs: Input[] = [];
    let firedNewSlot: number | null = null;
    while (stNew.winner === null && stNew.tick < MAX_TICKS) {
      const inA = stNew.tick === 10 ? (1 << 6) | (1 << 4) : cpuInput(stNew, 0, 9);
      const inB = cpuInput(stNew, 1, newBody.cpuSkill);
      newInputs.push(inA);
      stNew = step(stNew, [inA, inB]);
      if (stNew.fighters[0].action === 'special' && stNew.fighters[0].specialSlot !== null) {
        firedNewSlot = stNew.fighters[0].specialSlot;
      }
    }
    expect(firedNewSlot).toBe(slotR2);
    expect(stNew.winner).not.toBeNull();
    clock += Math.ceil((stNew.tick / TICKS_PER_SECOND) * 1000) + 1000;
    const newSettle = await handle({
      method: 'POST',
      url: `/api/matches/${newBody.matchId}/result`,
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ inputs: newInputs })),
    });
    expect(newSettle.status).toBe(200);
  });

  it('negotiates signatureRule 3, 2, and omitted (1) with buffed moves and settles 200 without 500 on invalid values', async () => {
    const store = new MemoryStore();
    let clock = Date.UTC(2026, 10, 1, 10, 0, 0);
    const secret = 'balance2-server-secret';
    const handle = createRequestHandler({
      store,
      genSecret: secret,
      now: () => clock,
    });

    const pRes = await handle({
      method: 'POST',
      url: '/api/players',
      headers: {},
      rawBody: Buffer.alloc(0),
    });
    const { token } = JSON.parse(pRes.body.toString('utf8')) as { token: string };
    const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    // Find a QR whose fighter gets one of the 4 buffed moves (2/5, 3/5, 4/2, 4/4) under rule 2/3
    const isBuffed = (cid: number, slot: number): boolean =>
      (cid === 2 && slot === 5) ||
      (cid === 3 && slot === 5) ||
      (cid === 4 && (slot === 2 || slot === 4));
    let buffedHash = '';
    for (let i = 0; i < 600; i += 1) {
      const h = qrHash(`bal2-qr-${i}`);
      const g = generateFighter(h, secret);
      if (isBuffed(g.characterId, signatureSlot(g, 3))) {
        buffedHash = h;
        break;
      }
    }
    expect(buffedHash.length).toBe(64);

    const scanRes = await handle({
      method: 'POST',
      url: '/api/scans',
      headers: auth,
      rawBody: Buffer.from(JSON.stringify({ qrHash: buffedHash })),
    });
    expect(scanRes.status).toBe(200);
    const { fighter } = JSON.parse(scanRes.body.toString('utf8')) as {
      fighter: { id: string } & Parameters<typeof signatureSlot>[0];
    };

    // Invalid values -> 201, omit signatureRule (no 500)
    for (const bad of ['3', 4, 0, null, { rule: 3 }]) {
      const r = await handle({
        method: 'POST',
        url: '/api/matches',
        headers: auth,
        rawBody: Buffer.from(
          JSON.stringify({
            fighterId: fighter.id,
            mode: 'free',
            cpuSkillSupported: true,
            singleSpecialSupported: true,
            signatureRuleSupported: bad,
          }),
        ),
      });
      expect(r.status).toBe(201);
      expect('signatureRule' in (JSON.parse(r.body.toString('utf8')) as Record<string, unknown>)).toBe(false);
    }

    // Exercise rule 3, rule 2, and omitted (rule 1) end-to-end
    const cases: Array<{ sent?: unknown; expectedRule: 1 | 2 | 3; expectedProp: 2 | 3 | undefined }> = [
      { sent: 3, expectedRule: 3, expectedProp: 3 },
      { sent: 2, expectedRule: 2, expectedProp: 2 },
      { sent: undefined, expectedRule: 1, expectedProp: undefined },
    ];

    for (const tc of cases) {
      const payload: Record<string, unknown> = {
        fighterId: fighter.id,
        mode: 'free',
        cpuSkillSupported: true,
        singleSpecialSupported: true,
      };
      if (tc.sent !== undefined) payload.signatureRuleSupported = tc.sent;

      const mRes = await handle({
        method: 'POST',
        url: '/api/matches',
        headers: auth,
        rawBody: Buffer.from(JSON.stringify(payload)),
      });
      expect(mRes.status).toBe(201);
      const mBody = JSON.parse(mRes.body.toString('utf8')) as {
        matchId: string;
        seed: number;
        fighters: [Parameters<typeof createMatch>[0]['fighters'][0], Parameters<typeof createMatch>[0]['fighters'][1]];
        cpuSkill: number;
        singleSpecial?: boolean;
        signatureRule?: 1 | 2 | 3;
      };
      expect(mBody.singleSpecial).toBe(true);
      expect(mBody.signatureRule).toBe(tc.expectedProp);

      let st = createMatch({
        fighters: mBody.fighters,
        seed: mBody.seed,
        singleSpecial: true,
        signatureRule: tc.expectedRule,
      });
      if (tc.expectedRule === 3) {
        expect(st.fighters[0].specialRev).toBe(2);
      } else {
        expect('specialRev' in st.fighters[0]).toBe(false);
      }

      const inputs: Input[] = [];
      let firedSlot: number | null = null;
      while (st.winner === null && st.tick < MAX_TICKS) {
        const inA = st.tick === 10 ? (1 << 6) | (1 << 4) : cpuInput(st, 0, 9);
        const inB = cpuInput(st, 1, mBody.cpuSkill);
        inputs.push(inA);
        st = step(st, [inA, inB]);
        if (st.fighters[0].action === 'special' && st.fighters[0].specialSlot !== null) {
          firedSlot = st.fighters[0].specialSlot;
        }
      }
      expect(firedSlot).toBe(signatureSlot(fighter, tc.expectedRule));
      expect(st.winner).not.toBeNull();
      clock += Math.ceil((st.tick / TICKS_PER_SECOND) * 1000) + 1000;

      const settleRes = await handle({
        method: 'POST',
        url: `/api/matches/${mBody.matchId}/result`,
        headers: auth,
        rawBody: Buffer.from(JSON.stringify({ inputs })),
      });
      expect(settleRes.status).toBe(200);
    }
  });
});
