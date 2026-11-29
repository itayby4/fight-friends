// On-screen buttons for phones and tablets. Each button simply "presses" one
// of player 1's keyboard keys, so everything else in the game works the same
// as with a real keyboard.

/** True on devices whose main way of pointing is a finger. */
export const isTouch =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(pointer: coarse)').matches || location.search.includes('touch=1'));

const CSS = `
#touch { position: fixed; inset: 0; z-index: 10; pointer-events: none; user-select: none;
  -webkit-user-select: none; font: bold 15px "Courier New", monospace; }
#touch button { position: absolute; pointer-events: auto; touch-action: none; border-radius: 50%;
  width: 62px; height: 62px; border: 3px solid rgba(255,255,255,0.55); color: #fff;
  background: rgba(74,49,99,0.5); font: inherit; padding: 0; }
#touch button.held { background: rgba(255,212,59,0.75); color: #1a1423; }
#touch .bar { position: absolute; left: 6px; right: 6px; top: 6px; display: flex; flex-wrap: wrap;
  gap: 6px; pointer-events: none; }
#touch button.small { position: static; width: auto; height: 34px; border-radius: 8px;
  padding: 0 10px; font-size: 12px; }
`;

/** [label, key codes (several are pressed together), css position, small?] */
const BUTTONS: [string, string, string, boolean?][] = [
  // The arrows are written as codes so no editor can garble them.
  [String.fromCharCode(0x25c0), 'KeyA', 'left: 12px; bottom: 70px;'],
  [String.fromCharCode(0x25b6), 'KeyD', 'left: 144px; bottom: 70px;'],
  [String.fromCharCode(0x25b2), 'KeyW', 'left: 78px; bottom: 132px;'],
  [String.fromCharCode(0x25bc), 'KeyS', 'left: 78px; bottom: 8px;'],
  ['HIT', 'KeyF', 'right: 84px; bottom: 40px;'],
  ['SPC', 'KeyG', 'right: 14px; bottom: 96px;'],
  ['SHD', 'KeyH', 'right: 14px; bottom: 16px;'],
  ['JUMP', 'KeyW', 'right: 92px; bottom: 114px;'],
  // Attack and special together: the super, when the meter is full.
  ['SUPER', 'KeyF KeyG', 'right: 150px; bottom: 76px;'],
  // The small menu buttons sit in a row along the top and wrap if needed.
  ['FIGHT', 'Enter', '', true],
  ['MENU', 'Escape', '', true],
  ['RIVAL', 'KeyP', '', true],
  ['FOE', 'ArrowRight', '', true],
  ['HELP', 'KeyI', '', true],
  ['MAKE', 'KeyC', '', true],
  ['ONLINE', 'KeyO', '', true],
  ['REPLAY', 'KeyR', '', true],
  ['ITEMS', 'KeyT', '', true],
  ['LOOK', 'KeyV', '', true],
  ['P3', 'Digit3', '', true],
  ['P4', 'Digit4', '', true],
];

function press(type: 'keydown' | 'keyup', code: string): void {
  window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
}

/** Add the on-screen buttons. Does nothing on a computer with a keyboard. */
export function initTouch(): void {
  if (!isTouch) return;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.id = 'touch';
  document.body.appendChild(root);
  const bar = document.createElement('div');
  bar.className = 'bar';
  root.appendChild(bar);

  for (const [text, code, position, small] of BUTTONS) {
    const button = document.createElement('button');
    button.textContent = text;
    button.style.cssText = position;
    if (small) button.className = 'small';
    const down = (e: Event) => {
      e.preventDefault();
      if (button.classList.contains('held')) return;
      button.classList.add('held');
      for (const c of code.split(' ')) press('keydown', c);
    };
    const up = (e: Event) => {
      e.preventDefault();
      if (!button.classList.contains('held')) return;
      button.classList.remove('held');
      for (const c of code.split(' ')) press('keyup', c);
    };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('pointerleave', up);
    button.addEventListener('contextmenu', (e) => e.preventDefault());
    (small ? bar : root).appendChild(button);
  }
}
