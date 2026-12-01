// Arena buttons from the keyboard and gamepads. Two people can share one
// keyboard, and up to four gamepads can join. A "device" is one of these:
// "kb1", "kb2", "pad1" to "pad4".

import { ABtn } from '../../arena/types';
import { isTyping } from '../controls';

const KEYS: Record<string, Record<string, number>> = {
  kb1: {
    KeyA: ABtn.Left,
    KeyD: ABtn.Right,
    KeyW: ABtn.Up,
    KeyS: ABtn.Down,
    KeyF: ABtn.Use,
    KeyG: ABtn.Grab,
    KeyH: ABtn.Rag,
    KeyE: ABtn.Shout,
  },
  kb2: {
    ArrowLeft: ABtn.Left,
    ArrowRight: ABtn.Right,
    ArrowUp: ABtn.Up,
    ArrowDown: ABtn.Down,
    KeyK: ABtn.Use,
    KeyL: ABtn.Grab,
    Semicolon: ABtn.Rag,
    Quote: ABtn.Shout,
  },
};

export const DEVICE_NAMES: Record<string, string> = {
  kb1: 'KEYS W A S D',
  kb2: 'KEYS ARROWS',
  pad1: 'GAMEPAD 1',
  pad2: 'GAMEPAD 2',
  pad3: 'GAMEPAD 3',
  pad4: 'GAMEPAD 4',
};

const held = new Set<string>();
/** Buttons pressed since the last tick, so a tap shorter than one tick still counts. */
const taps: Record<string, number> = {};
let listening = false;
let blocked: () => boolean = () => false;

/** Start listening to keys. `isBlocked` says when a screen on top takes the keys. */
export function initArenaInput(isBlocked: () => boolean): void {
  blocked = isBlocked;
  if (listening) return;
  listening = true;
  window.addEventListener('keydown', (e) => {
    if (isTyping(e) || blocked()) return;
    held.add(e.code);
    for (const device of Object.keys(KEYS)) {
      const bit = KEYS[device][e.code];
      if (bit) {
        taps[device] = (taps[device] ?? 0) | bit;
        e.preventDefault();
      }
    }
  });
  window.addEventListener('keyup', (e) => held.delete(e.code));
  window.addEventListener('blur', () => held.clear());
}

function padButtons(index: number): number {
  const pad = navigator.getGamepads?.()[index];
  if (!pad) return 0;
  const pressed = (i: number) => pad.buttons[i]?.pressed === true;
  const x = pad.axes[0] ?? 0;
  const y = pad.axes[1] ?? 0;
  let mask = 0;
  if (x < -0.5 || pressed(14)) mask |= ABtn.Left;
  if (x > 0.5 || pressed(15)) mask |= ABtn.Right;
  if (y > 0.5 || pressed(13)) mask |= ABtn.Down;
  // A on the pad jumps; up on the stick or the cross jumps too.
  if (pressed(0) || y < -0.6 || pressed(12)) mask |= ABtn.Up;
  if (pressed(2) || pressed(7)) mask |= ABtn.Use;
  if (pressed(1) || pressed(6)) mask |= ABtn.Grab;
  if (pressed(4) || pressed(5)) mask |= ABtn.Rag;
  if (pressed(3)) mask |= ABtn.Shout;
  return mask;
}

/** The start button of a gamepad. */
export function padStart(device: string): boolean {
  if (!device.startsWith('pad')) return false;
  const pad = navigator.getGamepads?.()[Number(device.slice(3)) - 1];
  return pad?.buttons[9]?.pressed === true;
}

/** The buttons a device holds now, plus the taps since the last call. */
export function readDevice(device: string): number {
  let mask = 0;
  if (device.startsWith('pad')) mask = padButtons(Number(device.slice(3)) - 1);
  else {
    const map = KEYS[device];
    if (map) for (const code in map) if (held.has(code)) mask |= map[code];
    mask |= taps[device] ?? 0;
    taps[device] = 0;
  }
  return mask;
}

/** Forget the taps, for example when a screen opens. */
export function clearTaps(): void {
  for (const k of Object.keys(taps)) taps[k] = 0;
}

/** The devices that exist now: both keyboard halves and every connected gamepad. */
export function devicesNow(): string[] {
  const list = ['kb1', 'kb2'];
  const pads = navigator.getGamepads?.() ?? [];
  for (let i = 0; i < 4; i++) if (pads[i]) list.push(`pad${i + 1}`);
  return list;
}
