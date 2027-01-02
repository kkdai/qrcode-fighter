import { generateFighter, qrHash } from '../src/gen/generate.ts';
import {
  ACTIONS,
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
  MAX_CPU_SKILL,
  MAX_TICKS,
  TICKS_PER_SECOND,
  cpuInput,
  createMatch,
  getSpecial,
  step,
} from '../src/sim/index.ts';
import type { Input, MatchState } from '../src/sim/index.ts';

export type BotKind = 'novice' | 'casual' | 'idle';

function mix32(seed: number): number {
  let x = seed >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function botBucketRand(state: MatchState, bucket: number, salt: number): number {
  const f0 = state.fighters[0];
  const f1 = state.fighters[1];
  const mSalt = (f0.maxHp ^ (f1.maxHp << 11) ^ (f0.characterId << 20) ^ (f1.characterId << 24)) >>> 0;
  return mix32((mSalt ^ Math.imul(bucket + 1, 0x9e3779b1) ^ salt) >>> 0);
}

function specialInput(idx: 0 | 1 | 2, facing: 1 | -1): Input {
  const dirBit =
    idx === 0 ? (facing === 1 ? INPUT_RIGHT : INPUT_LEFT) : idx === 1 ? INPUT_UP : INPUT_DOWN;
  return INPUT_DEFEND | dirBit | INPUT_ATTACK;
}

/**
 * Simulated player bots for deterministic CPU difficulty balancing.
 * - novice: walks toward opponent, attacks roughly every 20 ticks, never defends or uses specials, idles 30% of the time.
 * - casual: idles less (~12%), occasionally defends and uses specials, attacks faster (~10 ticks).
 * - idle: stands completely still (0 input).
 */
export function simulatedPlayerInput(state: MatchState, kind: BotKind): Input {
  if (state.winner !== null || kind === 'idle') return 0;

  const me = state.fighters[0];
  const opp = state.fighters[1];
  const dx = opp.x - me.x;
  const dz = opp.z - me.z;
  const absDx = Math.abs(dx);
  const absDz = Math.abs(dz);
  const towardBit = dx >= 0 ? INPUT_RIGHT : INPUT_LEFT;
  const facingOpp = (dx >= 0 && me.facing === 1) || (dx <= 0 && me.facing === -1);

  if (kind === 'novice') {
    // 30% idle in 30-tick (0.5s) buckets, fixed 20-tick reaction/attack cadence
    const idleBucket = Math.floor(state.tick / 30);
    if (botBucketRand(state, idleBucket, 0x101) % 100 < 30) {
      return 0;
    }
    let input: Input = 0;
    if (absDz > 1200) {
      input |= dz > 0 ? INPUT_DOWN : INPUT_UP;
    }
    if (absDx > 6000) {
      input |= towardBit;
      return input;
    }
    if (!facingOpp) {
      return towardBit;
    }
    if (state.tick % 20 === 0 && absDz <= 1450 && (me.prevInput & INPUT_ATTACK) === 0) {
      input |= INPUT_ATTACK;
    }
    return input;
  }

  // casual player
  const idleBucket = Math.floor(state.tick / 30);
  if (botBucketRand(state, idleBucket, 0x202) % 100 < 12) {
    return 0;
  }

  const oppSpec = ACTIONS[opp.action];
  const oppThreat =
    (oppSpec.power > 0 || opp.action === 'special') &&
    absDx <= 9500 &&
    absDz <= 2000;
  const defBucket = Math.floor(state.tick / 14);
  if (oppThreat && me.y === 0 && botBucketRand(state, defBucket, 0x303) % 100 < 18) {
    return INPUT_DEFEND;
  }

  // Occasionally use a special when off cooldown
  if (
    me.y === 0 &&
    (me.action === 'idle' || me.action === 'walk') &&
    (me.prevInput & INPUT_ATTACK) === 0 &&
    state.tick % 45 === 0
  ) {
    const roll = botBucketRand(state, Math.floor(state.tick / 45), 0x404) % 100;
    if (roll < 35) {
      for (const idx of [0, 1, 2] as const) {
        if (me.cooldowns[idx] > 0) continue;
        const sp = getSpecial(me.characterId, me.moves[idx]);
        if (sp.kind === 'heal' && me.hp * 100 < me.maxHp * 70 && me.healUses[idx] < (sp.uses ?? 2)) {
          return specialInput(idx, me.facing);
        }
        if (sp.kind === 'shield' && me.shieldTicks === 0 && absDx < 18000) {
          return specialInput(idx, me.facing);
        }
        if (!facingOpp || oppSpec.invincible) continue;
        if (sp.kind === 'projectile' && absDx >= 8000 && absDx <= 32000 && absDz <= 1800) {
          return specialInput(idx, me.facing);
        }
        if (
          (sp.kind === 'melee' || sp.kind === 'area' || sp.kind === 'grab' || sp.kind === 'lunge') &&
          absDx <= 11000 &&
          absDz <= 1500
        ) {
          return specialInput(idx, me.facing);
        }
      }
    }
  }

  let input: Input = 0;
  if (absDz > 1100) {
    input |= dz > 0 ? INPUT_DOWN : INPUT_UP;
  }
  if (absDx > 5800) {
    input |= towardBit;
    return input;
  }
  if (!facingOpp) {
    return towardBit;
  }
  if (state.tick % 10 === 0 && absDz <= 1450 && (me.prevInput & INPUT_ATTACK) === 0) {
    input |= INPUT_ATTACK;
  }
  return input;
}

export type SkillBenchmarkRow = {
  skill: number;
  matches: number;
  winRatePct: number;
  avgHpPct: number;
  cpuAttacksPerMin: number;
  avgFirstAttackSec: number | null;
  avgDurationSec: number;
  timeoutPct: number;
};

const ATTACK_ACTIONS = new Set(['jab1', 'jab2', 'jab3', 'runAttack', 'airAttack', 'special']);

export function benchmarkSkill(
  botKind: BotKind,
  skill: number,
  matchCount = 200,
): SkillBenchmarkRow {
  let wins = 0;
  let hpPctSum = 0;
  let totalCpuAttacks = 0;
  let totalTicks = 0;
  let firstAtkSumSec = 0;
  let firstAtkCount = 0;
  let timeouts = 0;

  for (let m = 0; m < matchCount; m += 1) {
    const fA = generateFighter(qrHash(`bal:p1:${m}`), 'cpu-balance-secret');
    const fB = generateFighter(qrHash(`bal:cpu:${m}:${skill}`), 'cpu-balance-secret');
    let state = createMatch({
      fighters: [
        { fighter: fA, level: 1 },
        { fighter: fB, level: 1 },
      ],
      seed: 1000 + m * 31 + skill * 7,
    });

    let prevCpuSeq = state.fighters[1].attackSeq;
    let prevCpuAction = state.fighters[1].action;
    let firstAtkTick: number | null = null;

    while (state.winner === null && state.tick < MAX_TICKS) {
      const inA = simulatedPlayerInput(state, botKind);
      const inB = cpuInput(state, 1, skill);
      state = step(state, [inA, inB]);

      const cpu = state.fighters[1];
      const startedAttack =
        ATTACK_ACTIONS.has(cpu.action) &&
        (cpu.attackSeq !== prevCpuSeq ||
          (cpu.action !== prevCpuAction && cpu.actionTick === 0));
      if (startedAttack) {
        totalCpuAttacks += 1;
        if (firstAtkTick === null) {
          firstAtkTick = state.tick;
        }
      }
      prevCpuSeq = cpu.attackSeq;
      prevCpuAction = cpu.action;
    }

    if (state.winner === 0) wins += 1;
    if (state.endReason === 'timeout') timeouts += 1;
    hpPctSum += (state.fighters[0].hp / state.fighters[0].maxHp) * 100;
    totalTicks += Math.max(1, state.tick);
    if (firstAtkTick !== null) {
      firstAtkSumSec += firstAtkTick / TICKS_PER_SECOND;
      firstAtkCount += 1;
    }
  }

  const totalMinutes = totalTicks / (TICKS_PER_SECOND * 60);
  return {
    skill,
    matches: matchCount,
    winRatePct: (wins / matchCount) * 100,
    avgHpPct: hpPctSum / matchCount,
    cpuAttacksPerMin: totalMinutes > 0 ? totalCpuAttacks / totalMinutes : 0,
    avgFirstAttackSec: firstAtkCount > 0 ? firstAtkSumSec / firstAtkCount : null,
    avgDurationSec: totalTicks / (matchCount * TICKS_PER_SECOND),
    timeoutPct: (timeouts / matchCount) * 100,
  };
}

function formatTable(title: string, rows: SkillBenchmarkRow[]): string {
  const header = [
    `=== ${title} ===`,
    '| Skill | Win%  | AvgHP% | CPU Atk/m | 1stAtk(s) | AvgLen(s) | Timeout% |',
    '|------:|------:|-------:|----------:|----------:|----------:|---------:|',
  ];
  for (const r of rows) {
    const firstAtk = r.avgFirstAttackSec === null ? '    —' : r.avgFirstAttackSec.toFixed(1).padStart(5);
    header.push(
      `| ${String(r.skill).padStart(5)} | ${r.winRatePct.toFixed(1).padStart(5)} | ${r.avgHpPct.toFixed(1).padStart(6)} | ${r.cpuAttacksPerMin.toFixed(1).padStart(9)} | ${firstAtk.padStart(9)} | ${r.avgDurationSec.toFixed(1).padStart(9)} | ${r.timeoutPct.toFixed(1).padStart(8)} |`,
    );
  }
  return header.join('\n');
}

function main(): void {
  const matchCount = Number(process.argv[2] ?? 200);
  const t0 = Date.now();
  const bots: BotKind[] = ['novice', 'casual', 'idle'];

  for (const bot of bots) {
    const rows: SkillBenchmarkRow[] = [];
    for (let skill = 0; skill <= MAX_CPU_SKILL; skill += 1) {
      rows.push(benchmarkSkill(bot, skill, matchCount));
    }
    console.log(formatTable(`${bot} (${matchCount} matches/level)`, rows));
    console.log('');
  }

  console.log(`Elapsed: ${((Date.now() - t0) / 1000).toFixed(2)}s`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
