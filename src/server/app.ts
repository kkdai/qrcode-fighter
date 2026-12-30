import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { extname, normalize, resolve } from 'node:path';
import { generateFighter, qrHash } from '../gen/generate.ts';
import { cpuInput, createMatch, MAX_TICKS, step } from '../sim/index.ts';
import type { Input } from '../sim/index.ts';
import { StoreError } from './store.ts';
import type { MatchMode, Store } from './store.ts';

export const MAX_BODY_BYTES = 128 * 1024;
const MAX_INPUTS_LENGTH = MAX_TICKS + 100; // 5400 + 100 buffer
const QR_HASH_PATTERN = /^[0-9a-f]{64}$/;
const VALID_INPUT_MASK = 0x7f;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

export type ServerOptions = {
  store: Store;
  genSecret: string;
  ipSalt?: string;
  staticDir?: string;
  now?: () => number;
  silentLog?: boolean;
};

export type ApiRequest = {
  method: string;
  url: string;
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
  ip: string;
};

export type ApiResponse = {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
};

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function deriveIpSalt(genSecret: string, explicitIpSalt?: string): string {
  if (explicitIpSalt && explicitIpSalt.length > 0) {
    return explicitIpSalt;
  }
  return createHmac('sha256', genSecret).update('qrf:ip-salt:v1', 'utf8').digest('hex');
}

/**
 * Cloud Run appends the real client IP as the last entry in X-Forwarded-For;
 * earlier entries can be spoofed by the client.
 */
export function extractClientIp(
  xForwardedFor: string | undefined,
  remoteAddress: string | undefined,
): string {
  if (typeof xForwardedFor === 'string' && xForwardedFor.length > 0) {
    const parts = xForwardedFor
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (parts.length > 0) {
      return parts[parts.length - 1]!;
    }
  }
  return remoteAddress ?? 'unknown';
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

function parseJsonBody(rawBody: Buffer): unknown {
  if (rawBody.length > MAX_BODY_BYTES) {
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
  const ipSalt = deriveIpSalt(genSecret, options.ipSalt);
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
    const method = req.method.toUpperCase();
    const parsedUrl = new URL(req.url, 'http://localhost');
    const pathname = parsedUrl.pathname;

    try {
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
        const clientIp = extractClientIp(req.headers['x-forwarded-for'], req.ip);
        const ipHash = sha256Hex(`${ipSalt}:${clientIp}`);

        await store.createPlayer({ playerId, tokenHash, ipHash, nowMs: now() });
        return jsonResponse(201, { playerId, token });
      }

      if (method === 'GET' && pathname === '/api/me') {
        const playerId = await requireAuth(req.headers);
        const me = await store.getMe(playerId, now());
        return jsonResponse(200, me);
      }

      if (method === 'POST' && pathname === '/api/scans') {
        const playerId = await requireAuth(req.headers);
        const body = parseJsonBody(req.rawBody) as Record<string, unknown>;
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
        const fighterId = decodeURIComponent(fighterMatch[1]!);
        const deleted = await store.deleteFighter(playerId, fighterId);
        if (!deleted) {
          throw new HttpError(404, 'fighter_not_found');
        }
        return jsonResponse(200, { deleted: true });
      }

      if (method === 'POST' && pathname === '/api/matches') {
        const playerId = await requireAuth(req.headers);
        const body = parseJsonBody(req.rawBody) as Record<string, unknown>;
        const fighterId = body?.fighterId;
        const mode = body?.mode;
        if (typeof fighterId !== 'string' || fighterId.length === 0) {
          throw new HttpError(400, 'invalid_fighter_id');
        }
        if (mode !== 'free' && mode !== 'fair') {
          throw new HttpError(400, 'invalid_mode');
        }

        const matchId = `m_${randomBytes(12).toString('hex')}`;
        const seed = (randomBytes(4).readUInt32BE(0) >>> 0) || 1;
        const cpuHash = qrHash(`cpu:${matchId}:${seed}`);
        const cpuFighter = generateFighter(cpuHash, genSecret);

        const rec = await store.createMatchRecord({
          matchId,
          playerId,
          fighterId,
          mode: mode as MatchMode,
          seed,
          cpuFighter,
          nowMs: now(),
        });

        return jsonResponse(201, {
          matchId: rec.matchId,
          seed: rec.seed,
          fighters: rec.fighters,
        });
      }

      const resultMatch = /^\/api\/matches\/([^/]+)\/result$/.exec(pathname);
      if (method === 'POST' && resultMatch) {
        const playerId = await requireAuth(req.headers);
        const matchId = decodeURIComponent(resultMatch[1]!);
        const body = parseJsonBody(req.rawBody) as Record<string, unknown>;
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

        // Authoritative server replay using identical sim + CPU AI
        let state = createMatch({ fighters: rec.fighters, seed: rec.seed });
        for (let i = 0; i < inputs.length && state.winner === null; i += 1) {
          const inB = cpuInput(state, 1);
          state = step(state, [inputs[i]!, inB]);
        }

        if (state.winner === null) {
          throw new HttpError(400, 'match_not_finished');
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

async function readStreamCapped(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > MAX_BODY_BYTES + 1) {
      return Buffer.alloc(MAX_BODY_BYTES + 1);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export function createServerApp(options: ServerOptions): Server {
  const handleRequest = createRequestHandler(options);
  const silentLog = options.silentLog ?? false;

  return createServer((req, res) => {
    const startMs = Date.now();
    const method = req.method ?? 'GET';
    const url = req.url ?? '/';

    void (async () => {
      const rawBody = await readStreamCapped(req);
      const headers: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
      }
      const ip = extractClientIp(headers['x-forwarded-for'], req.socket.remoteAddress);

      const apiRes = await handleRequest({ method, url, headers, rawBody, ip });
      res.writeHead(apiRes.status, apiRes.headers);
      res.end(apiRes.body);
    })().finally(() => {
      if (!silentLog) {
        const pathname = new URL(url, 'http://localhost').pathname;
        process.stdout.write(`${method} ${pathname} ${res.statusCode} ${Date.now() - startMs}ms\n`);
      }
    });
  });
}
