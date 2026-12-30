import {
  CHARACTERS,
  GROWTHS,
  generateFighter,
  qrHash,
  statsAtLevel,
} from './index.ts';

const DEV_FALLBACK_SECRET = 'dev-only-secret';
const USAGE = 'Usage: npm run gen -- [--level N] [--] "<text>"';

type ParsedArgs =
  | { help: true }
  | { help: false; text: string; level: number };

function parseLevelValue(raw: string): number {
  const parsed = Number(raw);
  if (!/^-?\d+$/.test(raw) || !Number.isInteger(parsed)) {
    throw new Error(`Invalid --level value: ${raw}`);
  }
  return parsed;
}

function parseArgs(argv: string[]): ParsedArgs {
  let text: string | undefined;
  let level = 1;
  let hasLevel = false;
  let endOfOptions = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;

    if (!endOfOptions && arg === '--') {
      endOfOptions = true;
      continue;
    }

    if (!endOfOptions && (arg === '--help' || arg === '-h')) {
      return { help: true };
    }

    if (!endOfOptions && arg === '--level') {
      if (hasLevel) {
        throw new Error('Duplicate --level option');
      }
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error('Missing value for --level');
      }
      level = parseLevelValue(next);
      hasLevel = true;
      i += 1;
      continue;
    }

    if (!endOfOptions && arg.startsWith('--level=')) {
      if (hasLevel) {
        throw new Error('Duplicate --level option');
      }
      level = parseLevelValue(arg.slice('--level='.length));
      hasLevel = true;
      continue;
    }

    if (!endOfOptions && arg.startsWith('-') && arg !== '-') {
      throw new Error(`Unknown option: ${arg}`);
    }

    if (text === undefined) {
      text = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (text === undefined) {
    throw new Error(USAGE);
  }

  return { help: false, text, level };
}

function main(): void {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }

  const { text, level } = parsed;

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
