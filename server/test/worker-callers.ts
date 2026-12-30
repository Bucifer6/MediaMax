// For the tests of how computers that help reach this server: a container that it seems to run in, and a go-between on the way to it.
import { after, afterEach, mock } from 'node:test';
import { once } from 'node:events';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';

/** Whether this server runs in a container, whatever the computer is that runs the tests. It doesn't when the next test begins. */
export const runsIn = { container: false };
delete process.env.KUBERNETES_SERVICE_HOST;
const { existsSync } = fs;
mock.method(fs, 'existsSync', (p: fs.PathLike) => (['/.dockerenv', '/run/.containerenv'].includes(String(p)) ? runsIn.container && p === '/.dockerenv' : existsSync(p)));
afterEach(() => {
  runsIn.container = false;
  delete process.env.KUBERNETES_SERVICE_HOST;
});

const servers: net.Server[] = [];
after(() => {
  for (const s of servers) s.close();
});
/** A go-between on this computer to the server at `port`, with a port of its own. `names`: it says for whom it stands. Answers its port. */
export async function goBetween(port: number, names?: string): Promise<number> {
  const server = net.createServer((client) => {
    const line = net.connect(port, '127.0.0.1');
    client.once('data', (head) => {
      line.write(names ? head.toString('latin1').replace('\r\n', `\r\nX-Forwarded-For: ${names}\r\n`) : head, 'latin1');
      client.pipe(line);
    });
    line.pipe(client);
    for (const [one, other] of [[client, line], [line, client]]) one.on('error', () => {}).on('close', () => other.destroy());
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
