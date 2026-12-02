// CIDv0 of a one-block UnixFS file, as `nirium verify` recomputes it from the
// bytes a gateway serves (and as `nirium cid` prints it). Test-only copy, so the
// local test gateways can serve fixtures under their real CID.
import crypto from 'node:crypto';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function varint(n) {
    const out = [];
    while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
    out.push(n);
    return Buffer.from(out);
}

function bytesField(tag, buf) {
    return Buffer.concat([Buffer.from([tag]), varint(buf.length), buf]);
}

export function cidV0(bytes) {
    const buf = Buffer.from(bytes);
    const unixfs = Buffer.concat([Buffer.from([0x08, 0x02]), bytesField(0x12, buf), Buffer.from([0x18]), varint(buf.length)]);
    const digest = crypto.createHash('sha256').update(bytesField(0x0a, unixfs)).digest();
    const mh = Buffer.concat([Buffer.from([0x12, 0x20]), digest]);
    let n = BigInt(`0x${mh.toString('hex')}`);
    let out = '';
    while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
    return out;
}
