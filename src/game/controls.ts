// Turns keyboard keys and gamepads into button masks for the simulation.

import { Btn } from '../sim/input';

const KEY_MAPS: Record<string, number>[] = [
  {
    KeyA: Btn.Left,
    KeyD: Btn.Right,
    KeyW: Btn.Up | Btn.Jump,
    KeyS: Btn.Down,
    KeyF: Btn.Attack,
    KeyG: Btn.Special,
    KeyH: Btn.Shield,
  },
  {
    ArrowLeft: Btn.Left,
    ArrowRight: Btn.Right,
    ArrowUp: Btn.Up | Btn.Jump,
    ArrowDown: Btn.Down,
    KeyK: Btn.Attack,
    KeyL: Btn.Special,
    Semicolon: Btn.Shield,
  },
];

const held = new Set<string>();

/** True while the player is typing in a form, so game keys should be ignored. */
export function isTyping(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA');
}

let blocked: () => boolean = () => false;

/** Give a check that says when game keys should be ignored (a menu is open). */
export function setInputBlocker(check: () => boolean): void {
  blocked = check;
}

export function initControls(): void {
  window.addEventListener('keydown', (e) => {
    if (isTyping(e) || blocked()) return;
    // Stop the arrow keys from scrolling the page.
    if (KEY_MAPS.some((map) => e.code in map)) e.preventDefault();
    held.add(e.code);
  });
  window.addEventListener('keyup', (e) => held.delete(e.code));
  window.addEventListener('blur', () => held.clear());
}

function readGamepad(player: number): number {
  const pad = navigator.getGamepads?.()[player];
  if (!pad) return 0;
  const pressed = (i: number) => pad.buttons[i]?.pressed === true;
  const x = pad.axes[0] ?? 0;
  const y = pad.axes[1] ?? 0;
  let mask = 0;
  if (x < -0.5 || pressed(14)) mask |= Btn.Left;
  if (x > 0.5 || pressed(15)) mask |= Btn.Right;
  if (y < -0.5 || pressed(12)) mask |= Btn.Up;
  if (y > 0.5 || pressed(13)) mask |= Btn.Down;
  if (pressed(0) || pressed(3)) mask |= Btn.Jump;
  if (pressed(2)) mask |= Btn.Attack;
  if (pressed(1)) mask |= Btn.Special;
  if (pressed(4) || pressed(5) || pressed(6) || pressed(7)) mask |= Btn.Shield;
  return mask;
}

/** The buttons a player is holding right now. */
export function readInput(player: number): number {
  let mask = readGamepad(player);
  const map = KEY_MAPS[player];
  for (const code in map) {
    if (held.has(code)) mask |= map[code];
  }
  return mask;
}
