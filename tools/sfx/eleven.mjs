// Generates character voices and weapon sounds with ElevenLabs SFX v3.
// Usage: ELEVENLABS_KEY_FILE=<file> node tools/sfx/eleven.mjs <output folder> [--run] [name filter]
// Without --run it only prints the plan and its cost. Finished files are kept, so a rerun only makes what is missing.
// The terms forbid sharing the results as separate audio files: keep them out of this public repository.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = process.env.ELEVENLABS_API ?? 'https://api.elevenlabs.io';
const CREDITS_PER_SEC = 40;
const DRY = ' Dry close-up studio recording, no music, no reverb, no background noise, no words.';
const gap = 'each separated by one second of complete silence';

const CAST = {
  forge: { voice: 'a huge armoured knight, deep gravelly chest voice, man in his forties', swing: 'a heavy steel greatsword swung hard through the air, deep powerful whoosh with a faint metallic ring', hit: 'a greatsword striking plate armour and body, crunching metal and a heavy thud' },
  chime: { voice: 'an agile elven ranger, light quick breathy voice, young man', swing: 'twin daggers slashing very fast through the air, thin sharp swishes', hit: 'a dagger cutting leather, short crisp slice' },
  ember: { voice: 'a focused archer, clear strong voice, woman in her twenties', swing: 'a longbow string released and the arrow whistling away', hit: 'an arrow thudding into leather armour' },
  volt: { voice: 'a lion-headed beast priest, low rumbling half-human half-lion growling voice', swing: 'a long wooden battle staff swung through the air with a soft warm shimmer', hit: 'a wooden staff cracking against a body with a short spark of energy' },
  moss: { voice: 'an old forest druid, hoarse earthy voice, elderly man', swing: 'a gnarled oak staff swung through the air, creaking wood and rustling leaves', hit: 'a gnarled oak staff thumping a body, hollow wooden knock' },
  tide: { voice: 'a burly sea raider, rough loud salty voice, big man in his thirties', swing: 'an iron anchor on a chain swung around, heavy whoosh and rattling chain links', hit: 'an iron anchor slamming into a body, dull iron clank and heavy thud' },
};

export const jobs = Object.entries(CAST).flatMap(([id, c]) => [
  { name: `${id}_attack`, sec: 8, text: `Fighting game voice of ${c.voice}: three very short effort grunts while striking, then one longer fierce battle shout, ${gap}.${DRY}` },
  { name: `${id}_pain`, sec: 8, text: `Fighting game voice of ${c.voice}: three very short pained grunts when punched, then one long defeated groan while collapsing, ${gap}.${DRY}` },
  { name: `${id}_swing`, sec: 4, text: `${c.swing}. Three separate one-shot swings, ${gap}.${DRY}` },
  { name: `${id}_hit`, sec: 4, text: `${c.hit}. Three separate one-shot impacts, ${gap}.${DRY}` },
]);

async function main() {
  const args = process.argv.slice(2);
  const [out, filter] = args.filter((a) => a !== '--run');
  if (!out) throw new Error('usage: node tools/sfx/eleven.mjs <output folder> [--run] [name filter]');
  const todo = jobs.filter((j) => (!filter || j.name.includes(filter)) && !existsSync(join(out, `${j.name}.mp3`)));
  const credits = todo.reduce((s, j) => s + j.sec, 0) * CREDITS_PER_SEC;
  console.log(`${todo.length} files to make, about ${credits} credits`);
  if (!args.includes('--run')) return todo.forEach((j) => console.log(`- ${j.name} (${j.sec}s) ${j.text}`));

  const key = readFileSync(process.env.ELEVENLABS_KEY_FILE ?? '', 'utf8').trim();
  mkdirSync(out, { recursive: true });
  for (const j of todo) {
    const res = await fetch(`${API}/v1/sound-generation?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: j.text, duration_seconds: j.sec, prompt_influence: 0.6, model_id: 'eleven_text_to_sound_v3' }),
    });
    if (!res.ok) throw new Error(`${j.name}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`); // stop: do not burn credits on a repeated error
    const file = join(out, `${j.name}.mp3`);
    writeFileSync(`${file}.part`, Buffer.from(await res.arrayBuffer()));
    renameSync(`${file}.part`, file);
    console.log(`ok ${j.name}`);
  }
}
if (import.meta.url === `file://${process.argv[1]}`) await main();
