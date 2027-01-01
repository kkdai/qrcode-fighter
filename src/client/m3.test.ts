import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { generateFighter, qrHash, SAMPLE_QR_HASH, SAMPLE_QR_TEXT } from '../gen/generate.ts';
import { applyXp, statsAtLevel, xpToNext, XP_DRAW, XP_LOSS, XP_WIN } from '../gen/growth.ts';
import { INPUT_ATTACK, INPUT_DOWN, INPUT_LEFT, INPUT_RIGHT, INPUT_UP, createMatch, step } from '../sim/index.ts';
import {
  DEV_GEN_SECRET,
  LocalFighterSource,
  generateRandomCpuFighter,
} from './fighterSource.ts';
import type { StorageLike } from './fighterSource.ts';
import { classifyQrPayload } from './qrRender.ts';
import { MAX_BLOOD_DROPS, computeHudLayout, createHitFxState, recordHitFx } from './render.ts';
import { loadFeedbackSettings, saveFeedbackSettings } from './settings.ts';
import {
  CameraQrScanner,
  decodeQrBytesFromImageData,
  decodeQrFromImageData,
  hashQrPayload,
} from './scanner.ts';
import { ApiClientError, ServerFighterSource } from './serverFighterSource.ts';
import { TouchInput, computeJoystickBits } from './touch.ts';

function decodePng(buf: Buffer): { width: number; height: number; rgba: Uint8Array } {
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idats: Buffer[] = [];
  let plte: Buffer | null = null;
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9]!;
    } else if (type === 'PLTE') {
      plte = data;
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idats));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y += 1) {
    const f = raw[y * (stride + 1)]!;
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? recon[dstOff + x - bpp]! : 0;
      const b = y > 0 ? recon[dstOff - stride + x]! : 0;
      const c = x >= bpp && y > 0 ? recon[dstOff - stride + x - bpp]! : 0;
      const v = raw[srcOff + x]!;
      recon[dstOff + x] =
        (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 0xff;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const d = i * 4;
    if (colorType === 6) {
      rgba.set(recon.subarray(i * 4, i * 4 + 4), d);
    } else if (colorType === 2) {
      rgba[d] = recon[i * 3]!;
      rgba[d + 1] = recon[i * 3 + 1]!;
      rgba[d + 2] = recon[i * 3 + 2]!;
      rgba[d + 3] = 255;
    } else if (colorType === 3 && plte) {
      const idx = recon[i]! * 3;
      rgba[d] = plte[idx]!;
      rgba[d + 1] = plte[idx + 1]!;
      rgba[d + 2] = plte[idx + 2]!;
      rgba[d + 3] = 255;
    } else {
      const g = recon[i]!;
      rgba[d] = g;
      rgba[d + 1] = g;
      rgba[d + 2] = g;
      rgba[d + 3] = 255;
    }
  }
  return { width, height, rgba };
}

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function renderQrToRgba(text: string, scale = 6, margin = 4): {
  data: Uint8ClampedArray;
  width: number;
  height: number;
} {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const modules = qr.modules.size;
  const dim = (modules + margin * 2) * scale;
  const data = new Uint8ClampedArray(dim * dim * 4);

  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      const mx = Math.floor(x / scale) - margin;
      const my = Math.floor(y / scale) - margin;
      const dark =
        mx >= 0 && mx < modules && my >= 0 && my < modules && qr.modules.get(my, mx) === 1;
      const c = dark ? 0 : 255;
      const idx = (y * dim + x) * 4;
      data[idx] = c;
      data[idx + 1] = c;
      data[idx + 2] = c;
      data[idx + 3] = 255;
    }
  }
  return { data, width: dim, height: dim };
}

describe('XP & level-up rules (SPEC section 4 & PLAYER.md M3)', () => {
  it('awards win=100, loss=40, draw=40 and handles multi-level jumps and Lv.30 cap', () => {
    expect(XP_WIN).toBe(100);
    expect(XP_LOSS).toBe(40);
    expect(XP_DRAW).toBe(40);

    // Lv.1 needs 100 -> exact 100 levels up to Lv.2 with 0 xp
    expect(applyXp(1, 0, 100)).toEqual({ level: 2, xp: 0, leveledUp: true });

    // Multi-level jump: Lv.1 (needs 100) + Lv.2 (needs 120) = 220; 350 -> Lv.3 with 130 xp
    expect(applyXp(1, 0, 350)).toEqual({ level: 3, xp: 130, leveledUp: true });

    // Lv.29 needs 100 + 20*28 = 660; excess caps cleanly at Lv.30 with xp = 0
    expect(xpToNext(29)).toBe(660);
    expect(applyXp(29, 600, 100)).toEqual({ level: 30, xp: 0, leveledUp: true });

    // Already Lv.30 stays Lv.30 with xp = 0
    expect(applyXp(30, 0, 100)).toEqual({ level: 30, xp: 0, leveledUp: false });
  });
});

describe('LocalFighterSource (scan, rescan, remove, battle XP, corrupted storage)', () => {
  it('creates fighter on scan, returns same fighter on rescan keeping level/xp, and never stores raw text', async () => {
    const storage = new MemoryStorage();
    const source = new LocalFighterSource(storage, DEV_GEN_SECRET);

    const rawText = 'secret-receipt-qr-payload-2026';
    const hash = qrHash(rawText);

    const first = await source.scan(hash);
    expect(first.isNew).toBe(true);
    expect(first.fighter.level).toBe(1);
    expect(first.fighter.xp).toBe(0);
    expect(first.fighter.qrHash).toBe(hash);

    // Raw QR text must not appear anywhere in storage
    const storedJson = [...storage.map.values()].join('\n');
    expect(storedJson).not.toContain(rawText);
    expect(storedJson).toContain(hash);

    // Win a battle -> Lv.1 -> Lv.2
    const xpRes = await source.recordBattleResult(first.fighter.id, 'win');
    expect(xpRes.gainedXp).toBe(100);
    expect(xpRes.oldLevel).toBe(1);
    expect(xpRes.newLevel).toBe(2);
    expect(xpRes.oldStats).toEqual(statsAtLevel(first.fighter, 1));
    expect(xpRes.newStats).toEqual(statsAtLevel(first.fighter, 2));

    // Rescan same QR -> returns existing fighter with Lv.2 preserved
    const rescan = await source.scan(hash);
    expect(rescan.isNew).toBe(false);
    expect(rescan.fighter.id).toBe(first.fighter.id);
    expect(rescan.fighter.level).toBe(2);
    expect(await source.list()).toHaveLength(1);

    // Loss & draw grant +40 each (Lv.2 needs 120 -> 40 + 40 = 80, still Lv.2)
    const lossRes = await source.recordBattleResult(first.fighter.id, 'loss');
    expect(lossRes.gainedXp).toBe(40);
    expect(lossRes.fighter.xp).toBe(40);
    const drawRes = await source.recordBattleResult(first.fighter.id, 'draw');
    expect(drawRes.gainedXp).toBe(40);
    expect(drawRes.fighter.xp).toBe(80);

    // Remove & rescan -> recreates same fighter at Lv.1
    await source.remove(first.fighter.id);
    expect(await source.list()).toHaveLength(0);
    const recreated = await source.scan(hash);
    expect(recreated.isNew).toBe(true);
    expect(recreated.fighter.level).toBe(1);
    expect(recreated.fighter.characterId).toBe(first.fighter.characterId);
    expect(recreated.fighter.moves).toEqual(first.fighter.moves);
  });

  it('recovers gracefully from corrupted or incompatible localStorage data without throwing', async () => {
    const badPayloads = [
      '{not-valid-json',
      'null',
      '42',
      JSON.stringify({ version: 999, fighters: [] }),
      JSON.stringify({ version: 1, fighters: 'not-an-array' }),
    ];

    for (const bad of badPayloads) {
      const storage = new MemoryStorage();
      storage.setItem('qrf:collection', bad);
      const source = new LocalFighterSource(storage, DEV_GEN_SECRET);
      expect(await source.list()).toEqual([]);
      // Scanning still works cleanly after bad data
      const res = await source.scan(qrHash('recovery-test'));
      expect(res.isNew).toBe(true);
    }

    // Partially corrupted array: keeps valid fighter, filters out bad entries
    const storage = new MemoryStorage();
    const goodSource = new LocalFighterSource(storage, DEV_GEN_SECRET);
    const { fighter: good } = await goodSource.scan(qrHash('valid-one'));
    storage.setItem(
      'qrf:collection',
      JSON.stringify({
        version: 1,
        fighters: [
          good,
          { id: 'bad-hash', qrHash: 'INVALID', level: 1, xp: 0 },
          { ...good, id: 'bad-moves', moves: [3, 2, 1] },
          { ...good, id: 'bad-level', level: 99 },
          null,
        ],
      }),
    );
    const listed = await goodSource.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.id).toBe(good.id);
  });

  it('generates valid random CPU fighters', () => {
    const cpu = generateRandomCpuFighter(12345);
    expect(cpu.ruleVersion).toBe('v1');
    expect(cpu.characterId).toBeGreaterThanOrEqual(0);
    expect(cpu.characterId).toBeLessThanOrEqual(5);
  });
});

describe('QR image decode -> Fighter end-to-end', () => {
  it('decodes a real generated QR code image and produces the exact deterministic Fighter', async () => {
    const payload = 'https://qrcode-fighter.example/qr/night-market-01';
    const { data, width, height } = renderQrToRgba(payload);

    const decoded = decodeQrFromImageData(data, width, height);
    expect(decoded).toBe(payload);

    const hash = hashQrPayload(decoded!);
    const storage = new MemoryStorage();
    const source = new LocalFighterSource(storage, DEV_GEN_SECRET);
    const { fighter, isNew } = await source.scan(hash);

    expect(isNew).toBe(true);
    const expected = generateFighter(qrHash(payload), DEV_GEN_SECRET);
    expect({
      ruleVersion: fighter.ruleVersion,
      characterId: fighter.characterId,
      paletteId: fighter.paletteId,
      moves: fighter.moves,
      base: fighter.base,
      growthId: fighter.growthId,
    }).toEqual(expected);
  });

  it('returns null when image contains no QR code', () => {
    const blank = new Uint8ClampedArray(64 * 64 * 4).fill(255);
    expect(decodeQrFromImageData(blank, 64, 64)).toBeNull();
    expect(decodeQrBytesFromImageData(blank, 64, 64)).toBeNull();
  });

  it('decodes transparent-background QR PNGs by compositing onto white', () => {
    const payload = 'transparent-bg-qr-test';
    const { data, width, height } = renderQrToRgba(payload);
    // Turn all white pixels transparent (alpha = 0)
    const transparent = new Uint8ClampedArray(data);
    for (let i = 0; i < transparent.length; i += 4) {
      if (transparent[i] === 255) {
        transparent[i] = 0;
        transparent[i + 1] = 0;
        transparent[i + 2] = 0;
        transparent[i + 3] = 0;
      }
    }
    const decodedBytes = decodeQrBytesFromImageData(transparent, width, height);
    expect(decodedBytes).not.toBeNull();
    expect(hashQrPayload(decodedBytes!)).toBe(qrHash(payload));
  });

  it('decodes non-UTF-8 Big5 QR via raw binaryData bytes and hashes raw bytes identically for UTF-8', () => {
    // UTF-8 QR: raw bytes hash === qrHash(string)
    const utf8Text = '台灣夜市QR測試';
    const utf8Img = renderQrToRgba(utf8Text);
    const utf8Bytes = decodeQrBytesFromImageData(utf8Img.data, utf8Img.width, utf8Img.height);
    expect(utf8Bytes).not.toBeNull();
    expect(hashQrPayload(utf8Bytes!)).toBe(qrHash(utf8Text));

    // Big5 bytes for "中文" = [0xA4, 0xA4, 0xA4, 0xE5] (invalid UTF-8 sequence)
    const big5Bytes = new Uint8Array([0xa4, 0xa4, 0xa4, 0xe5]);
    const qr = QRCode.create([{ data: big5Bytes, mode: 'byte' }], { errorCorrectionLevel: 'M' });
    const scale = 6;
    const margin = 4;
    const modules = qr.modules.size;
    const dim = (modules + margin * 2) * scale;
    const rgba = new Uint8ClampedArray(dim * dim * 4);
    for (let y = 0; y < dim; y += 1) {
      for (let x = 0; x < dim; x += 1) {
        const mx = Math.floor(x / scale) - margin;
        const my = Math.floor(y / scale) - margin;
        const dark = mx >= 0 && mx < modules && my >= 0 && my < modules && qr.modules.get(my, mx) === 1;
        const c = dark ? 0 : 255;
        const idx = (y * dim + x) * 4;
        rgba[idx] = c;
        rgba[idx + 1] = c;
        rgba[idx + 2] = c;
        rgba[idx + 3] = 255;
      }
    }

    const decoded = decodeQrBytesFromImageData(rgba, dim, dim);
    expect(decoded).not.toBeNull();
    expect(Array.from(decoded!)).toEqual([0xa4, 0xa4, 0xa4, 0xe5]);
    expect(hashQrPayload(decoded!)).toBe(qrHash(big5Bytes));
  });

  it('stops late-arriving camera stream immediately if stop() is called while awaiting getUserMedia', async () => {
    let resolveStream!: (s: MediaStream) => void;
    const pendingStream = new Promise<MediaStream>((res) => {
      resolveStream = res;
    });

    let trackStopped = false;
    let playCalled = false;
    const fakeStream = {
      getTracks: () => [{ stop: () => { trackStopped = true; } }],
    } as unknown as MediaStream;
    const fakeVideo = {
      srcObject: null,
      play: async () => { playCalled = true; },
      setAttribute: () => {},
    } as unknown as HTMLVideoElement;

    const scanner = new CameraQrScanner(fakeVideo, () => pendingStream);
    const startPromise = scanner.start(() => {});
    // User switches view / clicks stop BEFORE permission prompt resolves
    scanner.stop();
    resolveStream(fakeStream);
    await startPromise;

    expect(trackStopped).toBe(true);
    expect(playCalled).toBe(false);
    expect(fakeVideo.srcObject).toBeNull();
  });

  it('handles blocked/throwing localStorage gracefully and invokes onStorageError without crashing', async () => {
    const throwingStorage: StorageLike = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    };

    const errors: string[] = [];
    const local = new LocalFighterSource(throwingStorage, DEV_GEN_SECRET, 'qrf:test', (m) => errors.push(m));
    expect(await local.list()).toEqual([]);
    const scanned = await local.scan(qrHash('in-memory-fallback'));
    expect(scanned.isNew).toBe(true);
    expect(await local.list()).toHaveLength(1);
    expect(errors.length).toBeGreaterThan(0);

    const serverErrors: string[] = [];
    const srv = new ServerFighterSource(
      '',
      throwingStorage,
      (async () => new Response(JSON.stringify({ playerId: 'p1', token: 't1' }), { status: 201 })) as unknown as typeof fetch,
      (m) => serverErrors.push(m),
    );
    expect(srv.getBalance()).toBeNull();
    // Should not throw when storage fails during credential read/write
    await expect(srv.remove('nonexistent')).resolves.toBeUndefined();
    expect(serverErrors.length).toBeGreaterThan(0);
  });

  it('decodes public/sample-qr.png to SAMPLE_QR_TEXT and SAMPLE_QR_HASH', () => {
    const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const pngBuf = readFileSync(resolve(rootDir, 'public/sample-qr.png'));
    const { width, height, rgba } = decodePng(pngBuf);
    const bytes = decodeQrBytesFromImageData(new Uint8ClampedArray(rgba), width, height);
    expect(bytes).not.toBeNull();
    expect(new TextDecoder().decode(bytes!)).toBe(SAMPLE_QR_TEXT);
    expect(hashQrPayload(bytes!)).toBe(SAMPLE_QR_HASH);
  });

  it('computes 8-way virtual joystick directions, deadzone, and push-to-edge run', () => {
    expect(computeJoystickBits(5, 5, 50)).toEqual({ bits: 0, runDir: 0 }); // inside deadzone
    expect(computeJoystickBits(25, 0, 50)).toEqual({ bits: INPUT_RIGHT, runDir: 0 });
    expect(computeJoystickBits(45, 0, 50)).toEqual({ bits: INPUT_RIGHT, runDir: 1 });
    expect(computeJoystickBits(-45, 0, 50)).toEqual({ bits: INPUT_LEFT, runDir: -1 });
    expect(computeJoystickBits(0, -30, 50)).toEqual({ bits: INPUT_UP, runDir: 0 });
    expect(computeJoystickBits(25, 25, 50)).toEqual({ bits: INPUT_RIGHT | INPUT_DOWN, runDir: 0 });
  });

  it('records visual hit FX (flash, sparks, damage numbers, hitstop) and respects screenShake toggle', () => {
    const f = generateFighter(SAMPLE_QR_HASH, DEV_GEN_SECRET);
    const prev = createMatch({
      fighters: [
        { fighter: f, level: 1 },
        { fighter: f, level: 1 },
      ],
      seed: 1,
    });
    const next = {
      ...step(prev, [0, 0]),
      fighters: [
        prev.fighters[0],
        { ...prev.fighters[1], hp: prev.fighters[1].hp - 40, action: 'hurt' as const },
      ] as typeof prev.fighters,
    };

    const fxOn = createHitFxState();
    recordHitFx(fxOn, prev, next, { screenShake: true, haptics: false });
    expect(fxOn.recoils[1].active).toBe(true);
    expect(fxOn.bounces[0].active).toBe(true);
    expect(fxOn.flashTicks[1]).toBeGreaterThan(0);
    expect(fxOn.damageNumbers).toHaveLength(1);
    expect(fxOn.damageNumbers[0]!.value).toBe(40);
    expect(fxOn.sparks.length).toBeGreaterThan(0);
    expect(fxOn.shakeTicks).toBeGreaterThan(0);

    const fxOff = createHitFxState();
    recordHitFx(fxOff, prev, next, { screenShake: false, haptics: false });
    expect(fxOff.shakeTicks).toBe(0);
    expect(fxOff.recoils[1].active).toBe(true);
  });

  it('routes QR payloads by prefix (QRFC1: challenge, QRFM1: transfer, others scan)', () => {
    expect(classifyQrPayload('QRFC1:abc.def')).toEqual({
      kind: 'challenge',
      text: 'QRFC1:abc.def',
    });
    expect(classifyQrPayload('  QRFM1:0123456789abcdef  ')).toEqual({
      kind: 'transfer',
      text: 'QRFM1:0123456789abcdef',
    });
    // Uint8Array decoded from QR image also routes by prefix
    const bytesCard = new TextEncoder().encode('QRFC1:payload.sig');
    expect(classifyQrPayload(bytesCard)).toEqual({
      kind: 'challenge',
      text: 'QRFC1:payload.sig',
    });
    // Regular QR and non-UTF-8 Big5 bytes remain 'scan' with original raw preserved
    const big5 = new Uint8Array([0xa4, 0xa4, 0xa4, 0xe5]);
    expect(classifyQrPayload(big5)).toEqual({ kind: 'scan', raw: big5 });
    expect(classifyQrPayload('https://example.com')).toEqual({
      kind: 'scan',
      raw: 'https://example.com',
    });
  });

  it('triggers sim run when joystick is pushed to edge even after walking > 0.2s', () => {
    const f = generateFighter(SAMPLE_QR_HASH, DEV_GEN_SECRET);
    let state = createMatch({
      fighters: [
        { fighter: f, level: 1 },
        { fighter: f, level: 1 },
      ],
      seed: 1,
    });
    const touch = new TouchInput();

    // Walk right for 30 ticks (0.5s > 0.2s double-tap window)
    touch.setJoystickOffset(25, 0, 50);
    for (let t = 0; t < 30; t += 1) {
      const inA = touch.readInput(state.fighters[0].facing, state.fighters[0]);
      state = step(state, [inA, 0]);
    }
    expect(state.fighters[0].action).toBe('walk');

    // Push stick all the way to the right edge -> injects [0, RIGHT, 0, RIGHT] -> sim enters 'run'
    touch.setJoystickOffset(48, 0, 50);
    let enteredRun = false;
    for (let t = 0; t < 6; t += 1) {
      const inA = touch.readInput(state.fighters[0].facing, state.fighters[0]);
      state = step(state, [inA, 0]);
      if (state.fighters[0].action === 'run') {
        enteredRun = true;
        break;
      }
    }
    expect(enteredRun).toBe(true);
  });

  it('triggers special button cleanly while holding Attack or during jab1 recovery', () => {
    const f = generateFighter(SAMPLE_QR_HASH, DEV_GEN_SECRET);

    // Case 1: Holding Attack, then tap special button -> releases attack for 1 tick then fires special
    let s1 = createMatch({
      fighters: [
        { fighter: f, level: 1 },
        { fighter: f, level: 1 },
      ],
      seed: 2,
    });
    const t1 = new TouchInput();
    // Hold Attack long enough that jab1 finishes while Attack is still held
    for (let i = 0; i < 20; i += 1) {
      const inA = t1.readInput(s1.fighters[0].facing, s1.fighters[0], INPUT_ATTACK);
      s1 = step(s1, [inA, 0]);
    }
    expect(s1.fighters[0].action).toBe('idle');
    expect((s1.fighters[0].prevInput & INPUT_ATTACK) !== 0).toBe(true);

    t1.triggerSpecial(0);
    let firedWhileHolding = false;
    for (let i = 0; i < 4; i += 1) {
      const inA = t1.readInput(s1.fighters[0].facing, s1.fighters[0], INPUT_ATTACK);
      s1 = step(s1, [inA, 0]);
      if (s1.fighters[0].action === 'special') {
        firedWhileHolding = true;
        break;
      }
    }
    expect(firedWhileHolding).toBe(true);

    // Case 2: Tap special during jab1 recovery -> buffers until idle and fires special
    let s2 = createMatch({
      fighters: [
        { fighter: f, level: 1 },
        { fighter: f, level: 1 },
      ],
      seed: 3,
    });
    const t2 = new TouchInput();
    // Start jab1
    s2 = step(s2, [INPUT_ATTACK, 0]);
    expect(s2.fighters[0].action).toBe('jab1');
    // Advance 4 ticks into jab1, then tap special button
    for (let i = 0; i < 4; i += 1) {
      s2 = step(s2, [0, 0]);
    }
    expect(s2.fighters[0].action).toBe('jab1');

    t2.triggerSpecial(1);
    let firedAfterJab = false;
    for (let i = 0; i < 16; i += 1) {
      const inA = t2.readInput(s2.fighters[0].facing, s2.fighters[0]);
      s2 = step(s2, [inA, 0]);
      if (s2.fighters[0].action === 'special') {
        firedAfterJab = true;
        break;
      }
    }
    expect(firedAfterJab).toBe(true);
  });

  it('spawns directional pixel blood only on unblocked/unshielded hits, respects bloodFx toggle, and caps particles', () => {
    const f = generateFighter(SAMPLE_QR_HASH, DEV_GEN_SECRET);
    const prev = createMatch({
      fighters: [
        { fighter: f, level: 1 },
        { fighter: f, level: 1 },
      ],
      seed: 4,
    });
    const unblockedNext = {
      ...step(prev, [0, 0]),
      fighters: [
        prev.fighters[0],
        { ...prev.fighters[1], hp: prev.fighters[1].hp - 40, action: 'hurt' as const },
      ] as typeof prev.fighters,
    };

    // Unblocked hit with bloodFx on -> spawns blood drops
    const fxBlood = createHitFxState();
    recordHitFx(fxBlood, prev, unblockedNext, { screenShake: true, haptics: false, bloodFx: true });
    expect(fxBlood.bloodDrops.length).toBeGreaterThan(0);

    // bloodFx off -> zero blood drops
    const fxNoBlood = createHitFxState();
    recordHitFx(fxNoBlood, prev, unblockedNext, { screenShake: true, haptics: false, bloodFx: false });
    expect(fxNoBlood.bloodDrops).toHaveLength(0);

    // Blocked hit -> zero blood drops, spawns guardFlash instead
    const blockedNext = {
      ...step(prev, [0, 0]),
      fighters: [
        prev.fighters[0],
        { ...prev.fighters[1], hp: prev.fighters[1].hp - 8, action: 'defend' as const },
      ] as typeof prev.fighters,
    };
    const fxBlocked = createHitFxState();
    recordHitFx(fxBlocked, prev, blockedNext, { screenShake: true, haptics: false, bloodFx: true });
    expect(fxBlocked.bloodDrops).toHaveLength(0);
    expect(fxBlocked.guardFlashes.length).toBeGreaterThan(0);

    // Shielded hit -> zero blood drops
    const prevShield = {
      ...prev,
      fighters: [
        prev.fighters[0],
        { ...prev.fighters[1], shieldTicks: 30, shieldReduce: 30 },
      ] as typeof prev.fighters,
    };
    const shieldedNext = {
      ...unblockedNext,
      fighters: [
        prev.fighters[0],
        { ...prev.fighters[1], hp: prev.fighters[1].hp - 12, shieldTicks: 29, shieldReduce: 30 },
      ] as typeof prev.fighters,
    };
    const fxShielded = createHitFxState();
    recordHitFx(fxShielded, prevShield, shieldedNext, { screenShake: true, haptics: false, bloodFx: true });
    expect(fxShielded.bloodDrops).toHaveLength(0);

    // Particle cap holds under repeated heavy hits
    const fxCapped = createHitFxState();
    for (let i = 0; i < 20; i += 1) {
      recordHitFx(fxCapped, prev, unblockedNext, { screenShake: false, haptics: false, bloodFx: true });
    }
    expect(fxCapped.bloodDrops.length).toBeLessThanOrEqual(MAX_BLOOD_DROPS);
  });

  it('persists feedback settings safely and falls back to defaults on corrupt or throwing storage', () => {
    const map = new Map<string, string>();
    const store: StorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => { map.set(k, v); },
    };

    saveFeedbackSettings({ screenShake: false, haptics: true, sfx: false, bloodFx: false }, store);
    expect(loadFeedbackSettings(store)).toEqual({
      screenShake: false,
      haptics: true,
      sfx: false,
      bloodFx: false,
    });

    // Corrupt JSON never crashes
    map.set('qrf:settings', '{bad-json');
    expect(loadFeedbackSettings(store)).toEqual({
      screenShake: true,
      haptics: true,
      sfx: true,
      bloodFx: true,
    });

    // Throwing storage never crashes
    const broken: StorageLike = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    };
    expect(() => saveFeedbackSettings({ screenShake: false, haptics: false, sfx: false, bloodFx: false }, broken)).not.toThrow();
    expect(loadFeedbackSettings(broken)).toEqual({
      screenShake: true,
      haptics: true,
      sfx: true,
      bloodFx: true,
    });
  });

  it('scales HUD fonts for narrow portrait canvases and hides canvas move list only when compact && touchControlsVisible', () => {
    // Mobile portrait 390px (canvas ~374px wide, touch controls visible) -> compact, hide move list
    const portrait = computeHudLayout({ canvasCssWidth: 374, touchControlsVisible: true });
    expect(portrait.compact).toBe(true);
    expect(portrait.showSpecialList).toBe(false);
    expect(portrait.nameFontPx * (374 / 800)).toBeGreaterThanOrEqual(10.5);
    expect(portrait.hpFontPx * (374 / 800)).toBeGreaterThanOrEqual(10);
    expect(portrait.timerFontPx * (374 / 800)).toBeGreaterThanOrEqual(13);
    expect(portrait.bannerTitlePx * (374 / 800)).toBeGreaterThanOrEqual(16);
    expect(portrait.bannerSubPx * (374 / 800)).toBeGreaterThanOrEqual(11);

    // Portrait 320px (canvas ~304px wide) -> winner banner remains >= 11 CSS px
    const tiny = computeHudLayout({ canvasCssWidth: 304, touchControlsVisible: true });
    expect(tiny.bannerSubPx * (304 / 800)).toBeGreaterThanOrEqual(11);
    expect(tiny.bannerTitlePx * (304 / 800)).toBeGreaterThanOrEqual(15);

    // Friendly Chinese error messages (never leaks raw network_error code)
    const netErr = new ApiClientError('network_error', 0);
    expect(netErr.message).not.toContain('network_error');
    expect(netErr.message).toContain('網路');

    // Narrow canvas without touch controls -> compact, still shows move list
    const narrowNoTouch = computeHudLayout({ canvasCssWidth: 374, touchControlsVisible: false });
    expect(narrowNoTouch.compact).toBe(true);
    expect(narrowNoTouch.showSpecialList).toBe(true);

    // Mobile landscape 844x390 (canvas ~693px wide, touch controls visible) -> wide, matches main
    const landscape = computeHudLayout({ canvasCssWidth: 693, touchControlsVisible: true });
    expect(landscape.compact).toBe(false);
    expect(landscape.showSpecialList).toBe(true);

    // Desktop 1280px (canvas 800px wide, touch controls present) -> wide, matches main
    const desktop = computeHudLayout({ canvasCssWidth: 800, touchControlsVisible: true });
    expect(desktop.compact).toBe(false);
    expect(desktop.showSpecialList).toBe(true);
  });
});
