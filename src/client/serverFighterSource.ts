import type { Fighter, OwnedFighter, SignatureRule, Stats } from '../gen/types.ts';
import type { Input, MatchFighterConfig } from '../sim/index.ts';
import { STORAGE_WARNING_MSG } from './fighterSource.ts';
import type { BattleXpResult, FighterSource, ScanResult, StorageLike } from './fighterSource.ts';

const AUTH_STORAGE_KEY = 'qrf:auth';

type AuthCreds = {
  playerId: string;
  token: string;
};

export type ServerMatchStart = {
  matchId: string;
  seed: number;
  fighters: [MatchFighterConfig, MatchFighterConfig];
  cpuSkill?: number;
  singleSpecial?: boolean;
  signatureRule?: SignatureRule;
};

export type ServerScanResult = ScanResult & {
  charged: boolean;
  balance: number;
};

export type ServerBattleResult = BattleXpResult & {
  outcome: 'win' | 'loss' | 'draw';
  oldStats: Stats;
  newStats: Stats;
};

export type VerifiedChallengeCard = {
  fighter: Fighter;
  level: number;
  exportedAt: number;
};

export type TransferCodeResult = {
  code: string;
  expiresAt: number;
};

const ERROR_MESSAGES: Record<string, string> = {
  network_error: '連不上伺服器，請檢查網路後重試。',
  insufficient_scans: '掃描次數不足（每日 00:00 自動補至 3 次）。',
  collection_full: '收藏已達上限（100 名），請先刪除不需要的角色。',
  invalid_qr_hash: 'QR 格式不正確，請重新掃描。',
  invalid_id: '角色或場次編號格式不正確。',
  invalid_mode: '對戰模式不正確。',
  invalid_cpu_skill_flag: '對戰參數格式有誤，請重新整理後再試。',
  invalid_single_special_flag: '對戰參數格式有誤，請重新整理後再試。',
  invalid_inputs: '對戰操作資料格式有誤。',
  invalid_json: '傳送的資料格式有誤。',
  payload_too_large: '傳送的資料過大。',
  fighter_not_found: '找不到這名角色，請重新整理收藏。',
  match_not_found: '找不到這場對戰紀錄，請重新開打。',
  too_many_active_matches: '進行中的對戰場次過多，請稍後再試。',
  match_expired: '對戰場次已逾時（超過 10 分鐘），請重新開打。',
  match_not_finished: '對戰尚未分出勝負，無法結算經驗。',
  too_early: '對戰結算過快，正在自動重試…',
  unauthorized: '帳號驗證失效，請建立新帳號繼續遊玩。',
  invalid_challenge_card: '無效或已遭竄改的挑戰卡。',
  invalid_transfer_code: '搬家碼格式不正確。',
  transfer_not_found: '找不到此搬家碼（可能已作廢或輸入錯誤）。',
  transfer_already_redeemed: '此搬家碼已被兌換。',
  transfer_expired: '此搬家碼已超過 24 小時有效期限。',
  cannot_redeem_own_transfer: '無法兌換自己帳號產生的搬家碼。',
  already_owned: '你的收藏中已經擁有此 QRCode 的角色，無法重複接收。',
  not_found: '找不到請求的功能。',
  internal_error: '伺服器暫時發生問題，請稍後重試。',
};

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super(ERROR_MESSAGES[code] ?? '伺服器暫時發生問題，請稍後重試。');
    this.code = code;
    this.status = status;
  }
}

export class ServerFighterSource implements FighterSource {
  private readonly baseUrl: string;
  private readonly storage: StorageLike | null;
  private readonly fetchImpl: typeof fetch;
  private readonly onStorageError?: (message: string) => void;
  private memoryCreds: AuthCreds | null = null;
  private cachedBalance: number | null = null;
  private authPromise: Promise<AuthCreds> | null = null;

  constructor(
    baseUrl = '',
    storage?: StorageLike,
    fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
    onStorageError?: (message: string) => void,
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.onStorageError = onStorageError;
    let resolved: StorageLike | null = null;
    if (storage !== undefined) {
      resolved = storage;
    } else {
      try {
        resolved = globalThis.localStorage;
      } catch {
        this.onStorageError?.(STORAGE_WARNING_MSG);
      }
    }
    this.storage = resolved;
    this.fetchImpl = fetchImpl;
  }

  getBalance(): number | null {
    return this.cachedBalance;
  }

  resetAuth(): void {
    this.memoryCreds = null;
    this.cachedBalance = null;
    if (!this.storage) return;
    try {
      this.storage.setItem(AUTH_STORAGE_KEY, '');
    } catch {
      this.onStorageError?.(STORAGE_WARNING_MSG);
    }
  }

  private readCreds(): AuthCreds | null {
    if (this.memoryCreds) return this.memoryCreds;
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AuthCreds>;
      if (typeof parsed.playerId === 'string' && typeof parsed.token === 'string') {
        this.memoryCreds = { playerId: parsed.playerId, token: parsed.token };
        return this.memoryCreds;
      }
      return null;
    } catch {
      this.onStorageError?.(STORAGE_WARNING_MSG);
      return null;
    }
  }

  private saveCreds(creds: AuthCreds): void {
    this.memoryCreds = creds;
    if (!this.storage) return;
    try {
      this.storage.setItem(AUTH_STORAGE_KEY, JSON.stringify(creds));
    } catch {
      this.onStorageError?.(STORAGE_WARNING_MSG);
    }
  }

  private async ensureAuth(): Promise<AuthCreds> {
    const existing = this.readCreds();
    if (existing) return existing;

    if (!this.authPromise) {
      this.authPromise = (async () => {
        const res = await this.rawFetch('/api/players', { method: 'POST' });
        const data = (await res.json()) as AuthCreds;
        this.saveCreds(data);
        return data;
      })().finally(() => {
        this.authPromise = null;
      });
    }
    return this.authPromise;
  }

  private async rawFetch(path: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    } catch {
      throw new ApiClientError('network_error', 0);
    }
    if (!res.ok) {
      let code = `http_${res.status}`;
      try {
        const body = (await res.json()) as { error?: string };
        if (typeof body.error === 'string') code = body.error;
      } catch {
        // Non-JSON error body
      }
      throw new ApiClientError(code, res.status);
    }
    return res;
  }

  private async authFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const creds = await this.ensureAuth();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${creds.token}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return this.rawFetch(path, { ...init, headers });
  }

  async list(): Promise<OwnedFighter[]> {
    const res = await this.authFetch('/api/me', { method: 'GET' });
    const data = (await res.json()) as {
      playerId: string;
      balance: number;
      fighters: OwnedFighter[];
    };
    this.cachedBalance = data.balance;
    return data.fighters;
  }

  async scan(hash: string): Promise<ServerScanResult> {
    const res = await this.authFetch('/api/scans', {
      method: 'POST',
      body: JSON.stringify({ qrHash: hash }),
    });
    const data = (await res.json()) as {
      fighter: OwnedFighter;
      charged: boolean;
      isNew?: boolean;
      balance: number;
    };
    this.cachedBalance = data.balance;
    return {
      fighter: data.fighter,
      isNew: typeof data.isNew === 'boolean' ? data.isNew : data.charged,
      charged: data.charged,
      balance: data.balance,
    };
  }

  async remove(id: string): Promise<void> {
    await this.authFetch(`/api/fighters/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async recordBattleResult(): Promise<BattleXpResult> {
    throw new Error('Use startCpuMatch + submitCpuMatchResult for server-authoritative matches');
  }

  async startCpuMatch(
    fighterId: string,
    mode: 'free' | 'fair',
    challengeCard?: string,
  ): Promise<ServerMatchStart> {
    const payload: Record<string, unknown> = {
      fighterId,
      mode,
      cpuSkillSupported: true,
      singleSpecialSupported: true,
      signatureRuleSupported: 2,
    };
    if (challengeCard !== undefined) {
      payload.challengeCard = challengeCard;
    }
    const res = await this.authFetch('/api/matches', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return (await res.json()) as ServerMatchStart;
  }

  async submitCpuMatchResult(matchId: string, inputs: Input[]): Promise<ServerBattleResult> {
    const res = await this.authFetch(`/api/matches/${encodeURIComponent(matchId)}/result`, {
      method: 'POST',
      body: JSON.stringify({ inputs }),
    });
    return (await res.json()) as ServerBattleResult;
  }

  async createChallengeCard(fighterId: string): Promise<string> {
    const res = await this.authFetch(
      `/api/fighters/${encodeURIComponent(fighterId)}/challenge-card`,
      { method: 'POST' },
    );
    const data = (await res.json()) as { card: string };
    return data.card;
  }

  async verifyChallengeCard(card: string): Promise<VerifiedChallengeCard> {
    const res = await this.authFetch('/api/challenge-cards/verify', {
      method: 'POST',
      body: JSON.stringify({ card }),
    });
    return (await res.json()) as VerifiedChallengeCard;
  }

  async createTransferCode(fighterId: string): Promise<TransferCodeResult> {
    const res = await this.authFetch(
      `/api/fighters/${encodeURIComponent(fighterId)}/transfer-code`,
      { method: 'POST' },
    );
    return (await res.json()) as TransferCodeResult;
  }

  async redeemTransferCode(code: string): Promise<OwnedFighter> {
    const res = await this.authFetch('/api/transfers/redeem', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    const data = (await res.json()) as { fighter: OwnedFighter };
    return data.fighter;
  }
}
