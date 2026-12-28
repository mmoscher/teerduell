/** WebRTC through PeerJS. The broker only introduces the devices to each other. */
import { Peer, type DataConnection, type PeerOptions } from 'peerjs';
import type { Bytes } from '../../shared/room/codec';
import { makeCode } from '../../shared/room/protocol';
import { Room } from '../../shared/room/room';
import type { ByeReason } from '../../shared/types';
import type { NetConfig } from './config';
import { localLink, NetError, type Link } from './link';

const PREFIX = 'teerduell-v1-';
const BROKER_TIMEOUT = 12_000;
const CONNECT_TIMEOUT = 20_000;
const FAST_CHANNEL = 101; // fixed stream id, so both sides can open it without another round trip
const FAST_BUFFER = 16 * 1024;
const HARD_BUFFER = 1024 * 1024;

const random = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

function peerOptions(cfg: NetConfig): PeerOptions {
  const { iceServers, ...rest } = cfg;
  return { debug: 0, ...rest, ...(iceServers ? { config: { iceServers } } : {}) };
}

/** Resolves when the broker knows us; 'taken' when somebody already uses the id. */
function openPeer(id: string | undefined, cfg: NetConfig): Promise<Peer | 'taken'> {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, peerOptions(cfg)) : new Peer(peerOptions(cfg));
    const end = (f: () => void): void => { clearTimeout(limit); peer.off('open', opened); peer.off('error', failed); f(); };
    const opened = (): void => end(() => resolve(peer));
    const failed = (e: { type: string }): void => end(() => {
      peer.on('error', () => {});
      peer.destroy();
      if (e.type === 'unavailable-id') resolve('taken'); else reject(new NetError('broker-unreachable'));
    });
    const limit = setTimeout(() => failed({ type: 'timeout' }), BROKER_TIMEOUT);
    peer.on('open', opened);
    peer.on('error', failed);
  });
}

/** Wraps an open PeerJS connection; adds an unordered channel without retransmissions for inputs and snapshots. */
function wrap(conn: DataConnection): Link {
  let open = true, failed = false;
  let fast: RTCDataChannel | null = null;
  const link: Link = {
    send(data, lossy) {
      if (!open) return;
      if (lossy && fast?.readyState === 'open') {
        if (fast.bufferedAmount < FAST_BUFFER) try { fast.send(data as Bytes); } catch { /* lossy anyway */ }
        return;
      }
      const waiting = conn.dataChannel?.bufferedAmount ?? 0;
      if (lossy && waiting > FAST_BUFFER) return;
      if (waiting > HARD_BUFFER) { finish('connection-lost'); return; }
      void conn.send(data);
    },
    close() {
      if (!open) return;
      open = false;
      setTimeout(() => conn.close(), 250); // let the last message out
    },
    onData: () => {}, onClose: () => {},
  };
  const finish = (reason: ByeReason): void => {
    if (!open) return;
    open = false;
    conn.close();
    link.onClose(reason);
  };
  const receive = (data: unknown): void => {
    if (open) link.onData(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
  };
  conn.on('data', receive);
  conn.on('iceStateChanged', (s) => { failed = s === 'failed' || s === 'disconnected'; });
  conn.on('close', () => finish(failed ? 'connection-lost' : 'host-left'));
  conn.on('error', () => finish('connection-lost'));
  try {
    fast = conn.peerConnection.createDataChannel('fast', { negotiated: true, id: FAST_CHANNEL, ordered: false, maxRetransmits: 0 });
    fast.binaryType = 'arraybuffer';
    fast.onmessage = (e) => receive(e.data);
  } catch { fast = null; } // everything then goes through the reliable channel
  return link;
}

export async function openHost(cfg: NetConfig): Promise<{ link: Link; code: string }> {
  let peer: Peer | undefined, code = '';
  for (let attempt = 0; attempt < 8 && !peer; attempt++) {
    code = makeCode(random);
    const result = await openPeer(PREFIX + code, cfg);
    if (result !== 'taken') peer = result;
  }
  if (!peer) throw new NetError('broker-unreachable');
  const broker = peer;
  const room = new Room({ code, now: () => performance.now(), random, log: (line) => console.error(line) });

  broker.on('connection', (conn) => {
    conn.on('error', () => {});
    if (conn.serialization !== 'raw') { conn.close(); return; }
    // A guest that never gets through must not stay around.
    const limit = setTimeout(() => conn.close(), CONNECT_TIMEOUT);
    conn.on('open', () => {
      clearTimeout(limit);
      const link = wrap(conn);
      const member = room.connect(link);
      link.onData = (data) => room.receive(member, data);
      link.onClose = () => room.drop(member);
    });
  });
  // Without the broker the race goes on, but nobody new can join: keep trying to get back.
  let ended = false, retry: ReturnType<typeof setTimeout> | undefined;
  const reconnect = (): void => {
    clearTimeout(retry);
    if (ended || broker.destroyed || !broker.disconnected) return;
    try { broker.reconnect(); } catch { /* next attempt below */ }
    retry = setTimeout(reconnect, 5000);
  };
  broker.on('error', () => {});
  broker.on('disconnected', () => { clearTimeout(retry); retry = setTimeout(reconnect, 1000); });

  const timer = setInterval(() => room.update(), 8);
  const visibility = (): void => { room.pause(document.hidden); if (!document.hidden) reconnect(); };
  const bye = (): void => link.close();
  document.addEventListener('visibilitychange', visibility);
  addEventListener('pagehide', bye);

  const seat = localLink(room);
  const link: Link = {
    send: (data, lossy) => seat.send(data, lossy),
    close() {
      if (ended) return;
      ended = true;
      seat.close();
      clearInterval(timer);
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', visibility);
      removeEventListener('pagehide', bye);
      setTimeout(() => broker.destroy(), 500);
    },
    onData: () => {}, onClose: () => {},
  };
  seat.onData = (data) => link.onData(data);
  seat.onClose = (reason) => { link.close(); link.onClose(reason); };
  return { link, code };
}

export async function openGuest(code: string, cfg: NetConfig): Promise<Link> {
  const peer = await openPeer(undefined, cfg);
  if (peer === 'taken') throw new NetError('broker-unreachable');
  return new Promise((resolve, reject) => {
    let settled = false;
    const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'raw', label: 'room' });
    const fail = (kind: 'no-room' | 'broker-unreachable' | 'peer-unreachable'): void => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      peer.destroy();
      reject(new NetError(kind));
    };
    const limit = setTimeout(() => fail('peer-unreachable'), CONNECT_TIMEOUT);
    peer.on('error', (e) => {
      if (e.type === 'peer-unavailable') fail('no-room');
      else if (e.type === 'webrtc') fail('peer-unreachable');
      else fail('broker-unreachable');
    });
    conn.on('error', () => fail('peer-unreachable'));
    conn.on('close', () => fail('peer-unreachable'));
    conn.on('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      const inner = wrap(conn);
      const link: Link = {
        send: (data, lossy) => inner.send(data, lossy),
        close() { inner.close(); setTimeout(() => peer.destroy(), 500); },
        onData: () => {}, onClose: () => {},
      };
      inner.onData = (data) => link.onData(data);
      inner.onClose = (reason) => { peer.destroy(); link.onClose(reason); };
      resolve(link);
    });
  });
}
