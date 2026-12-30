import type { Fighter } from '../gen/types.ts';
import {
  TICKS_PER_SECOND,
  cpuInput,
  createMatch,
  step,
} from '../sim/index.ts';
import type { MatchState } from '../sim/index.ts';
import { KeyboardInput } from './input.ts';
import type { GameMode } from './input.ts';
import { renderMatch } from './render.ts';

// M1 hardcoded fighter presets (M3 will connect QR scanning)
const PRESET_FIGHTER_A: Fighter = {
  ruleVersion: 'v1',
  characterId: 0, // 鍛哥（鐵匠）
  paletteId: 0,
  moves: [0, 2, 4],
  base: { hp: 1050, atk: 105, def: 95 },
  growthId: 1, // 攻勢
};

const PRESET_FIGHTER_B: Fighter = {
  ruleVersion: 'v1',
  characterId: 1, // 風鈴（快遞員）
  paletteId: 6,
  moves: [0, 1, 5],
  base: { hp: 980, atk: 102, def: 100 },
  growthId: 4, // 早熟
};

const FIXED_DT_MS = 1000 / TICKS_PER_SECOND;
const MAX_FRAME_DT_MS = 100;

function clampLevel(raw: string): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return 15;
  return Math.max(1, Math.min(30, n));
}

function main(): void {
  const canvas = document.getElementById('arena') as HTMLCanvasElement | null;
  const modeSelect = document.getElementById('mode-select') as HTMLSelectElement | null;
  const levelAInput = document.getElementById('level-a') as HTMLInputElement | null;
  const levelBInput = document.getElementById('level-b') as HTMLInputElement | null;
  const restartBtn = document.getElementById('restart-btn') as HTMLButtonElement | null;
  const controlsHint = document.getElementById('controls-hint');

  if (!canvas || !modeSelect || !levelAInput || !levelBInput || !restartBtn || !controlsHint) {
    throw new Error('Missing required DOM elements');
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context');
  }

  const keyboard = new KeyboardInput(window);
  let mode: GameMode = modeSelect.value === 'pvp' ? 'pvp' : 'cpu';
  let matchSeed = 1;
  let state: MatchState;

  const updateControlsHint = (): void => {
    controlsHint.textContent =
      mode === 'cpu'
        ? '1P 操作：方向鍵移動（左右雙擊跑步）、J 攻擊（三連擊）、K 跳躍、L 防禦'
        : '1P：WASD 移動 + F 攻 / G 跳 / H 防　｜　2P：方向鍵移動 + J 攻 / K 跳 / L 防';
  };

  const startMatch = (): void => {
    const levelA = clampLevel(levelAInput.value);
    const levelB = clampLevel(levelBInput.value);
    levelAInput.value = String(levelA);
    levelBInput.value = String(levelB);
    keyboard.clear();
    state = createMatch({
      fighters: [
        { fighter: PRESET_FIGHTER_A, level: levelA },
        { fighter: PRESET_FIGHTER_B, level: levelB },
      ],
      seed: matchSeed,
    });
    matchSeed += 1;
  };

  modeSelect.addEventListener('change', () => {
    mode = modeSelect.value === 'pvp' ? 'pvp' : 'cpu';
    updateControlsHint();
    startMatch();
  });

  restartBtn.addEventListener('click', () => {
    startMatch();
  });

  updateControlsHint();
  startMatch();

  let lastTime = performance.now();
  let accumulator = 0;

  const loop = (now: number): void => {
    const frameDt = Math.min(MAX_FRAME_DT_MS, Math.max(0, now - lastTime));
    lastTime = now;
    accumulator += frameDt;

    while (accumulator >= FIXED_DT_MS) {
      if (state.winner === null) {
        const [inA, inB] = keyboard.readPlayerInputs(mode);
        const inputB = mode === 'cpu' ? cpuInput(state, 1) : inB;
        state = step(state, [inA, inputB]);
      } else {
        state = step(state, [0, 0]);
      }
      accumulator -= FIXED_DT_MS;
    }

    renderMatch(ctx, state);
    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

main();
