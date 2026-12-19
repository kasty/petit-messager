import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const sampleRate = 44100;
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const output = join(root, "public", "sounds");
mkdirSync(output, { recursive: true });

function tone(time, start, duration, frequency, decay = 5, harmonic = 0) {
  const local = time - start;
  if (local < 0 || local > duration) return 0;
  const attack = Math.min(1, local / 0.012);
  const envelope = attack * Math.exp(-decay * local);
  return (Math.sin(2 * Math.PI * frequency * local) + harmonic * Math.sin(4 * Math.PI * frequency * local)) * envelope;
}

const sounds = {
  doux: {
    duration: 1.25,
    sample: (t) => 0.34 * tone(t, 0, 0.75, 523.25, 3.7, 0.08) + 0.3 * tone(t, 0.32, 0.8, 659.25, 3.8, 0.06),
  },
  carillon: {
    duration: 1.15,
    sample: (t) => 0.34 * tone(t, 0, 0.55, 659.25, 5, 0.18) + 0.32 * tone(t, 0.2, 0.6, 783.99, 5, 0.18) + 0.3 * tone(t, 0.4, 0.7, 1046.5, 4.5, 0.14),
  },
  pop: {
    duration: 0.42,
    sample: (t) => {
      if (t > 0.38) return 0;
      const frequency = 440 + 900 * t;
      return 0.5 * Math.sin(2 * Math.PI * frequency * t) * Math.exp(-10 * t) * Math.min(1, t / 0.006);
    },
  },
  urgent: {
    duration: 0.95,
    sample: (t) => 0.42 * tone(t, 0, 0.3, 880, 6, 0.08) + 0.42 * tone(t, 0.36, 0.3, 880, 6, 0.08) + 0.18 * tone(t, 0, 0.3, 660, 6) + 0.18 * tone(t, 0.36, 0.3, 660, 6),
  },
};

function makeWav(duration, sample) {
  const sampleCount = Math.floor(sampleRate * duration);
  const data = Buffer.alloc(sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    const value = Math.max(-1, Math.min(1, sample(i / sampleRate)));
    data.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

for (const [name, definition] of Object.entries(sounds)) {
  writeFileSync(join(output, `${name}.wav`), makeWav(definition.duration, definition.sample));
}

writeFileSync(join(root, "public", "notification.wav"), makeWav(sounds.carillon.duration, sounds.carillon.sample));
