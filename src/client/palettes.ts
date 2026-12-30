import type { PaletteId } from '../gen/types.ts';

export type PaletteColors = {
  readonly hair: string;
  readonly primary: string;
  readonly secondary: string;
  readonly accent: string;
};

export const PALETTES: Readonly<Record<PaletteId, PaletteColors>> = {
  0: { hair: '#2b2d42', primary: '#e63946', secondary: '#457b9d', accent: '#f4a261' },
  1: { hair: '#f1faee', primary: '#1d3557', secondary: '#a8dadc', accent: '#e76f51' },
  2: { hair: '#ffd166', primary: '#06d6a0', secondary: '#118ab2', accent: '#ef476f' },
  3: { hair: '#ff9f1c', primary: '#7209b7', secondary: '#3a0ca3', accent: '#4cc9f0' },
  4: { hair: '#e5e5e5', primary: '#2a9d8f', secondary: '#264653', accent: '#e9c46a' },
  5: { hair: '#3d2c2e', primary: '#d62828', secondary: '#003049', accent: '#fcbf49' },
  6: { hair: '#caf0f8', primary: '#0077b6', secondary: '#03045e', accent: '#90e0ef' },
  7: { hair: '#ffe5d9', primary: '#9d4edd', secondary: '#5a189a', accent: '#ff9e00' },
  8: { hair: '#1b4332', primary: '#52b788', secondary: '#2d6a4f', accent: '#d8f3dc' },
  9: { hair: '#ffb703', primary: '#fb8500', secondary: '#023047', accent: '#8ecae6' },
  10: { hair: '#f72585', primary: '#4361ee', secondary: '#3f37c9', accent: '#4cc9f0' },
  11: { hair: '#eae2b7', primary: '#6c757d', secondary: '#343a40', accent: '#ff595e' },
};
