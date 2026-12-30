import { CHARACTERS, MOVE_COMBINATIONS, PALETTE_COUNT } from '../gen/registry.ts';
import type { CharacterId, Fighter, PaletteId } from '../gen/types.ts';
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
import type { RenderAssets } from './render.ts';
import { loadCharacterSprite, loadEffects } from './sprites.ts';

const FIXED_DT_MS = 1000 / TICKS_PER_SECOND;
const MAX_FRAME_DT_MS = 100;

function clampLevel(raw: string): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return 15;
  return Math.max(1, Math.min(30, n));
}

function populateSelects(
  charEl: HTMLSelectElement,
  palEl: HTMLSelectElement,
  movesEl: HTMLSelectElement,
  defaultChar: CharacterId,
  defaultPal: PaletteId,
  defaultComboIdx: number,
): void {
  for (const id of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
    const opt = document.createElement('option');
    opt.value = String(id);
    opt.textContent = CHARACTERS[id].name;
    charEl.appendChild(opt);
  }
  charEl.value = String(defaultChar);

  for (let p = 0; p < PALETTE_COUNT; p += 1) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `色#${p}`;
    palEl.appendChild(opt);
  }
  palEl.value = String(defaultPal);

  const fillMoves = (): void => {
    const cid = Number(charEl.value) as CharacterId;
    const prev = movesEl.value || String(defaultComboIdx);
    movesEl.innerHTML = '';
    MOVE_COMBINATIONS.forEach((combo, idx) => {
      const names = combo.map((slot) => CHARACTERS[cid].moves[slot]).join('/');
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = names;
      movesEl.appendChild(opt);
    });
    movesEl.value = prev;
  };

  fillMoves();
  charEl.addEventListener('change', fillMoves);
}

function buildFighterFromUi(
  charEl: HTMLSelectElement,
  palEl: HTMLSelectElement,
  movesEl: HTMLSelectElement,
): Fighter {
  const characterId = Number(charEl.value) as CharacterId;
  const paletteId = Number(palEl.value) as PaletteId;
  const combo = MOVE_COMBINATIONS[Number(movesEl.value)] ?? MOVE_COMBINATIONS[0]!;
  return {
    ruleVersion: 'v1',
    characterId,
    paletteId,
    moves: [combo[0], combo[1], combo[2]],
    base: { hp: 1000, atk: 100, def: 100 },
    growthId: 0,
  };
}

function main(): void {
  const canvas = document.getElementById('arena') as HTMLCanvasElement | null;
  const modeSelect = document.getElementById('mode-select') as HTMLSelectElement | null;
  const charA = document.getElementById('char-a') as HTMLSelectElement | null;
  const palA = document.getElementById('pal-a') as HTMLSelectElement | null;
  const movesA = document.getElementById('moves-a') as HTMLSelectElement | null;
  const levelAInput = document.getElementById('level-a') as HTMLInputElement | null;
  const charB = document.getElementById('char-b') as HTMLSelectElement | null;
  const palB = document.getElementById('pal-b') as HTMLSelectElement | null;
  const movesB = document.getElementById('moves-b') as HTMLSelectElement | null;
  const levelBInput = document.getElementById('level-b') as HTMLInputElement | null;
  const restartBtn = document.getElementById('restart-btn') as HTMLButtonElement | null;
  const controlsHint = document.getElementById('controls-hint');

  if (
    !canvas ||
    !modeSelect ||
    !charA ||
    !palA ||
    !movesA ||
    !levelAInput ||
    !charB ||
    !palB ||
    !movesB ||
    !levelBInput ||
    !restartBtn ||
    !controlsHint
  ) {
    throw new Error('Missing required DOM elements');
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context');
  }

  populateSelects(charA, palA, movesA, 0, 0, 0);
  populateSelects(charB, palB, movesB, 1, 6, 4);

  const keyboard = new KeyboardInput(window);
  let mode: GameMode = modeSelect.value === 'pvp' ? 'pvp' : 'cpu';
  let matchSeed = 1;
  let state: MatchState;

  const assets: RenderAssets = {
    sheets: [null, null],
    effects: null,
  };

  void loadEffects().then((fx) => {
    assets.effects = fx;
  });

  const updateControlsHint = (): void => {
    controlsHint.textContent =
      mode === 'cpu'
        ? '1P：方向鍵移動（左右雙擊跑）、J 攻、K 跳、L 防；特技：防+前/上/下+攻'
        : '1P：WASD + F攻/G跳/H防 ｜ 2P：方向鍵 + J攻/K跳/L防 ｜ 特技：防+前/上/下+攻';
  };

  const startMatch = (): void => {
    const levelA = clampLevel(levelAInput.value);
    const levelB = clampLevel(levelBInput.value);
    levelAInput.value = String(levelA);
    levelBInput.value = String(levelB);
    keyboard.clear();

    const fA = buildFighterFromUi(charA, palA, movesA);
    const fB = buildFighterFromUi(charB, palB, movesB);

    state = createMatch({
      fighters: [
        { fighter: fA, level: levelA },
        { fighter: fB, level: levelB },
      ],
      seed: matchSeed,
    });
    matchSeed += 1;

    void loadCharacterSprite(fA.characterId, fA.paletteId).then((s) => {
      assets.sheets[0] = s;
    });
    void loadCharacterSprite(fB.characterId, fB.paletteId).then((s) => {
      assets.sheets[1] = s;
    });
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

    renderMatch(ctx, state, assets);
    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

main();
