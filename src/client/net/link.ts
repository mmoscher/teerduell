import type { Bytes } from '../../shared/room/codec';
import type { Room } from '../../shared/room/room';
import type { ByeReason } from '../../shared/types';

export type NetErrorKind = 'no-room' | 'full' | 'racing' | 'version' | 'broker-unreachable' | 'peer-unreachable' | 'timeout' | 'host-gone';
const TEXT: Record<NetErrorKind, string> = {
  'no-room': 'Diesen Raum gibt es nicht. Stimmt der Code?',
  full: 'Der Raum ist voll.',
  racing: 'In diesem Raum läuft gerade ein Rennen. Versuche es danach noch einmal.',
  version: 'Die Spielversionen passen nicht zusammen. Bitte auf allen Geräten die Seite neu laden.',
  'broker-unreachable': 'Der Vermittlungsdienst ist nicht erreichbar. Bist du online?',
  'peer-unreachable': 'Der Gastgeber ist nicht erreichbar. Versucht es im selben WLAN.',
  timeout: 'Der Gastgeber antwortet nicht.',
  'host-gone': 'Der Gastgeber ist nicht mehr da.',
};
export class NetError extends Error {
  constructor(readonly kind: NetErrorKind, message = TEXT[kind]) { super(message); this.name = 'NetError'; }
}

/** An open connection between a client and a room. */
export interface Link {
  send(data: string | Bytes, lossy: boolean): void;
  close(): void;
  onData: (data: unknown) => void;
  onClose: (reason: ByeReason) => void;
}

/** The host's own seat: same protocol, no network. Delivery is asynchronous like everywhere else. */
export function localLink(room: Room): Link {
  let open = true;
  const link: Link = {
    send: (data) => queueMicrotask(() => { if (open) room.receive(member, data); }),
    close: () => { if (open) { open = false; room.close('host-left'); } },
    onData: () => {}, onClose: () => {},
  };
  const member = room.connect({
    send: (data) => queueMicrotask(() => { if (open) link.onData(data); }),
    close: () => queueMicrotask(() => { if (open) { open = false; link.onClose('host-left'); } }),
  }, true);
  return link;
}
