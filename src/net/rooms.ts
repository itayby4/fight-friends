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
