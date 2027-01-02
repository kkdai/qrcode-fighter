import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { extname, normalize, resolve } from 'node:path';
import { generateFighter, qrHash } from '../gen/generate.ts';
import {
  MAX_CPU_SKILL,
  MAX_TICKS,
  TICKS_PER_SECOND,
  cpuInput,
  createMatch,
  step,
} from '../sim/index.ts';
import type { Input } from '../sim/index.ts';
import {
  createChallengeCard,
  generateTransferCode,
  isValidTransferCodeFormat,
  verifyChallengeCard,
} from './cards.ts';
import { StoreError } from './store.ts';
import type { MatchMode, Store } from './store.ts';

export const MAX_BODY_BYTES = 128 * 1024;
const MAX_INPUTS_LENGTH = MAX_TICKS + 100; // 5400 + 100 buffer
const REPLAY_TIME_TOLERANCE_MS = 2000;
const QR_HASH_PATTERN = /^[0-9a-f]{64}$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const VALID_INPUT_MASK = 0x7f;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.flac': 'audio/flac',
  '.mp3': 'audio/mpeg',
};

export type ServerOptions = {
  store: Store;
  genSecret: string;
  staticDir?: string;
  now?: () => number;
  silentLog?: boolean;
};

export type ApiRequest = {
  method: string;
  url: string;
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
  bodyTooLarge?: boolean;
};

export type ApiResponse = {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
};

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function isValidEntityId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  if (!SAFE_ID_PATTERN.test(id)) return false;
  // Firestore reserves document IDs matching __*__
  if (id.startsWith('__') && id.endsWith('__')) return false;
  return true;
}

function decodeAndValidateId(rawSegment: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    throw new HttpError(400, 'invalid_id');
  }
  if (!isValidEntityId(decoded)) {
    throw new HttpError(400, 'invalid_id');
  }
  return decoded;
}

function safePathnameForLog(rawUrl: string): string {
  try {
    return new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    return rawUrl.split('?')[0]?.slice(0, 120) ?? '/';
  }
}

function jsonResponse(status: number, body: unknown): ApiResponse {
  return {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: Buffer.from(JSON.stringify(body), 'utf8'),
  };
}

class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function parseJsonBody(rawBody: Buffer, bodyTooLarge?: boolean): unknown {
  if (bodyTooLarge || rawBody.length > MAX_BODY_BYTES) {
    throw new HttpError(413, 'payload_too_large');
  }
  if (rawBody.length === 0) return {};
  try {
    return JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

function extractBearerToken(headers: Record<string, string | undefined>): string | null {
  const auth = headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function serveStaticFile(reqPath: string, staticDir: string): ApiResponse | null {
  const clean = reqPath === '/' ? '/index.html' : reqPath;
  const rel = normalize(clean).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
  const fullPath = resolve(staticDir, rel);
  if (!fullPath.startsWith(resolve(staticDir))) {
    return null;
  }
  if (!existsSync(fullPath) || !statSync(fullPath).isFile()) {
    return null;
  }
  const ext = extname(fullPath).toLowerCase();
  const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
  return {
    status: 200,
    headers: { 'Content-Type': mime },
    body: readFileSync(fullPath),
  };
}

export function createRequestHandler(
  options: ServerOptions,
): (req: ApiRequest) => Promise<ApiResponse> {
  const { store, genSecret } = options;
  const staticDir = options.staticDir;
  const now = options.now ?? (() => Date.now());

  async function requireAuth(headers: Record<string, string | undefined>): Promise<string> {
    const token = extractBearerToken(headers);
    if (!token) throw new HttpError(401, 'unauthorized');
    const tokenHash = sha256Hex(token);
    const player = await store.findPlayerByTokenHash(tokenHash);
    if (!player) throw new HttpError(401, 'unauthorized');
    return player.playerId;
  }

  return async (req: ApiRequest): Promise<ApiResponse> => {
    try {
      const method = req.method.toUpperCase();
      let pathname: string;
      try {
        pathname = new URL(req.url, 'http://localhost').pathname;
      } catch {
        return jsonResponse(400, { error: 'invalid_url' });
      }

      if (req.bodyTooLarge || req.rawBody.length > MAX_BODY_BYTES) {
        return jsonResponse(413, { error: 'payload_too_large' });
      }

      if (!pathname.startsWith('/api')) {
        if (method === 'GET' && staticDir) {
          const fileRes = serveStaticFile(pathname, staticDir);
          if (fileRes) return fileRes;
        }
        return jsonResponse(404, { error: 'not_found' });
      }

      if (method === 'GET' && pathname === '/api/health') {
        return jsonResponse(200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/players') {
        const playerId = `p_${randomBytes(12).toString('hex')}`;
        const token = randomBytes(32).toString('hex');
        const tokenHash = sha256Hex(token);

        await store.createPlayer({ playerId, tokenHash, nowMs: now() });
        return jsonResponse(201, { playerId, token });
      }

      if (method === 'GET' && pathname === '/api/me') {
        const playerId = await requireAuth(req.headers);
        const me = await store.getMe(playerId, now());
        return jsonResponse(200, me);
      }

      if (method === 'POST' && pathname === '/api/scans') {
        const playerId = await requireAuth(req.headers);
        const body = parseJsonBody(req.rawBody, req.bodyTooLarge) as Record<string, unknown>;
        const hash = body?.qrHash;
        if (typeof hash !== 'string' || !QR_HASH_PATTERN.test(hash)) {
          throw new HttpError(400, 'invalid_qr_hash');
        }
        const generatedFighter = generateFighter(hash, genSecret);
        const fighterId = `f_${hash.slice(0, 16)}`;
        const result = await store.scanQr({
          playerId,
          qrHash: hash,
          fighterId,
          generatedFighter,
          nowMs: now(),
        });
        return jsonResponse(200, result);
      }

      const fighterMatch = /^\/api\/fighters\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && fighterMatch) {
        const playerId = await requireAuth(req.headers);
        const fighterId = decodeAndValidateId(fighterMatch[1]!);
        const deleted = await store.deleteFighter(playerId, fighterId);
        if (!deleted) {
          throw new HttpError(404, 'fighter_not_found');
        }
        return jsonResponse(200, { deleted: true });
      }

      const challengeCardMatch = /^\/api\/fighters\/([^/]+)\/challenge-card$/.exec(pathname);
      if (method === 'POST' && challengeCardMatch) {
        const playerId = await requireAuth(req.headers);
        const fighterId = decodeAndValidateId(challengeCardMatch[1]!);
        const owned = await store.getFighter(playerId, fighterId);
        if (!owned) {
          throw new HttpError(404, 'fighter_not_found');
        }
        const card = createChallengeCard(owned, genSecret, now());
        return jsonResponse(200, { card });
      }

      if (method === 'POST' && pathname === '/api/challenge-cards/verify') {
        await requireAuth(req.headers);
        const body = parseJsonBody(req.rawBody, req.bodyTooLarge) as Record<string, unknown>;
        const snapshot = verifyChallengeCard(body?.card, genSecret);
        if (!snapshot) {
          throw new HttpError(400, 'invalid_challenge_card');
        }
        return jsonResponse(200, {
          fighter: snapshot.fighter,
          level: snapshot.level,
          exportedAt: snapshot.exportedAt,
        });
      }

      const transferCodeMatch = /^\/api\/fighters\/([^/]+)\/transfer-code$/.exec(pathname);
      if (method === 'POST' && transferCodeMatch) {
        const playerId = await requireAuth(req.headers);
        const fighterId = decodeAndValidateId(transferCodeMatch[1]!);
        const code = generateTransferCode();
        const codeHash = sha256Hex(code);
        const { expiresAt } = await store.createTransferCode({
          playerId,
          fighterId,
          codeHash,
          nowMs: now(),
        });
        return jsonResponse(201, { code, expiresAt });
      }

      if (method === 'POST' && pathname === '/api/transfers/redeem') {
        const playerId = await requireAuth(req.headers);
        const body = parseJsonBody(req.rawBody, req.bodyTooLarge) as Record<string, unknown>;
        const code = body?.code;
        if (!isValidTransferCodeFormat(code)) {
          throw new HttpError(400, 'invalid_transfer_code');
        }
        const codeHash = sha256Hex(code);
        const { fighter } = await store.redeemTransferCode({
          toPlayerId: playerId,
          codeHash,
          nowMs: now(),
        });
        return jsonResponse(200, { fighter });
      }

      if (method === 'POST' && pathname === '/api/matches') {
        const playerId = await requireAuth(req.headers);
        const body = parseJsonBody(req.rawBody, req.bodyTooLarge) as Record<string, unknown>;
        const fighterId = body?.fighterId;
        const mode = body?.mode;
        if (!isValidEntityId(fighterId)) {
          throw new HttpError(400, 'invalid_id');
        }
        if (mode !== 'free' && mode !== 'fair') {
          throw new HttpError(400, 'invalid_mode');
        }
        const rawCpuSkillSupported = body?.cpuSkillSupported;
        if (rawCpuSkillSupported !== undefined && typeof rawCpuSkillSupported !== 'boolean') {
          throw new HttpError(400, 'invalid_cpu_skill_flag');
        }
        const rawSingleSpecialSupported = body?.singleSpecialSupported;
        if (
          rawSingleSpecialSupported !== undefined &&
          typeof rawSingleSpecialSupported !== 'boolean'
        ) {
          throw new HttpError(400, 'invalid_single_special_flag');
        }
        const useCpuSkill = rawCpuSkillSupported === true;
        const singleSpecial = rawSingleSpecialSupported === true;
        const rawSigRule = body?.signatureRuleSupported;
        const signatureRule: 2 | 3 | undefined = singleSpecial
          ? rawSigRule === 3
            ? 3
            : rawSigRule === 2
              ? 2
              : undefined
          : undefined;

        const matchId = `m_${randomBytes(12).toString('hex')}`;
        const seed = (randomBytes(4).readUInt32BE(0) >>> 0) || 1;

        let cpuFighter;
        let cpuLevel: number | undefined;
        const isChallenge = body?.challengeCard !== undefined;
        if (isChallenge) {
          const snapshot = verifyChallengeCard(body.challengeCard, genSecret);
          if (!snapshot) {
            throw new HttpError(400, 'invalid_challenge_card');
          }
          cpuFighter = snapshot.fighter;
          cpuLevel = snapshot.level;
        } else {
          const cpuHash = qrHash(`cpu:${matchId}:${seed}`);
          cpuFighter = generateFighter(cpuHash, genSecret);
        }

        const rec = await store.createMatchRecord({
          matchId,
          playerId,
          fighterId,
          mode: mode as MatchMode,
          seed,
          cpuFighter,
          cpuLevel,
          useCpuSkill,
          ranked: useCpuSkill && !isChallenge,
          singleSpecial,
          signatureRule,
          nowMs: now(),
        });

        return jsonResponse(201, {
          matchId: rec.matchId,
          seed: rec.seed,
          fighters: rec.fighters,
          ...(rec.cpuSkill !== undefined ? { cpuSkill: rec.cpuSkill } : {}),
          ...(rec.singleSpecial ? { singleSpecial: true } : {}),
          ...(rec.signatureRule === 2 || rec.signatureRule === 3
            ? { signatureRule: rec.signatureRule }
            : {}),
        });
      }

      const resultMatch = /^\/api\/matches\/([^/]+)\/result$/.exec(pathname);
      if (method === 'POST' && resultMatch) {
        const playerId = await requireAuth(req.headers);
        const matchId = decodeAndValidateId(resultMatch[1]!);
        const body = parseJsonBody(req.rawBody, req.bodyTooLarge) as Record<string, unknown>;
        const rawInputs = body?.inputs;

        if (!Array.isArray(rawInputs) || rawInputs.length > MAX_INPUTS_LENGTH) {
          throw new HttpError(400, 'invalid_inputs');
        }
        const inputs: Input[] = new Array<Input>(rawInputs.length);
        for (let i = 0; i < rawInputs.length; i += 1) {
          const v = rawInputs[i];
          if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > VALID_INPUT_MASK) {
            throw new HttpError(400, 'invalid_inputs');
          }
          inputs[i] = v;
        }

        const rec = await store.getMatchRecord(playerId, matchId);
        if (!rec) {
          throw new HttpError(404, 'match_not_found');
        }
        if (rec.settledResult !== null) {
          return jsonResponse(200, rec.settledResult);
        }
        const nowMs = now();
        if (nowMs > rec.expiresAt) {
          throw new HttpError(410, 'match_expired');
        }

        // Authoritative server replay using identical sim + CPU AI (legacy records default to MAX_CPU_SKILL=10, singleSpecial=false, signatureRule=1)
        const matchCpuSkill = rec.cpuSkill ?? MAX_CPU_SKILL;
        let state = createMatch({
          fighters: rec.fighters,
          seed: rec.seed,
          singleSpecial: rec.singleSpecial ?? false,
          signatureRule: rec.signatureRule ?? 1,
        });
        for (let i = 0; i < inputs.length && state.winner === null; i += 1) {
          const inB = cpuInput(state, 1, matchCpuSkill);
          state = step(state, [inputs[i]!, inB]);
        }

        if (state.winner === null) {
          throw new HttpError(400, 'match_not_finished');
        }

        // Enforce minimum real elapsed time matching replay duration (2s tolerance)
        const minElapsedMs = Math.max(
          0,
          Math.floor((state.tick / TICKS_PER_SECOND) * 1000) - REPLAY_TIME_TOLERANCE_MS,
        );
        if (nowMs - rec.createdAt < minElapsedMs) {
          throw new HttpError(425, 'too_early');
        }

        const outcome = state.winner === 0 ? 'win' : state.winner === 1 ? 'loss' : 'draw';
        const settled = await store.settleMatchRecord({
          playerId,
          matchId,
          outcome,
          nowMs,
        });
        return jsonResponse(200, settled);
      }

      return jsonResponse(404, { error: 'not_found' });
    } catch (err: unknown) {
      if (err instanceof HttpError) {
        return jsonResponse(err.status, { error: err.code });
      }
      if (err instanceof StoreError) {
        return jsonResponse(err.status, { error: err.code });
      }
      return jsonResponse(500, { error: 'internal_error' });
    }
  };
}

type BodyReadResult =
  | { status: 'ok'; buffer: Buffer }
  | { status: 'too_large' }
  | { status: 'aborted' };

function readStreamCapped(req: IncomingMessage): Promise<BodyReadResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    let tooLarge = false;

    const finish = (res: BodyReadResult): void => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    req.on('data', (chunk: Buffer | Uint8Array) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        // Drain remaining bytes cleanly without destroying socket so 413 response sends cleanly
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (tooLarge) {
        finish({ status: 'too_large' });
      } else {
        finish({ status: 'ok', buffer: Buffer.concat(chunks) });
      }
    });

    req.on('aborted', () => {
      finish({ status: 'aborted' });
    });

    req.on('error', () => {
      finish({ status: 'aborted' });
    });
  });
}

export function createServerApp(options: ServerOptions): Server {
  const handleRequest = createRequestHandler(options);
  const silentLog = options.silentLog ?? false;

  return createServer((req, res) => {
    const startMs = Date.now();
    const method = req.method ?? 'GET';
    const url = req.url ?? '/';

    // Capture headers BEFORE reading body (socket may close mid-body)
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
    }

    void (async () => {
      try {
        const bodyRes = await readStreamCapped(req);
        if (bodyRes.status === 'aborted') {
          return;
        }

        const apiRes =
          bodyRes.status === 'too_large'
            ? jsonResponse(413, { error: 'payload_too_large' })
            : await handleRequest({
                method,
                url,
                headers,
                rawBody: bodyRes.buffer,
              });

        if (!res.writableEnded && !res.destroyed) {
          res.writeHead(apiRes.status, apiRes.headers);
          res.end(apiRes.body);
        }
      } catch {
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          const fallback = jsonResponse(500, { error: 'internal_error' });
          res.writeHead(fallback.status, fallback.headers);
          res.end(fallback.body);
        }
      } finally {
        if (!silentLog) {
          const pathname = safePathnameForLog(url);
          process.stdout.write(`${method} ${pathname} ${res.statusCode} ${Date.now() - startMs}ms\n`);
        }
      }
    })();
  });
}
