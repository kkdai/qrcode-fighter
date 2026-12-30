export { generateFighter, qrHash } from './generate.ts';
export { statsAtLevel, xpToNext } from './growth.ts';
export {
  CHARACTERS,
  CHARACTER_COUNT,
  GROWTH_COUNT,
  GROWTH_CURVES,
  GROWTHS,
  MAX_LEVEL,
  MIN_LEVEL,
  MOVE_COMBINATIONS,
  PALETTE_COUNT,
  RULE_VERSION,
} from './registry.ts';
export type {
  CharacterId,
  CharacterSpec,
  Fighter,
  GrowthCurve,
  GrowthId,
  GrowthSpec,
  MoveSlot,
  MoveTriple,
  OwnedFighter,
  PaletteId,
  RuleVersion,
  Stats,
} from './types.ts';
