/** Jellyfin apps: network discovery (UDP 7359) follows the on/off switch. */
import dgram from 'node:dgram';
import { config } from '../../config.js';
import { getBranding } from '../branding.js';
import { localAddressFor } from '../renderers/lan.js';
import { isLocalAddress } from '../../util/net.js';
import { logger } from '../../util/log.js';
import { jellyfinEnabled } from './settings.js';
import { serverGuid } from './ids.js';

const log = logger('jellyfin');
const PORT = 7359;

let socket: dgram.Socket | null = null;

/** Tests only: the bound discovery socket, if any. */
export function _discoverySocket(): dgram.Socket | null {
  return socket;
}

/** The answer to a discovery datagram from `from`, or null. Only home-network senders get one. */
export function discoveryReply(text: string, from: string): string | null {
  if (!text.toLowerCase().includes('who is jellyfinserver?') || !isLocalAddress(from)) return null;
  return JSON.stringify({
    Address: `http://${localAddressFor(from)}:${config.port}/jellyfin`,
    Id: serverGuid(),
    Name: getBranding().serverName.slice(0, 200),
    EndpointAddress: null,
  });
}

export function stopJellyfinDiscovery(): void {
  const s = socket;
  socket = null;
  if (!s) return;
  try {
    s.close();
  } catch {
    /* already closed */
  }
}

export function syncJellyfinDiscovery(): void {
  if (!jellyfinEnabled()) return stopJellyfinDiscovery();
  if (socket) return;
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  socket = s;
  s.on('error', (e) => {
    log.warn(`Jellyfin discovery is unavailable: ${e.message}`);
    if (socket === s) socket = null;
    try {
      s.close();
    } catch {
      /* not bound */
    }
  });
  s.on('message', (msg, rinfo) => {
    const res = discoveryReply(msg.toString(), rinfo.address);
    if (res) s.send(res, rinfo.port, rinfo.address);
  });
  s.bind(PORT, () => s.unref()); // the HTTP server keeps the process alive; this socket must not (tests that switch Jellyfin on would never exit)
}
