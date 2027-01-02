export type RuleVersion = 'v1';

export type CharacterId = 0 | 1 | 2 | 3 | 4 | 5;
export type PaletteId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;
export type MoveSlot = 0 | 1 | 2 | 3 | 4 | 5;
export type MoveTriple = [MoveSlot, MoveSlot, MoveSlot];
export type MoveTier = 'elite' | 'rare' | 'common';
export type SignatureRule = 1 | 2 | 3;
export type GrowthId = 0 | 1 | 2 | 3 | 4 | 5;
export type GrowthCurve = 'linear' | 'early' | 'late';

export type Stats = {
  hp: number;
  atk: number;
  def: number;
};

export type Fighter = {
  ruleVersion: RuleVersion;
  characterId: CharacterId;
  paletteId: PaletteId;
  moves: MoveTriple;
  base: Stats;
  growthId: GrowthId;
};

export type OwnedFighter = Fighter & {
  id: string;
  playerId: string;
  qrHash: string;
  level: number;
  xp: number;
};

export type CharacterSpec = {
  readonly id: CharacterId;
  readonly code: string;
  readonly name: string;
  readonly role: string;
  readonly moves: readonly [string, string, string, string, string, string];
};

export type GrowthSpec = {
  readonly id: GrowthId;
  readonly name: string;
  readonly bonus: Readonly<Stats>;
  readonly curve: GrowthCurve;
};
