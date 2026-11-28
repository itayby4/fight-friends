// A direct connection between two browsers (WebRTC), set up with codes the
// players send each other by hand, in any chat app. No game server is
// needed: the host makes a room code, the friend answers with a reply code,
// and after that the two browsers talk to each other directly.
//
// To find a route between the two computers, the browser asks a public
// "STUN" server what its internet address is. That server never sees the
// game. On some networks a direct route cannot be found, and then the
// connection fails; fixing that needs a relay server, which this project
// does not have yet.

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};
/** Give up looking for more routes after this long, in milliseconds. */
const ICE_TIMEOUT = 4000;

export interface PeerLink {
  /** Send a message. Fast messages may be lost; sure ones always arrive in order. */
  send(data: string, sure?: boolean): void;
  onMessage: (data: string) => void;
  onOpen: () => void;
  onClose: () => void;
  close(): void;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.trim().replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function pipe(data: BlobPart, through: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(through);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Squeeze a connection description into a code that is easy to copy. */
async function encode(desc: RTCSessionDescriptionInit): Promise<string> {
  return toBase64Url(await pipe(JSON.stringify(desc), new CompressionStream('deflate-raw')));
}

async function decode(code: string): Promise<RTCSessionDescriptionInit> {
  const bytes = await pipe(fromBase64Url(code) as BlobPart, new DecompressionStream('deflate-raw'));
  const desc: unknown = JSON.parse(new TextDecoder().decode(bytes));
  const d = desc as RTCSessionDescriptionInit;
  if (!d || (d.type !== 'offer' && d.type !== 'answer') || typeof d.sdp !== 'string') {
    throw new Error('not a room code');
  }
  return { type: d.type, sdp: d.sdp };
}

/** Wait until the browser has listed the routes it found. */
function iceDone(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const timer = setTimeout(resolve, ICE_TIMEOUT);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

function makeLink(pc: RTCPeerConnection): { link: PeerLink; attach(ch: RTCDataChannel): void } {
  let fast: RTCDataChannel | null = null;
  let sure: RTCDataChannel | null = null;
  let opened = false;
  let closed = false;

  const link: PeerLink = {
    send(data, needSure = false) {
      const channel = needSure ? sure : fast;
      if (channel?.readyState === 'open') channel.send(data);
    },
    onMessage: () => {},
    onOpen: () => {},
    onClose: () => {},
    close() {
      if (closed) return;
      closed = true;
      pc.close();
      link.onClose();
    },
  };

  const attach = (ch: RTCDataChannel) => {
    if (ch.label === 'fast') fast = ch;
    else sure = ch;
    ch.onmessage = (e) => {
      if (typeof e.data === 'string') link.onMessage(e.data);
    };
    ch.onopen = () => {
      if (!opened && fast?.readyState === 'open' && sure?.readyState === 'open') {
        opened = true;
        link.onOpen();
      }
    };
    ch.onclose = () => link.close();
  };
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') link.close();
  });
  return { link, attach };
}

export interface HostedRoom {
  /** The code to send to the friend. */
  code: string;
  /** Finish connecting with the reply code the friend sends back. */
  accept(reply: string): Promise<void>;
  link: PeerLink;
}

export async function hostRoom(): Promise<HostedRoom> {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const { link, attach } = makeLink(pc);
  // Buttons go on a channel that never waits for lost messages.
  attach(pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 }));
  attach(pc.createDataChannel('sure'));
  await pc.setLocalDescription(await pc.createOffer());
  await iceDone(pc);
  return {
    code: await encode(pc.localDescription!),
    link,
    async accept(reply) {
      const answer = await decode(reply);
      if (answer.type !== 'answer') throw new Error('that is a room code, not a reply code');
      await pc.setRemoteDescription(answer);
    },
  };
}

export interface JoinedRoom {
  /** The code to send back to the host. */
  reply: string;
  link: PeerLink;
}

export async function joinRoom(code: string): Promise<JoinedRoom> {
  const offer = await decode(code);
  if (offer.type !== 'offer') throw new Error('that is a reply code, not a room code');
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const { link, attach } = makeLink(pc);
  pc.addEventListener('datachannel', (e) => attach(e.channel));
  await pc.setRemoteDescription(offer);
  await pc.setLocalDescription(await pc.createAnswer());
  await iceDone(pc);
  return { reply: await encode(pc.localDescription!), link };
}
