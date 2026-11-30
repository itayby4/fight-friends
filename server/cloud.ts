// A small client for PipeFX Cloud, the paid model service that the forge
// server uses: a model that can see, an image model and a video model. Each
// call costs credits of the PipeFX account that is signed in.
//
// The sign-in is a device token. It comes from FORGE_PIPEFX_TOKEN, or from
// the settings file of the PipeFX desktop app on this computer
// (~/.pipefx/settings.json). The token never goes into a log or an answer.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ForgeError } from './job';

const DEFAULT_URL = 'https://pipefx-cloud-api-production.up.railway.app';
/** A video model can work for ten minutes before it answers. */
const LONG_MS = 14 * 60 * 1000;
const SHORT_MS = 3 * 60 * 1000;

export interface SignIn {
  url: string;
  token: string;
}

/** The PipeFX sign-in of this computer, or null when there is none. */
export function readSignIn(env: NodeJS.ProcessEnv = process.env): SignIn | null {
  const clean = (url: string | undefined): string => (url && /^https?:\/\//.test(url) ? url.replace(/\/+$/, '') : DEFAULT_URL);
  if (env.FORGE_PIPEFX_TOKEN) return { url: clean(env.FORGE_PIPEFX_URL), token: env.FORGE_PIPEFX_TOKEN };
  try {
    const dir = env.PIPEFX_CONFIG_DIR?.trim() || join(homedir(), '.pipefx');
    const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
    const token = typeof settings.deviceToken === 'string' ? settings.deviceToken : '';
    if (!token) return null;
    return { url: clean(env.FORGE_PIPEFX_URL ?? (settings.cloudApiUrl as string | undefined)), token };
  } catch {
    return null;
  }
}

/** A "no" from PipeFX Cloud. `message` is for the log, never for the player. */
export class CloudError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** What the forge server needs from the paid models. Tests give a fake one. */
export interface Cloud {
  /** The credits that the account can spend, or null when PipeFX Cloud does not say. */
  balance(): Promise<number | null>;
  /** Ask a model that can see about one picture. Returns its answer as text. */
  look(model: string, instructions: string, picture: string): Promise<Paid<string>>;
  /** Make a picture or a video. `request` is the media request of PipeFX Cloud. */
  media(request: Record<string, unknown>): Promise<Paid<Buffer>>;
}

/** A result, and the credits it cost. */
export interface Paid<T> {
  value: T;
  credits: number;
}

interface Answer {
  status: number;
  body: Buffer;
}

function post(url: string, headers: Record<string, string>, body: string | null, timeoutMs: number): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = (target.protocol === 'http:' ? httpRequest : httpsRequest)(
      target,
      { method: body === null ? 'GET' : 'POST', headers: body === null ? headers : { ...headers, 'Content-Length': Buffer.byteLength(body) } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function json(body: Buffer): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(body.toString('utf8'));
    return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The message of a model picture in the shape that each model family reads. */
function pictureMessage(model: string, text: string, picture: string): unknown {
  const [head, data] = picture.split(',', 2);
  const type = /^data:([^;]+);/.exec(head ?? '')?.[1] ?? 'image/jpeg';
  if (model.startsWith('claude')) {
    return [{ type: 'text', text }, { type: 'image', source: { type: 'base64', media_type: type, data } }];
  }
  if (/^(gpt|o\d)/.test(model)) {
    return [{ type: 'text', text }, { type: 'image_url', image_url: { url: picture, detail: 'high' } }];
  }
  return [{ text }, { inlineData: { mimeType: type, data } }];
}

/** Turn a "no" of PipeFX Cloud into words for the player. */
export function explain(e: unknown): ForgeError {
  if (e instanceof ForgeError) return e;
  if (e instanceof CloudError) {
    if (e.status === 401) return new ForgeError('The PipeFX sign-in of the forge is not valid. Sign in to PipeFX again.');
    if (e.status === 402) return new ForgeError('The PipeFX account does not have enough credits for this fighter.');
    if (e.status === 403) return new ForgeError('The PipeFX account cannot use a model that the forge needs.');
    if (e.status === 429) return new ForgeError('The forge is busy. Try again in a few minutes.');
    if (/safety|moderation|policy|sensitive|blocked|refus/i.test(`${e.code} ${e.message}`)) {
      return new ForgeError('The picture model refused this photo. Try another photo.');
    }
  }
  return new ForgeError('The fighter could not be made. Try again.');
}

export function createCloud(signIn: SignIn): Cloud {
  const auth = { Authorization: `Bearer ${signIn.token}` };

  /**
   * One paid call. A broken connection or a busy server is tried again with
   * the same key, so PipeFX Cloud never charges the same call two times.
   */
  async function paid(path: string, body: unknown, timeoutMs: number): Promise<Answer> {
    const text = JSON.stringify(body);
    const headers = { ...auth, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() };
    let last: unknown = null;
    let tries = 0;
    // "In progress" means that an earlier try still works on it: wait for that one.
    for (let asks = 0; tries < 4 && asks < 60; asks++) {
      try {
        const answer = await post(`${signIn.url}${path}`, headers, text, timeoutMs);
        if (answer.status >= 200 && answer.status < 300) return answer;
        const data = json(answer.body);
        const code = String(data.code ?? '');
        last = new CloudError(answer.status, code, String(data.error ?? `HTTP ${answer.status}`).slice(0, 300));
        if (code === 'operation_in_progress') {
          await wait(15_000);
          continue;
        }
        if (![502, 503, 504].includes(answer.status) && code !== 'CONCURRENCY_LIMITED') throw last;
      } catch (e) {
        if (e instanceof CloudError) throw e;
        last = e;
      }
      tries++;
      await wait(5000 * tries);
    }
    throw last instanceof CloudError ? last : new CloudError(0, 'network', last instanceof Error ? last.message : 'no answer');
  }

  async function download(url: string): Promise<Buffer> {
    if (url.startsWith('data:')) return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    if (!/^https:\/\//.test(url)) throw new CloudError(0, 'bad_result', 'the result has no address');
    const answer = await post(url, {}, null, SHORT_MS);
    if (answer.status !== 200 || answer.body.length === 0) throw new CloudError(answer.status, 'bad_result', 'the result cannot be read');
    return answer.body;
  }

  const credits = (data: Record<string, unknown>): number => {
    const billing = data.billing as { creditsDebited?: unknown } | undefined;
    return Number(billing?.creditsDebited ?? 0) || 0;
  };

  return {
    async balance() {
      try {
        const answer = await post(`${signIn.url}/balance`, auth, null, 15_000);
        if (answer.status !== 200) return null;
        const data = json(answer.body);
        if (typeof data.available === 'number') return data.available;
        return typeof data.balance === 'number' ? data.balance - (typeof data.held === 'number' ? data.held : 0) : null;
      } catch {
        return null;
      }
    },

    async look(model, instructions, picture) {
      const body = {
        model,
        systemPrompt: instructions,
        messages: [{ role: 'user', content: pictureMessage(model, 'This is the photo.', picture) }],
        ...(model.startsWith('gemini') ? { generationConfig: { responseMimeType: 'application/json' } } : {}),
      };
      const answer = await paid('/ai/chat', body, SHORT_MS);
      // The answer is a stream of events, one per line: { type: "text", text } and others.
      let text = '';
      let cost = 0;
      for (const line of answer.body.toString('utf8').split('\n')) {
        if (!line.startsWith('data: ')) continue;
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(line.slice(6)) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (event.type === 'text' && typeof event.text === 'string') text += event.text;
        else if (event.type === 'billing') cost = Number(event.creditsDebited ?? 0) || 0;
        else if (event.type === 'error') throw new CloudError(502, 'model_error', String(event.error).slice(0, 300));
      }
      return { value: text, credits: cost };
    },

    async media(request) {
      const answer = await paid('/ai/media', request, LONG_MS);
      const data = json(answer.body);
      if (typeof data.url !== 'string') throw new CloudError(502, 'bad_result', 'the answer has no result');
      return { value: await download(data.url), credits: credits(data) };
    },
  };
}
