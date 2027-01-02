// Cuts the ElevenLabs takes made by eleven.mjs into public/sfx/voice.mp3 + voice.json.
// Usage: node tools/sfx/voices.mjs <folder with the mp3 takes>
// Both outputs are gitignored: the ElevenLabs terms do not allow sharing the sounds as separate files.
import { mix, pack } from './dsp.mjs';

// [start, end, speed?] in seconds, picked by hand from each take
const CUTS = {
  forge: {
    attack: [[0.23, 0.44], [1.01, 1.34], [1.01, 1.34, 0.92]], shout: [[1.98, 3.3]],
    hurt: [['p', 0.13, 0.44], ['p', 1.37, 1.6], ['p', 2.46, 2.73], ['p', 5.1, 5.46]], ko: [['p', 3.6, 4.1, 0.72]],
    swing: [[0.36], [0.36, 1.15], [0.36, 0.88]], hit: [[0.26], [2.04]],
  },
  chime: {
    attack: [[0.05, 0.33], [1.05, 1.32], [2.02, 2.29]], shout: [[3.05, 3.4, 0.9]],
    hurt: [['p', 0.19, 0.66], ['p', 2.58, 3.16], ['p', 0.19, 0.66, 1.1]], ko: [['p', 1.44, 2.05, 0.85]],
    swing: [[0.2], [1.7], [3.34]], hit: [[0.28], [1.36], [2.32]],
  },
  ember: {
    attack: [[0.02, 0.33], [2.01, 2.26], [4.0, 4.35]], shout: [[5.99, 6.45]],
    hurt: [['p', 0.26, 0.52], ['p', 1.68, 2.1], ['p', 3.34, 3.55]], ko: [['p', 6.39, 7.1]],
    swing: [[0.13], [1.53], [2.85]], hit: [[0.35], [1.21], [2.19], [3.13]],
  },
  volt: {
    attack: [[0.6, 1.0], [0.6, 1.0, 1.15], [2.2, 2.58]], shout: [[3.4, 4.1]],
    hurt: [['p', 0.62, 1.1], ['p', 0.62, 1.1, 1.18], [2.2, 2.58, 1.2]], ko: [['p', 3.36, 5.1]],
    swing: [[0.05], [1.14], [2.64]], hit: [[0.13], [2.05]],
  },
  moss: {
    attack: [[0.34, 0.72], [1.48, 1.95], [0.34, 0.72, 1.12]], shout: [[2.94, 4.3]],
    hurt: [['p', 0.5, 1.1], ['p', 2.4, 3.0], ['p', 0.5, 1.1, 1.12]], ko: [['p', 4.62, 6.3]],
    swing: [[0.63], [1.41], [2.32], [3.09]], hit: [[1.23], [2.37]],
  },
  tide: {
    attack: [[1.14, 1.38], [1.96, 2.16], [2.85, 3.1]], shout: [[5.86, 6.45]],
    hurt: [['p', 0.78, 0.91], ['p', 1.33, 1.48], [3.71, 4.16, 0.9]], ko: [['p', 1.87, 4.0]],
    swing: [[0.9], [0.9, 1.15]], hit: [[0.15], [2.24]],
  },
};
const LEVEL = { attack: -14, shout: -11, hurt: -12, ko: -10 };

const clips = {};
for (const [id, c] of Object.entries(CUTS)) {
  for (const [kind, level] of Object.entries(LEVEL)) {
    clips[`${kind}_${id}`] = c[kind].map((cut) => {
      const pain = cut[0] === 'p' || kind === 'ko' || (kind === 'hurt' && cut[0] === 'p');
      const [a, b, rate = 1] = cut[0] === 'p' ? cut.slice(1) : cut;
      return mix([{ src: `${id}_${pain ? 'pain' : 'attack'}.mp3`, at: Math.max(0, a - 0.01), len: (b - a + 0.05) / rate, rate, hp: 90, keepLead: true }], level);
    });
  }
  // swings peak 60 ms in, hits at once
  clips[`swing_${id}`] = c.swing.map(([t, rate = 1]) => mix([{ src: `${id}_swing.mp3`, at: Math.max(0, t - 0.06 * rate), len: 0.38, rate, hp: 250, keepLead: true }], id === 'ember' ? -11 : -10));
  clips[`hit_${id}`] = c.hit.map(([t, rate = 1]) => mix([{ src: `${id}_hit.mp3`, at: Math.max(0, t - 0.012), len: 0.32, rate, hp: 90, keepLead: true }], -9));
}
// wide gaps: some MP3 decoders shift the audio by up to 50 ms
pack(clips, 'voice.mp3', 0.1, ['-c:a', 'libmp3lame', '-b:a', '80k']);
