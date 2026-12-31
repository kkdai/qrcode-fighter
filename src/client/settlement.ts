import type { Input } from '../sim/index.ts';
import type { BattleOutcome, BattleXpResult } from './fighterSource.ts';
import { ApiClientError } from './serverFighterSource.ts';

export type SettlementSnapshot = {
  gen: number;
  mode: 'cpu' | 'pvp';
  p1Id: string | null;
  serverMatchId: string | null;
  recordedInputs: Input[];
  outcome: BattleOutcome;
  winnerText: string;
  outcomeLabel: string;
};

export type PendingSettlementEntry = {
  id: string;
  snapshot: SettlementSnapshot;
  lastError: string;
  retry: () => Promise<void>;
};

export type SettlementHooks = {
  isCurrentMatch: (gen: number) => boolean;
  submitServer: (matchId: string, inputs: Input[]) => Promise<BattleXpResult>;
  submitLocal: (p1Id: string, outcome: BattleOutcome) => Promise<BattleXpResult>;
  refreshCollection: () => Promise<void>;
  clearNetworkError: () => void;
  showNetworkError?: (msg: string, retry?: () => Promise<void>, err?: unknown) => void;
  pendingQueue?: PendingSettlementQueue;
  onSuccessUi: (res: BattleXpResult, snap: SettlementSnapshot) => void;
  onRetryingUi: (snap: SettlementSnapshot) => void;
  onErrorUi: (msg: string, snap: SettlementSnapshot) => void;
  onPvpUi: (snap: SettlementSnapshot) => void;
  scheduleRetry?: (fn: () => void, delayMs: number) => void;
};

/**
 * Returns true if the server error is permanent (retrying the same match can never succeed),
 * such as match_expired, already_settled, invalid/unknown match, or 400/404/409/410.
 */
export function isPermanentSettlementError(err: unknown): boolean {
  if (!(err instanceof ApiClientError)) return false;
  if (err.status === 400 || err.status === 404 || err.status === 409 || err.status === 410) {
    return true;
  }
  const lower = err.message.toLowerCase();
  return (
    lower.includes('match_expired') ||
    lower.includes('expired') ||
    lower.includes('already_settled') ||
    lower.includes('not_found')
  );
}

/**
 * Independent queue for failed/pending match settlements.
 * Supports multiple concurrent pending settlements and is NEVER cleared by
 * unrelated operations (scan, rematch, refreshCollection). Only removed when
 * that specific settlement succeeds or receives a permanent server error.
 */
export class PendingSettlementQueue {
  private readonly entries = new Map<string, PendingSettlementEntry>();
  private readonly listeners = new Set<() => void>();

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  list(): PendingSettlementEntry[] {
    return Array.from(this.entries.values());
  }

  size(): number {
    return this.entries.size;
  }

  upsert(entry: PendingSettlementEntry): void {
    this.entries.set(entry.id, entry);
    this.emit();
  }

  remove(id: string): void {
    if (this.entries.delete(id)) {
      this.emit();
    }
  }

  async retryAll(): Promise<void> {
    const current = this.list();
    for (const entry of current) {
      await entry.retry();
    }
  }
}

/**
 * Executes match settlement using an immutable snapshot of the finished match.
 * Leaving the battle or starting a new match NEVER cancels submission, 425 retry,
 * manual retry, or collection refresh — `isCurrentMatch(gen)` only gates whether
 * the settlement panel DOM of the current view is updated.
 */
export async function runMatchSettlement(
  snapshot: SettlementSnapshot,
  hooks: SettlementHooks,
): Promise<void> {
  const snap: SettlementSnapshot = {
    ...snapshot,
    recordedInputs: [...snapshot.recordedInputs],
  };

  if (snap.mode !== 'cpu' || !snap.p1Id) {
    if (hooks.isCurrentMatch(snap.gen)) {
      hooks.onPvpUi(snap);
    }
    return;
  }

  const entryId = snap.serverMatchId ?? `local:${snap.p1Id}:${snap.gen}`;
  const schedule =
    hooks.scheduleRetry ??
    ((fn: () => void, delayMs: number) => {
      setTimeout(fn, delayMs);
    });

  let tooEarlyRetries = 0;

  const submit = async (): Promise<void> => {
    try {
      const res =
        snap.serverMatchId !== null
          ? await hooks.submitServer(snap.serverMatchId, snap.recordedInputs)
          : await hooks.submitLocal(snap.p1Id!, snap.outcome);

      hooks.pendingQueue?.remove(entryId);
      hooks.clearNetworkError();
      await hooks.refreshCollection();
      if (hooks.isCurrentMatch(snap.gen)) {
        hooks.onSuccessUi(res, snap);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 425 && tooEarlyRetries < 2) {
        tooEarlyRetries += 1;
        if (hooks.isCurrentMatch(snap.gen)) {
          hooks.onRetryingUi(snap);
        }
        schedule(() => {
          void submit();
        }, 1500);
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (hooks.isCurrentMatch(snap.gen)) {
        hooks.onErrorUi(msg, snap);
      }
      if (isPermanentSettlementError(err)) {
        hooks.pendingQueue?.remove(entryId);
        hooks.showNetworkError?.(`結算失敗（無法重試）：${msg}`, undefined, err);
        return;
      }
      if (hooks.pendingQueue) {
        hooks.pendingQueue.upsert({
          id: entryId,
          snapshot: snap,
          lastError: msg,
          retry: submit,
        });
      } else {
        hooks.showNetworkError?.(`結算連線失敗：${msg}`, submit, err);
      }
    }
  };

  await submit();
}
