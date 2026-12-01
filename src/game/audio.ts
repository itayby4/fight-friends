// Sound effects made in the browser, with no sound files. Every sound is a
// short beep, buzz or burst of noise, which suits the junky look.

import type { ArenaEvent } from '../arena/types';
import type { SimEvent } from '../sim/types';

let audio: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let muted = false;

/** Browsers only allow sound after a key press or click, so call this then. */
export function unlockAudio(): void {
  if (audio) {
    if (audio.state === 'suspended') void audio.resume();
    return;
  }
  const Ctor = window.AudioContext;
  if (!Ctor) return;
  audio = new Ctor();
  master = audio.createGain();
  master.gain.value = 0.25;
  master.connect(audio.destination);
  // One second of static, reused for every crunchy sound.
  noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
}

export function toggleMute(): boolean {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.25;
  return muted;
}

/** A tone that slides from one pitch to another. */
function tone(
  type: OscillatorType,
  from: number,
  to: number,
  seconds: number,
  volume: number,
  delay = 0,
): void {
  if (!audio || !master) return;
  const start = audio.currentTime + delay;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + seconds);
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + seconds);
  osc.connect(gain).connect(master);
  osc.start(start);
  osc.stop(start + seconds + 0.02);
}

/** A burst of static, filtered so it sounds like a thud or a hiss. */
function crunch(seconds: number, volume: number, filter: BiquadFilterType, freq: number): void {
  if (!audio || !master || !noise) return;
  const start = audio.currentTime;
  const src = audio.createBufferSource();
  const band = audio.createBiquadFilter();
  const gain = audio.createGain();
  src.buffer = noise;
  band.type = filter;
  band.frequency.value = freq;
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + seconds);
  src.connect(band).connect(gain).connect(master);
  src.start(start, Math.random() * 0.5, seconds + 0.02);
}

export function playMenuMove(): void {
  tone('square', 520, 620, 0.05, 0.3);
}

export function playMenuStart(): void {
  tone('square', 440, 440, 0.07, 0.35);
  tone('square', 660, 660, 0.07, 0.35, 0.08);
  tone('square', 880, 880, 0.14, 0.35, 0.16);
}

/**
 * Play the sounds for this tick's events.
 * @param comboOf how many hits a fighter has taken in the current combo, so
 *   each hit of a combo rings a little higher
 */
export function playEvents(events: readonly SimEvent[], comboOf: (player: number) => number = () => 1): void {
  if (!audio) return;
  for (const e of events) {
    switch (e.type) {
      case 'hit': {
        const big = Math.min(1, e.power / 150);
        const rise = 1 + Math.min(8, Math.max(0, comboOf(e.player) - 1)) * 0.12;
        crunch(0.08 + big * 0.12, 0.6 + big * 0.4, 'lowpass', (1800 - big * 900) * rise);
        tone('square', (220 - big * 100) * rise, 60 * rise, 0.1 + big * 0.1, 0.5);
        break;
      }
      case 'block':
        tone('square', 900, 620, 0.07, 0.3);
        crunch(0.04, 0.25, 'highpass', 3000);
        break;
      case 'shieldbreak':
        crunch(0.5, 0.9, 'highpass', 1500);
        tone('sawtooth', 1200, 100, 0.45, 0.4);
        break;
      case 'ko':
        crunch(0.6, 1, 'lowpass', 900);
        tone('sawtooth', 500, 40, 0.6, 0.6);
        break;
      case 'jump':
        tone('square', 300, 620, 0.09, 0.2);
        break;
      case 'land':
        crunch(0.06, 0.3, 'lowpass', 500);
        break;
      case 'swing':
        crunch(0.07, 0.12, 'bandpass', 2200);
        break;
      case 'shoot':
        tone('square', 900, 300, 0.12, 0.25);
        break;
      case 'super':
        tone('sawtooth', 200, 1200, 0.35, 0.45);
        tone('square', 600, 1800, 0.3, 0.3, 0.1);
        crunch(0.3, 0.5, 'highpass', 2500);
        break;
      case 'boom':
        crunch(0.7, 1, 'lowpass', 700);
        tone('sawtooth', 160, 30, 0.6, 0.6);
        break;
      case 'item':
        tone('square', 660, 990, 0.08, 0.3);
        tone('square', 990, 1320, 0.08, 0.3, 0.08);
        break;
      case 'ledge':
        tone('square', 500, 700, 0.05, 0.2);
        break;
      case 'dodge':
        crunch(0.12, 0.15, 'bandpass', 1200);
        break;
      case 'end':
        [523, 659, 784, 1047].forEach((f, i) => tone('square', f, f, 0.16, 0.35, 0.5 + i * 0.13));
        break;
    }
  }
}

/**
 * Play the sounds of one arena tick.
 * @param pitchOf the voice pitch of each fighter, for the shouts
 */
export function playArenaEvents(events: readonly ArenaEvent[], pitchOf: (player: number) => number = () => 300): void {
  if (!audio) return;
  let shots = 0;
  for (const e of events) {
    switch (e.type) {
      case 'shot':
        // Many nails in one tick would be one loud buzz: play at most two.
        if (shots++ < 2) {
          crunch(0.06, 0.35, 'highpass', 3500);
          tone('square', 900, 300, 0.05, 0.12);
        }
        break;
      case 'blast':
        crunch(0.22, 0.7, 'lowpass', 2500);
        tone('square', 300, 80, 0.15, 0.25);
        break;
      case 'rivet':
        crunch(0.12, 0.8, 'bandpass', 1800);
        tone('sawtooth', 1400, 200, 0.18, 0.3);
        break;
      case 'rocket':
        crunch(0.35, 0.3, 'bandpass', 900);
        tone('sawtooth', 300, 900, 0.3, 0.12);
        break;
      case 'boom':
        crunch(0.7, 1, 'lowpass', 700);
        tone('sawtooth', 160, 30, 0.6, 0.6);
        break;
      case 'click':
        tone('square', 1400, 1200, 0.02, 0.15);
        break;
      case 'glass':
        crunch(0.15, 0.4, 'highpass', 6000);
        tone('triangle', 2400, 1800, 0.1, 0.15);
        break;
      case 'crate':
      case 'target':
        crunch(0.08, 0.5, 'lowpass', 1200);
        tone('square', 500, 260, 0.06, 0.15);
        break;
      case 'down':
        crunch(0.3, 0.6, 'lowpass', 900);
        tone('square', 500, 120, 0.25, 0.3);
        break;
      case 'shout': {
        const p = pitchOf(e.p);
        tone('square', p * 2, p * 2.6, 0.08, 0.3);
        tone('square', p * 2.6, p * 1.7, 0.12, 0.3, 0.08);
        break;
      }
      case 'pick':
        tone('square', 600, 900, 0.05, 0.2);
        break;
      case 'throw':
        crunch(0.06, 0.25, 'bandpass', 3000);
        break;
      case 'bonk':
        tone('square', 260, 160, 0.08, 0.35);
        break;
      case 'ting':
        if (e.kind !== 'wall') tone('triangle', 1800, 2200, 0.12, 0.25);
        break;
      case 'helmet':
        tone('triangle', 1500, 900, 0.15, 0.3);
        break;
      case 'swing':
        crunch(0.1, 0.25, 'bandpass', 1800);
        break;
      case 'fuse':
        crunch(0.3, 0.15, 'highpass', 6000);
        break;
      case 'blow':
        crunch(0.14, 0.12, 'bandpass', 700);
        break;
      case 'jump':
        tone('square', 300, 620, 0.07, e.kind === 'j' ? 0.25 : 0.12);
        break;
      case 'land':
        crunch(0.05, 0.2, 'lowpass', 500);
        break;
      case 'flag':
      case 'win':
        tone('square', 523, 523, 0.12, 0.3);
        tone('square', 784, 784, 0.2, 0.3, 0.12);
        break;
      case 'fail':
        tone('square', 300, 150, 0.3, 0.3);
        break;
      case 'match':
        [523, 659, 784, 1047].forEach((f, i) => tone('square', f, f, 0.16, 0.35, 0.3 + i * 0.13));
        break;
      case 'round':
        tone('square', 660, 660, 0.06, 0.2);
        break;
      default:
        break;
    }
  }
}
