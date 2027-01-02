/**
 * Whether a network carries broadcasts: what worker-whole-way.mjs goes by when Vibe Worker's page doesn't find the server. It can lie at the network, and then a
 * person has to type the address, or the search is broken. Apart from the script, so that it can be tried without a Windows (server/test/script-broadcast.test.ts).
 */
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { sleep } from '../screenshots/lib/server.mjs';

/**
 * Whether what is sent from this computer's address `from` to everybody there (`to`) arrives at somebody who listens on this computer: the same way that a question of
 * Vibe Worker's goes, but with nothing of Vibe in it. It is sent several times. Throws when it can't even be sent, for that says nothing of the network.
 */
export async function carriesBroadcast(from, to, seconds = 3) {
  const word = crypto.randomBytes(16);
  const [listener, sender] = [dgram.createSocket('udp4'), dgram.createSocket('udp4')];
  try {
    let heard = false;
    listener.on('message', (what) => (heard ||= what.equals(word)));
    // (Any free port: with one of its own choice Windows would ask the person whether that may be opened.)
    for (const [socket, address] of [[listener, '0.0.0.0'], [sender, from]]) await once(socket.bind(0, address), 'listening');
    sender.setBroadcast(true);
    for (const end = performance.now() + seconds * 1000; !heard && performance.now() < end; await sleep(100)) {
      await new Promise((resolve, reject) => sender.send(word, listener.address().port, to, (e) => (e ? reject(e) : resolve())));
    }
    return heard;
  } finally {
    for (const socket of [listener, sender]) socket.close();
  }
}

/**
 * Whether somebody has to type the address. `found`: the page shows the server at the address that is meant. `carried`: what carriesBroadcast says of `to`. `shown`:
 * what the page shows. Throws when something is broken: the search, or this very check, which would then let a broken search pass.
 */
export function mustType({ found, carried, to, shown }) {
  if (!found && carried) throw new Error(`broadcasts to ${to} arrive here, but the page doesn't find the server there by itself. It shows: ${shown}`);
  if (found && !carried) throw new Error(`the page finds the server by itself, but what the script sends to ${to} doesn't arrive: it couldn't tell a broken search from such a network`);
  return !found;
}
