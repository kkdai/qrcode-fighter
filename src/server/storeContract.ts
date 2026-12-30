import { describe, expect, it } from 'vitest';
import { generateFighter, qrHash } from '../gen/generate.ts';
import { StoreError } from './store.ts';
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
        ipHash: `ip_${playerId}`,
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
      expect(chargedCount).toBe(1);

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
        ipHash: `ip_${playerId}`,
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
    }, 15000);

    it('grants daily UTC+8 top-up to 3 when balance < 3, keeps balanceCache equal to ledger sum, and does not recharge deleted QR rescan', async () => {
      const store = await createStore();
      const day1 = Date.UTC(2026, 5, 1, 4, 0, 0); // 2026-06-01 12:00 UTC+8
      const day2 = Date.UTC(2026, 5, 2, 4, 0, 0); // 2026-06-02 12:00 UTC+8
      const playerId = `p_daily_${Math.random().toString(16).slice(2, 10)}`;
      await store.createPlayer({
        playerId,
        tokenHash: `th_${playerId}`,
        ipHash: `ip_${playerId}`,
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

      // Delete first fighter and rescan same QR -> NOT charged (balance stays 0), back to Lv.1
      expect(await store.deleteFighter(playerId, firstId)).toBe(true);
      const rescan = await store.scanQr({
        playerId,
        qrHash: firstHash,
        fighterId: firstId,
        generatedFighter: generateFighter(firstHash, TEST_SECRET),
        nowMs: day1,
      });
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

    it('enforces IP signup limit (5/day) and match settlement idempotency', async () => {
      const store = await createStore();
      const now = Date.UTC(2026, 5, 10, 4, 0, 0);
      const ipHash = `ip_limit_${Math.random().toString(16).slice(2, 10)}`;

      let firstPid = '';
      for (let i = 0; i < 5; i += 1) {
        const pid = `p_ip_${i}_${Math.random().toString(16).slice(2, 8)}`;
        if (i === 0) firstPid = pid;
        await store.createPlayer({
          playerId: pid,
          tokenHash: `th_${pid}`,
          ipHash,
          nowMs: now,
        });
      }

      await expect(
        store.createPlayer({
          playerId: `p_ip_6_${Math.random().toString(16).slice(2, 8)}`,
          tokenHash: `th_6_${Math.random().toString(16).slice(2, 8)}`,
          ipHash,
          nowMs: now,
        }),
      ).rejects.toMatchObject({ code: 'signup_rate_limited', status: 429 });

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
      await store.createMatchRecord({
        matchId,
        playerId: firstPid,
        fighterId: fid,
        mode: 'free',
        seed: 7,
        cpuFighter: fighter,
        nowMs: now,
      });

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

      // Active matches cap (3): create 3 unsettled matches -> 4th fails 429; after 10 min expiry, pruned -> succeeds
      const baseNow = now + 5000;
      for (let i = 0; i < 3; i += 1) {
        await store.createMatchRecord({
          matchId: `m_cap_${i}_${Math.random().toString(16).slice(2, 8)}`,
          playerId: firstPid,
          fighterId: fid,
          mode: 'fair',
          seed: i + 1,
          cpuFighter: fighter,
          nowMs: baseNow,
        });
      }
      await expect(
        store.createMatchRecord({
          matchId: `m_cap_4_${Math.random().toString(16).slice(2, 8)}`,
          playerId: firstPid,
          fighterId: fid,
          mode: 'fair',
          seed: 99,
          cpuFighter: fighter,
          nowMs: baseNow + 1000,
        }),
      ).rejects.toMatchObject({ code: 'too_many_active_matches', status: 429 });

      // After 11 minutes, expired entries are pruned inside createMatchRecord -> succeeds!
      const afterExpiry = await store.createMatchRecord({
        matchId: `m_after_exp_${Math.random().toString(16).slice(2, 8)}`,
        playerId: firstPid,
        fighterId: fid,
        mode: 'fair',
        seed: 100,
        cpuFighter: fighter,
        nowMs: baseNow + 11 * 60 * 1000,
      });
      expect(afterExpiry.mode).toBe('fair');
    });
  });
}
