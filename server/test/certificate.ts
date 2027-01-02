// A certificate for the tests of https, made without a program (Windows has no openssl).
import crypto from 'node:crypto';

/** A certificate for this name that vouches for itself (the parts of X.509 that are needed for it), and its key. */
export function certificateFor(name: string): { key: string; cert: string } {
  const der = (tag: number, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    const size = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 255];
    return Buffer.concat([Buffer.from([tag, ...size]), body]);
  };
  const SEQUENCE = 0x30;
  const hex = (s: string) => Buffer.from(s, 'hex');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const signedWith = der(SEQUENCE, hex('06082a8648ce3d040302')); // ECDSA with SHA-256
  const who = der(SEQUENCE, der(0x31, der(SEQUENCE, hex('0603550403'), der(0x0c, Buffer.from(name))))); // CN
  const year = (y: number) => der(0x17, Buffer.from(`${y}0101000000Z`));
  const alsoNamed = der(SEQUENCE, hex('0603551d11'), der(0x04, der(SEQUENCE, der(0x82, Buffer.from(name))))); // subjectAltName
  const body = der(SEQUENCE, der(0xa0, hex('020102')), hex('020101'), signedWith, who, der(SEQUENCE, year(20), year(49)), who,
    publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, der(SEQUENCE, alsoNamed)));
  const signature = der(0x03, Buffer.from([0]), crypto.sign('sha256', body, privateKey));
  const cert = der(SEQUENCE, body, signedWith, signature).toString('base64').replace(/.{64}/g, '$&\n');
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: `-----BEGIN CERTIFICATE-----\n${cert}\n-----END CERTIFICATE-----\n` };
}
