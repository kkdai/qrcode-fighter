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

export type SettlementHooks = {
  isCurrentMatch: (gen: number) => boolean;
  submitServer: (matchId: string, inputs: Input[]) => Promise<BattleXpResult>;
  submitLocal: (p1Id: string, outcome: BattleOutcome) => Promise<BattleXpResult>;
  refreshCollection: () => Promise<void>;
  clearNetworkError: () => void;
  showNetworkError: (msg: string, retry: () => Promise<void>, err: unknown) => void;
  onSuccessUi: (res: BattleXpResult, snap: SettlementSnapshot) => void;
  onRetryingUi: (snap: SettlementSnapshot) => void;
  onErrorUi: (msg: string, snap: SettlementSnapshot) => void;
  onPvpUi: (snap: SettlementSnapshot) => void;
  scheduleRetry?: (fn: () => void, delayMs: number) => void;
};

/**
 * Executes match settlement using an immutable snapshot of the finished match.
 * Leaving the battle or starting a new match NEVER cancels submission, 425 retry,
 * manual retry, error banner, or collection refresh — `isCurrentMatch(gen)` only
 * gates whether the settlement panel DOM of the current view is updated.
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
      hooks.showNetworkError(`結算連線失敗：${msg}`, submit, err);
    }
  };

  await submit();
}
