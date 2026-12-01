// Talks to the optional room server (server/signal.mjs), so two players can
// find each other with a short code. If no server address is set, the game
// falls back to swapping long codes by hand.
//
// The address comes from the build setting VITE_SIGNAL_URL, or from
// "?signal=http://..." in the page address while testing.

function findServer(): string | null {
  const fromPage =
    typeof location !== 'undefined' ? new URLSearchParams(location.search).get('signal') : null;
  const fromBuild = import.meta.env.VITE_SIGNAL_URL as string | undefined;
  const url = fromPage || fromBuild || '';
  return /^https?:\/\//.test(url) ? url.replace(/\/+$/, '') : null;
}

/** The room server's address, or null when there is none. */
export const roomServer: string | null = findServer();

async function call(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${roomServer}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json()) as Record<string, unknown>;
  if (!response.ok) throw new Error(String(data.error ?? 'the room server said no'));
  return data;
}

/** Open a room for an offer. Returns its short code. */
export async function openRoom(offer: string): Promise<string> {
  return String((await call('/rooms', { offer })).code);
}

/** Get the host's offer for a short code. */
export async function findRoom(code: string): Promise<string> {
  return String((await call(`/rooms/${encodeURIComponent(code.trim().toUpperCase())}`)).offer);
}

/** Leave the answer for the host to pick up. */
export async function answerRoom(code: string, answer: string): Promise<void> {
  await call(`/rooms/${encodeURIComponent(code.trim().toUpperCase())}/answer`, { answer });
}

/**
 * Wait for the friend's answer, asking once a second.
 * @param stillWaiting return false to give up (the player left the screen)
 */
export async function waitForAnswer(code: string, stillWaiting: () => boolean): Promise<string | null> {
  while (stillWaiting()) {
    try {
      const { answer } = await call(`/rooms/${code}/answer`);
      if (typeof answer === 'string') return answer;
    } catch {
      return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return null;
}

// Group rooms, for the arena: one host and up to three friends. The host
// gives one offer for each seat. Each friend takes the next free seat.

function groupPath(code: string): string {
  return `/groups/${encodeURIComponent(code.trim().toUpperCase())}`;
}

/** Open a group room with one offer for each seat. Returns its short code. */
export async function openGroup(offers: string[]): Promise<string> {
  return String((await call('/groups', { offers })).code);
}

/** Take the next free seat. Seats are numbered from 1 (the host is 0). Fails when the room is full. */
export async function joinGroup(code: string): Promise<{ seat: number; offer: string }> {
  const data = await call(`${groupPath(code)}/join`, {});
  if (!Number.isInteger(data.seat) || typeof data.offer !== 'string') throw new Error('the room server said no');
  return { seat: data.seat as number, offer: data.offer };
}

/** Leave the answer for a seat, for the host to pick up. */
export async function answerGroup(code: string, seat: number, answer: string): Promise<void> {
  await call(`${groupPath(code)}/answer`, { seat, answer });
}

/** The answers so far, one for each seat (null: no answer yet). */
export async function groupAnswers(code: string): Promise<(string | null)[]> {
  const { answers } = await call(groupPath(code));
  if (!Array.isArray(answers)) throw new Error('the room server said no');
  return answers.map((a) => (typeof a === 'string' ? a : null));
}

/**
 * Wait for the friends' answers, asking once a second. Calls onAnswer once
 * for each new answer. Stops when every seat has answered.
 * @param stillWaiting return false to give up (the match started, or the host left)
 * @returns true if every seat answered, false if it stopped early or the server stopped answering
 */
export async function waitForGroupAnswers(
  code: string,
  stillWaiting: () => boolean,
  onAnswer: (seat: number, answer: string) => void,
): Promise<boolean> {
  const seen = new Set<number>();
  while (stillWaiting()) {
    let answers: (string | null)[];
    try {
      answers = await groupAnswers(code);
    } catch {
      return false;
    }
    if (!stillWaiting()) return false;
    answers.forEach((answer, i) => {
      if (answer !== null && !seen.has(i + 1)) {
        seen.add(i + 1);
        onAnswer(i + 1, answer);
      }
    });
    if (answers.length > 0 && seen.size >= answers.length) return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}
