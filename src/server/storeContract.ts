import { describe, expect, it } from 'vitest';
import { generateFighter, qrHash, SAMPLE_QR_HASH } from '../gen/generate.ts';
import { StoreError, TRANSFER_TTL_MS } from './store.ts';
import type { Store } from './store.ts';

const TEST_SECRET = 'store-contract-secret';

export function defineStoreContractTests(
  suiteName: string,
  createStore: () => Store | Promise<Store>,
  enabled = true,
): void {
  const describeFn = enabled ? describe : describe.skip;

  describeFn(`Store contract: ${suiteName}`, () => {
    it('handles 20 concurrent scans of the same QR with only 1 charge and 1 fighter', async () => {
      const store = await createStore();
      const now = Date.UTC(2026, 5, 1, 4, 0, 0);
      const playerId = `p_same_${Math.random().toString(16).slice(2, 10)}`;
      await store.createPlayer({
        playerId,
        tokenHash: `th_${playerId}`,
        nowMs: now,
      });

      const hash = qrHash('concurrent-same-qr');
      const fighter = generateFighter(hash, TEST_SECRET);

      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          store.scanQr({
            playerId,
            qrHash: hash,
            fighterId: `f_${hash.slice(0, 16)}`,
            generatedFighter: fighter,
            nowMs: now,
          }),
        ),
      );

      const chargedCount = results.filter((r) => r.charged).length;
      const newCount = results.filter((r) => r.isNew).length;
      expect(chargedCount).toBe(1);
      expect(newCount).toBe(1);

      const me = await store.getMe(playerId, now);
      expect(me.balance).toBe(4); // 5 signup - 1 consume
      expect(me.balance).toBe(await store.getLedgerSum(playerId));
      expect(me.fighters).toHaveLength(1);
      expect(me.fighters[0]!.qrHash).toBe(hash);
    }, 15000);

    it('never drives balance negative under concurrent scans of different QRs', async () => {
      const store = await createStore();
      const now = Date.UTC(2026, 5, 1, 4, 0, 0);
      const playerId = `p_diff_${Math.random().toString(16).slice(2, 10)}`;
      await store.createPlayer({
        playerId,
        tokenHash: `th_${playerId}`,
        nowMs: now,
      });

      const outcomes = await Promise.allSettled(
        Array.from({ length: 10 }, (_, i) => {
          const hash = qrHash(`concurrent-diff-qr-${playerId}-${i}`);
          return store.scanQr({
            playerId,
            qrHash: hash,
            fighterId: `f_${hash.slice(0, 16)}`,
            generatedFighter: generateFighter(hash, TEST_SECRET),
            nowMs: now,
          });
        }),
      );

      const succeeded = outcomes.filter((o) => o.status === 'fulfilled');
      const rejected = outcomes.filter((o) => o.status === 'rejected');
      expect(succeeded).toHaveLength(5);
      expect(rejected).toHaveLength(5);
      for (const r of rejected) {
        expect(r.reason).toBeInstanceOf(StoreError);
        expect((r.reason as StoreError).status).toBe(402);
      }

      const me = await store.getMe(playerId, now);
      expect(me.balance).toBe(0);
      expect(me.balance).toBe(await store.getLedgerSum(playerId));
      expect(me.fighters).toHaveLength(5);

      // Sample QR must be free even when balance is 0, with isNew=true on first scan and isNew=false on repeat
      const sampleRes = await store.scanQr({
        playerId,
        qrHash: SAMPLE_QR_HASH,
        fighterId: `f_${SAMPLE_QR_HASH.slice(0, 16)}`,
        generatedFighter: generateFighter(SAMPLE_QR_HASH, TEST_SECRET),
        nowMs: now,
      });
      expect(sampleRes.isNew).toBe(true);
      expect(sampleRes.charged).toBe(false);
      expect(sampleRes.balance).toBe(0);
      expect(await store.getLedgerSum(playerId)).toBe(0);

      const sampleRepeat = await store.scanQr({
        playerId,
        qrHash: SAMPLE_QR_HASH,
        fighterId: `f_${SAMPLE_QR_HASH.slice(0, 16)}`,
        generatedFighter: generateFighter(SAMPLE_QR_HASH, TEST_SECRET),
        nowMs: now,
      });
      expect(sampleRepeat.isNew).toBe(false);
      expect(sampleRepeat.charged).toBe(false);
      expect(sampleRepeat.balance).toBe(0);

      const nonSampleHash = qrHash(`non-sample-at-zero-${playerId}`);
      await expect(
        store.scanQr({
          playerId,
          qrHash: nonSampleHash,
          fighterId: `f_${nonSampleHash.slice(0, 16)}`,
          generatedFighter: generateFighter(nonSampleHash, TEST_SECRET),
          nowMs: now,
        }),
      ).rejects.toMatchObject({ code: 'insufficient_scans', status: 402 });
    }, 15000);

    it('grants daily UTC+8 top-up to 3 when balance < 3, keeps balanceCache equal to ledger sum, and does not recharge deleted QR rescan', async () => {
      const store = await createStore();
      const day1 = Date.UTC(2026, 5, 1, 4, 0, 0); // 2026-06-01 12:00 UTC+8
      const day2 = Date.UTC(2026, 5, 2, 4, 0, 0); // 2026-06-02 12:00 UTC+8
      const playerId = `p_daily_${Math.random().toString(16).slice(2, 10)}`;
      await store.createPlayer({
        playerId,
        tokenHash: `th_${playerId}`,
        nowMs: day1,
      });

      // Spend all 5 scans on day 1
      let firstHash = '';
      let firstId = '';
      for (let i = 0; i < 5; i += 1) {
        const hash = qrHash(`daily-qr-${playerId}-${i}`);
        const fid = `f_${hash.slice(0, 16)}`;
        if (i === 0) {
          firstHash = hash;
          firstId = fid;
        }
        await store.scanQr({
          playerId,
          qrHash: hash,
          fighterId: fid,
          generatedFighter: generateFighter(hash, TEST_SECRET),
          nowMs: day1,
        });
      }
      expect((await store.getMe(playerId, day1)).balance).toBe(0);

      // Delete first fighter and rescan same QR -> NOT charged (balance stays 0), isNew=true, back to Lv.1
      expect(await store.deleteFighter(playerId, firstId)).toBe(true);
      const rescan = await store.scanQr({
        playerId,
        qrHash: firstHash,
        fighterId: firstId,
        generatedFighter: generateFighter(firstHash, TEST_SECRET),
        nowMs: day1,
      });
      expect(rescan.isNew).toBe(true);
      expect(rescan.charged).toBe(false);
      expect(rescan.balance).toBe(0);
      expect(rescan.fighter.level).toBe(1);

      // Next UTC+8 day -> daily top-up brings balance from 0 to 3 (idempotent on repeat calls)
      const day2Me = await store.getMe(playerId, day2);
      expect(day2Me.balance).toBe(3);
      expect(day2Me.balance).toBe(await store.getLedgerSum(playerId));
      expect((await store.getMe(playerId, day2)).balance).toBe(3);
      expect(await store.getLedgerSum(playerId)).toBe(3);
    });

    it('enforces match settlement idempotency and active match eviction', async () => {
      const store = await createStore();
      const now = Date.UTC(2026, 5, 10, 4, 0, 0);
      const firstPid = `p_match_${Math.random().toString(16).slice(2, 8)}`;
      await store.createPlayer({
        playerId: firstPid,
        tokenHash: `th_${firstPid}`,
        nowMs: now,
      });

      // Create fighter + match + idempotent settle
      const hash = qrHash(`match-qr-${firstPid}`);
      const fid = `f_${hash.slice(0, 16)}`;
      const fighter = generateFighter(hash, TEST_SECRET);
      await store.scanQr({
        playerId: firstPid,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: fighter,
        nowMs: now,
      });

      const matchId = `m_${Math.random().toString(16).slice(2, 10)}`;
      const recDefault = await store.createMatchRecord({
        matchId,
        playerId: firstPid,
        fighterId: fid,
        mode: 'free',
        seed: 7,
        cpuFighter: fighter,
        nowMs: now,
      });
      expect(recDefault.signatureRule).toBeUndefined();

      const recRule2Id = `m_r2_${Math.random().toString(16).slice(2, 8)}`;
      const recRule2 = await store.createMatchRecord({
        matchId: recRule2Id,
        playerId: firstPid,
        fighterId: fid,
        mode: 'free',
        seed: 8,
        cpuFighter: fighter,
        singleSpecial: true,
        signatureRule: 2,
        nowMs: now,
      });
      expect(recRule2.signatureRule).toBe(2);
      expect((await store.getMatchRecord(firstPid, recRule2Id))?.signatureRule).toBe(2);

      const recRule3Id = `m_r3_${Math.random().toString(16).slice(2, 8)}`;
      const recRule3 = await store.createMatchRecord({
        matchId: recRule3Id,
        playerId: firstPid,
        fighterId: fid,
        mode: 'free',
        seed: 9,
        cpuFighter: fighter,
        singleSpecial: true,
        signatureRule: 3,
        nowMs: now,
      });
      expect(recRule3.signatureRule).toBe(3);
      expect((await store.getMatchRecord(firstPid, recRule3Id))?.signatureRule).toBe(3);

      const s1 = await store.settleMatchRecord({
        playerId: firstPid,
        matchId,
        outcome: 'win',
        nowMs: now + 1000,
      });
      const s2 = await store.settleMatchRecord({
        playerId: firstPid,
        matchId,
        outcome: 'win',
        nowMs: now + 2000,
      });
      expect(s1.newLevel).toBe(2);
      expect(s2).toEqual(s1); // idempotent, no extra XP

      // Active matches cap (3): creating 4th unsettled match evicts the oldest (m0) instead of 429
      const baseNow = now + 5000;
      const mIds: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const mid = `m_evict_${i}_${Math.random().toString(16).slice(2, 8)}`;
        mIds.push(mid);
        await store.createMatchRecord({
          matchId: mid,
          playerId: firstPid,
          fighterId: fid,
          mode: 'fair',
          seed: i + 1,
          cpuFighter: fighter,
          nowMs: baseNow + i * 1000,
        });
      }
      // Oldest match (mIds[0]) was evicted; newest 3 remain accessible
      expect(await store.getMatchRecord(firstPid, mIds[0]!)).toBeNull();
      expect(await store.getMatchRecord(firstPid, mIds[1]!)).not.toBeNull();
      expect(await store.getMatchRecord(firstPid, mIds[2]!)).not.toBeNull();
      expect(await store.getMatchRecord(firstPid, mIds[3]!)).not.toBeNull();
    });

    it('transfers fighter atomically with XP, enforces one-time/concurrent/self/duplicate/expiry rules, and prevents free duplication on rescan', async () => {
      const store = await createStore();
      const now = Date.UTC(2026, 6, 1, 4, 0, 0);
      const rand = Math.random().toString(16).slice(2, 10);
      const p1 = `p_tr1_${rand}`;
      const p2 = `p_tr2_${rand}`;
      const p3 = `p_tr3_${rand}`;
      for (const pid of [p1, p2, p3]) {
        await store.createPlayer({
          playerId: pid,
          tokenHash: `th_${pid}`,
          nowMs: now,
        });
      }

      // P1 scans a fighter and wins 1 match so it is Lv.2 with XP
      const hash = qrHash(`transfer-hero-${rand}`);
      const fid = `f_${hash.slice(0, 16)}`;
      const generated = generateFighter(hash, TEST_SECRET);
      await store.scanQr({
        playerId: p1,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: generated,
        nowMs: now,
      });
      const matchId = `m_tr_${rand}`;
      await store.createMatchRecord({
        matchId,
        playerId: p1,
        fighterId: fid,
        mode: 'free',
        seed: 11,
        cpuFighter: generated,
        nowMs: now,
      });
      await store.settleMatchRecord({
        playerId: p1,
        matchId,
        outcome: 'win',
        nowMs: now + 1000,
      });
      const p1Before = await store.getFighter(p1, fid);
      expect(p1Before?.level).toBe(2);

      // P3 also scans the same QR so P3 already owns it
      await store.scanQr({
        playerId: p3,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: generated,
        nowMs: now,
      });

      // Re-issuing a transfer code invalidates the previous code
      const oldCodeHash = qrHash(`old-code-${rand}`);
      const activeCodeHash = qrHash(`active-code-${rand}`);
      await store.createTransferCode({
        playerId: p1,
        fighterId: fid,
        codeHash: oldCodeHash,
        nowMs: now,
      });
      await store.createTransferCode({
        playerId: p1,
        fighterId: fid,
        codeHash: activeCodeHash,
        nowMs: now + 100,
      });

      // API/store fighter payloads must NEVER expose activeTransferCodeHash
      const meWithTransfer = await store.getMe(p1, now + 110);
      expect('activeTransferCodeHash' in (meWithTransfer.fighters[0] as Record<string, unknown>)).toBe(false);
      const gotWithTransfer = await store.getFighter(p1, fid);
      expect('activeTransferCodeHash' in (gotWithTransfer as unknown as Record<string, unknown>)).toBe(false);
      const rescanExisting = await store.scanQr({
        playerId: p1,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: generated,
        nowMs: now + 120,
      });
      expect('activeTransferCodeHash' in (rescanExisting.fighter as Record<string, unknown>)).toBe(false);

      await expect(
        store.redeemTransferCode({ toPlayerId: p2, codeHash: oldCodeHash, nowMs: now + 200 }),
      ).rejects.toMatchObject({ code: 'transfer_not_found', status: 404 });

      // Expired check (> 24h) fails with 410, without consuming the code at valid time
      await expect(
        store.redeemTransferCode({
          toPlayerId: p2,
          codeHash: activeCodeHash,
          nowMs: now + 100 + TRANSFER_TTL_MS + 1,
        }),
      ).rejects.toMatchObject({ code: 'transfer_expired', status: 410 });

      // Self-redeem fails 400 and does NOT invalidate the code
      await expect(
        store.redeemTransferCode({ toPlayerId: p1, codeHash: activeCodeHash, nowMs: now + 300 }),
      ).rejects.toMatchObject({ code: 'cannot_redeem_own_transfer', status: 400 });

      // Target already owns same qrHash fails 409 and does NOT invalidate the code
      await expect(
        store.redeemTransferCode({ toPlayerId: p3, codeHash: activeCodeHash, nowMs: now + 400 }),
      ).rejects.toMatchObject({ code: 'already_owned', status: 409 });

      // 10 concurrent redemptions by valid target players -> exact 1 succeeds, 9 fail 409
      const targets = [p2];
      for (let i = 0; i < 9; i += 1) {
        const tp = `p_trc_${i}_${rand}`;
        await store.createPlayer({
          playerId: tp,
          tokenHash: `th_${tp}`,
          nowMs: now,
        });
        targets.push(tp);
      }

      const concurrent = await Promise.allSettled(
        targets.map((toPlayerId) =>
          store.redeemTransferCode({
            toPlayerId,
            codeHash: activeCodeHash,
            nowMs: now + 500,
          }),
        ),
      );
      const winners = concurrent.filter((r) => r.status === 'fulfilled');
      const losers = concurrent.filter((r) => r.status === 'rejected');
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(9);
      for (const l of losers) {
        expect(l.reason).toBeInstanceOf(StoreError);
        expect((l.reason as StoreError).status).toBe(409);
      }

      const winnerIdx = concurrent.findIndex((r) => r.status === 'fulfilled');
      const receiverId = targets[winnerIdx]!;

      // P1 lost the fighter; receiver gained the fighter at Lv.2 with no scan charge
      const p1Me = await store.getMe(p1, now + 600);
      const rxMe = await store.getMe(receiverId, now + 600);
      expect(p1Me.fighters).toHaveLength(0);
      expect(rxMe.fighters).toHaveLength(1);
      expect(rxMe.fighters[0]!.level).toBe(2);
      expect(rxMe.fighters[0]!.xp).toBe(p1Before!.xp);
      expect(rxMe.balance).toBe(5); // no scan charged
      expect(p1Me.balance).toBe(await store.getLedgerSum(p1));
      expect(rxMe.balance).toBe(await store.getLedgerSum(receiverId));

      // Anti-duplication: P1 rescanning the original QR MUST be charged -1
      const p1BalBefore = p1Me.balance;
      const p1Rescan = await store.scanQr({
        playerId: p1,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: generated,
        nowMs: now + 700,
      });
      expect(p1Rescan.charged).toBe(true);
      expect(p1Rescan.balance).toBe(p1BalBefore - 1);
      expect(p1Rescan.balance).toBe(await store.getLedgerSum(p1));

      // Receiver deleting the transferred fighter and rescanning same QR MUST be charged -1
      expect(await store.deleteFighter(receiverId, fid)).toBe(true);
      const rxRescan = await store.scanQr({
        playerId: receiverId,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: generated,
        nowMs: now + 800,
      });
      expect(rxRescan.charged).toBe(true);
      expect(rxRescan.balance).toBe(4);
      expect(rxRescan.balance).toBe(await store.getLedgerSum(receiverId));
    }, 20000);

    it('tracks cpuSkill (0..9) per player across wins, losses, draws, clamping, idempotency, overlapping matches, unranked and legacy matches', async () => {
      const store = await createStore();
      const now = Date.UTC(2026, 7, 1, 4, 0, 0);
      const rand = Math.random().toString(16).slice(2, 10);
      const pid = `p_skill_${rand}`;
      await store.createPlayer({ playerId: pid, tokenHash: `th_${pid}`, nowMs: now });

      const hash = qrHash(`skill-hero-${rand}`);
      const fid = `f_${hash.slice(0, 16)}`;
      const fighter = generateFighter(hash, TEST_SECRET);
      await store.scanQr({
        playerId: pid,
        qrHash: hash,
        fighterId: fid,
        generatedFighter: fighter,
        nowMs: now,
      });

      // 1. New player starts at cpuSkill 0; loss clamps at 0
      const mLoss0 = await store.createMatchRecord({
        matchId: `m_sk_l0_${rand}`,
        playerId: pid,
        fighterId: fid,
        mode: 'free',
        seed: 1,
        cpuFighter: fighter,
        useCpuSkill: true,
        ranked: true,
        nowMs: now + 100,
      });
      expect(mLoss0.cpuSkill).toBe(0);
      expect(mLoss0.ranked).toBe(true);
      const sLoss0 = await store.settleMatchRecord({
        playerId: pid,
        matchId: mLoss0.matchId,
        outcome: 'loss',
        nowMs: now + 200,
      });
      expect(sLoss0.cpuSkill).toEqual({ old: 0, new: 0 });

      // 2. Two overlapping ranked matches created at skill 0 -> settling both as win advances 0->1 then 1->2
      const mA = await store.createMatchRecord({
        matchId: `m_sk_a_${rand}`,
        playerId: pid,
        fighterId: fid,
        mode: 'free',
        seed: 2,
        cpuFighter: fighter,
        useCpuSkill: true,
        ranked: true,
        nowMs: now + 300,
      });
      const mB = await store.createMatchRecord({
        matchId: `m_sk_b_${rand}`,
        playerId: pid,
        fighterId: fid,
        mode: 'free',
        seed: 3,
        cpuFighter: fighter,
        useCpuSkill: true,
        ranked: true,
        nowMs: now + 400,
      });
      expect(mA.cpuSkill).toBe(0);
      expect(mB.cpuSkill).toBe(0);

      const sA = await store.settleMatchRecord({
        playerId: pid,
        matchId: mA.matchId,
        outcome: 'win',
        nowMs: now + 500,
      });
      expect(sA.cpuSkill).toEqual({ old: 0, new: 1 });
      // Idempotent re-settle must NOT increment again
      const sARepeat = await store.settleMatchRecord({
        playerId: pid,
        matchId: mA.matchId,
        outcome: 'win',
        nowMs: now + 550,
      });
      expect(sARepeat.cpuSkill).toEqual({ old: 0, new: 1 });

      // Second overlapping match uses player's CURRENT skill (1 -> 2), not rec.cpuSkill (0)
      const sB = await store.settleMatchRecord({
        playerId: pid,
        matchId: mB.matchId,
        outcome: 'win',
        nowMs: now + 600,
      });
      expect(sB.cpuSkill).toEqual({ old: 1, new: 2 });

      // 3. Draw leaves skill unchanged (2 -> 2)
      const mDraw = await store.createMatchRecord({
        matchId: `m_sk_d_${rand}`,
        playerId: pid,
        fighterId: fid,
        mode: 'free',
        seed: 4,
        cpuFighter: fighter,
        useCpuSkill: true,
        ranked: true,
        nowMs: now + 700,
      });
      expect(mDraw.cpuSkill).toBe(2);
      const sDraw = await store.settleMatchRecord({
        playerId: pid,
        matchId: mDraw.matchId,
        outcome: 'draw',
        nowMs: now + 800,
      });
      expect(sDraw.cpuSkill).toEqual({ old: 2, new: 2 });

      // 4. Unranked (challenge card) match uses current skill (2) but does NOT change it on win
      const mUnranked = await store.createMatchRecord({
        matchId: `m_sk_u_${rand}`,
        playerId: pid,
        fighterId: fid,
        mode: 'free',
        seed: 5,
        cpuFighter: fighter,
        useCpuSkill: true,
        ranked: false,
        nowMs: now + 900,
      });
      expect(mUnranked.cpuSkill).toBe(2);
      expect(mUnranked.ranked).toBe(false);
      const sUnranked = await store.settleMatchRecord({
        playerId: pid,
        matchId: mUnranked.matchId,
        outcome: 'win',
        nowMs: now + 1000,
      });
      expect(sUnranked.cpuSkill).toEqual({ old: 2, new: 2 });

      // 5. Legacy match (useCpuSkill omitted) omits cpuSkill and singleSpecial, and does NOT alter player's skill
      const mLegacy = await store.createMatchRecord({
        matchId: `m_sk_leg_${rand}`,
        playerId: pid,
        fighterId: fid,
        mode: 'free',
        seed: 6,
        cpuFighter: fighter,
        nowMs: now + 1100,
      });
      expect(mLegacy.cpuSkill).toBeUndefined();
      expect(mLegacy.singleSpecial).toBeUndefined();
      const sLegacy = await store.settleMatchRecord({
        playerId: pid,
        matchId: mLegacy.matchId,
        outcome: 'win',
        nowMs: now + 1200,
      });
      expect(sLegacy.cpuSkill).toBeUndefined();

      // 5b. singleSpecial: true persists on MatchRecord and can be read back
      const mSingle = await store.createMatchRecord({
        matchId: `m_sk_ss_${rand}`,
        playerId: pid,
        fighterId: fid,
        mode: 'free',
        seed: 60,
        cpuFighter: fighter,
        useCpuSkill: true,
        ranked: false,
        singleSpecial: true,
        nowMs: now + 1250,
      });
      expect(mSingle.singleSpecial).toBe(true);
      const mSingleLoaded = await store.getMatchRecord(pid, mSingle.matchId);
      expect(mSingleLoaded?.singleSpecial).toBe(true);

      // 6. Loss decrements 2 -> 1
      const mLoss1 = await store.createMatchRecord({
        matchId: `m_sk_l1_${rand}`,
        playerId: pid,
        fighterId: fid,
        mode: 'free',
        seed: 7,
        cpuFighter: fighter,
        useCpuSkill: true,
        ranked: true,
        nowMs: now + 1300,
      });
      expect(mLoss1.cpuSkill).toBe(2);
      const sLoss1 = await store.settleMatchRecord({
        playerId: pid,
        matchId: mLoss1.matchId,
        outcome: 'loss',
        nowMs: now + 1400,
      });
      expect(sLoss1.cpuSkill).toEqual({ old: 2, new: 1 });

      // 7. Winning repeatedly caps player cpuSkill strictly at MAX_PLAYER_CPU_SKILL (9), never 10
      let curExpected = 1;
      for (let i = 0; i < 10; i += 1) {
        const mWin = await store.createMatchRecord({
          matchId: `m_sk_cap_${i}_${rand}`,
          playerId: pid,
          fighterId: fid,
          mode: 'free',
          seed: 100 + i,
          cpuFighter: fighter,
          useCpuSkill: true,
          ranked: true,
          nowMs: now + 2000 + i * 100,
        });
        expect(mWin.cpuSkill).toBe(curExpected);
        const sWin = await store.settleMatchRecord({
          playerId: pid,
          matchId: mWin.matchId,
          outcome: 'win',
          nowMs: now + 2050 + i * 100,
        });
        const nextExpected = Math.min(9, curExpected + 1);
        expect(sWin.cpuSkill).toEqual({ old: curExpected, new: nextExpected });
        curExpected = nextExpected;
      }
      expect(curExpected).toBe(9);
    }, 20000);
  });
}
