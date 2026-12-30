import type { StorageLike } from './fighterSource.ts';
import type { FeedbackSettings } from './render.ts';

export const SETTINGS_STORAGE_KEY = 'qrf:settings';

export const DEFAULT_FEEDBACK_SETTINGS: FeedbackSettings = {
  screenShake: true,
  haptics: true,
  sfx: true,
  bloodFx: true,
};

function resolveStorage(explicit?: StorageLike | null): StorageLike | null {
  if (explicit !== undefined) return explicit;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadFeedbackSettings(storage?: StorageLike | null): FeedbackSettings {
  const st = resolveStorage(storage);
  if (!st) return { ...DEFAULT_FEEDBACK_SETTINGS };
  try {
    const raw = st.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FEEDBACK_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Record<keyof FeedbackSettings, unknown>>;
    if (typeof parsed !== 'object' || parsed === null) {
      return { ...DEFAULT_FEEDBACK_SETTINGS };
    }
    return {
      screenShake:
        typeof parsed.screenShake === 'boolean'
          ? parsed.screenShake
          : DEFAULT_FEEDBACK_SETTINGS.screenShake,
      haptics:
        typeof parsed.haptics === 'boolean'
          ? parsed.haptics
          : DEFAULT_FEEDBACK_SETTINGS.haptics,
      sfx: typeof parsed.sfx === 'boolean' ? parsed.sfx : DEFAULT_FEEDBACK_SETTINGS.sfx,
      bloodFx:
        typeof parsed.bloodFx === 'boolean'
          ? parsed.bloodFx
          : DEFAULT_FEEDBACK_SETTINGS.bloodFx,
    };
  } catch {
    // Corrupt JSON or blocked storage must never crash the page
    return { ...DEFAULT_FEEDBACK_SETTINGS };
  }
}

export function saveFeedbackSettings(
  settings: FeedbackSettings,
  storage?: StorageLike | null,
): void {
  const st = resolveStorage(storage);
  if (!st) return;
  try {
    st.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota/security errors gracefully
  }
}
