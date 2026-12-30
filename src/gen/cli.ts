import {
  CHARACTERS,
  GROWTHS,
  generateFighter,
  qrHash,
  statsAtLevel,
} from './index.ts';

const DEV_FALLBACK_SECRET = 'dev-only-secret';

function parseArgs(argv: string[]): { text: string; level: number } {
  let text: string | undefined;
  let level = 1;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--level') {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error('Missing value for --level');
      }
      const parsed = Number(next);
      if (!/^-?\d+$/.test(next) || !Number.isInteger(parsed)) {
        throw new Error(`Invalid --level value: ${next}`);
      }
      level = parsed;
      i += 1;
    } else if (arg.startsWith('--level=')) {
      const raw = arg.slice('--level='.length);
      const parsed = Number(raw);
      if (!/^-?\d+$/.test(raw) || !Number.isInteger(parsed)) {
        throw new Error(`Invalid --level value: ${raw}`);
      }
      level = parsed;
    } else if (text === undefined) {
      text = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (text === undefined) {
    throw new Error('Usage: npm run gen -- "<text>" [--level N]');
  }

  return { text, level };
}

function main(): void {
  const { text, level } = parseArgs(process.argv.slice(2));

  let secret = process.env.GEN_SECRET;
  if (!secret) {
    secret = DEV_FALLBACK_SECRET;
    process.stderr.write(
      `Warning: GEN_SECRET is not set; using "${DEV_FALLBACK_SECRET}" (dev only).\n`,
    );
  }

  const hash = qrHash(text);
  const fighter = generateFighter(hash, secret);
  const stats = statsAtLevel(fighter, level);
  const character = CHARACTERS[fighter.characterId];
  const growth = GROWTHS[fighter.growthId];
  const moveNames = fighter.moves.map((slot) => character.moves[slot]);

  const lines = [
    `角色: ${character.name} [${character.code}] (${character.role})`,
    `配色: #${fighter.paletteId}`,
    `招式: ${moveNames.join('、')}`,
    `素質 (Lv.${level}): HP ${stats.hp} / ATK ${stats.atk} / DEF ${stats.def}`,
    `成長: ${growth.name} (${growth.curve}, +${growth.bonus.hp}%/+${growth.bonus.atk}%/+${growth.bonus.def}%)`,
  ];

  process.stdout.write(`${lines.join('\n')}\n`);
}

try {
  main();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
}
