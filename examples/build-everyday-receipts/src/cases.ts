import { createHash, randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';

/**
 * Everyday records between two parties that do not share a database. Each case is a short chain:
 * every step is signed by one party and names the step before it by CID and hash. All data is made up.
 */

export type Network = 'stellar:testnet' | 'stellar:pubnet';

/** An anchored record and what `nirium verify` said about it. */
export interface Anchored<T> { cid: string; sha256: string; record: T; ok: boolean; signer: string | null }

export interface Step {
    role: string;
    name: string;
    fields: Record<string, unknown>;
    /** Fields that need keys or the step before, filled in when the step is anchored. */
    live?: (key: (role: string) => Keypair, previousSha256: string) => Record<string, unknown>;
}

export interface Case {
    id: string;
    steps: Step[];
    /** What must hold beyond signatures and links. `files` are the bytes you were handed. */
    rule(records: Record<string, unknown>[], files: (name: string) => Uint8Array): string[];
}

/** What the holder's phone signs at the door: this ticket and a code the door has just made up. */
export const entryMessage = (ticketSha256: string, code: string): Buffer => Buffer.from(`example.ticket-entry:${ticketSha256}:${code}`);

export function holderSigned(holderKey: string, ticketSha256: string, code: string, signature: string): boolean {
    try {
        return Keypair.fromPublicKey(holderKey).verify(entryMessage(ticketSha256, code), Buffer.from(signature, 'base64'));
    } catch {
        return false;
    }
}

/**
 * The door. A screenshot of the ticket has no private key, an old signature does not fit a new code,
 * and `used` stops the holder from letting the same ticket in twice. Returns why not, or null.
 * The caller must first check that the ticket verifies with the organizer's key.
 */
export function admit(used: Set<string>, ticket: { sha256: string; holderKey: string }, code: string, signature: string): string | null {
    if (!holderSigned(ticket.holderKey, ticket.sha256, code, signature)) return 'This phone does not hold the key of the ticket.';
    if (used.has(ticket.sha256)) return 'This ticket was already used.';
    used.add(ticket.sha256);
    return null;
}

export const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

const same = (a: unknown, b: unknown, what: string): string[] => (JSON.stringify(a) === JSON.stringify(b) ? [] : [`${what} does not match.`]);
const fileIs = (files: (n: string) => Uint8Array, name: string, hash: unknown): string[] =>
    sha256(files(name)) === hash ? [] : [`${name} is not the file that was signed.`];

export const fileHash = (files: (n: string) => Uint8Array, name: string): string => sha256(files(name));

export function cases(files: (name: string) => Uint8Array): Case[] {
    return [
        {
            id: 'supplier-account',
            steps: [{ role: 'supplier', name: 'account', fields: { supplier: 'Sample Paper Co', bank: 'Sample Bank', account: '000000000000001234', validFrom: '2026-12-01', reason: 'So a customer can check the account before paying.' } }],
            // The account on the invoice you are about to pay must be the one the supplier signed.
            rule: ([a], f) => same((JSON.parse(new TextDecoder().decode(f('invoice.json'))) as { account: string }).account, a!.account, 'The account on the invoice'),
        },
        {
            id: 'accepted-quote',
            steps: [
                { role: 'seller', name: 'quote', fields: { quote: 'Q-31', work: 'Website, 5 pages', total: '18000.00', currency: 'MXN', reason: 'The price offered.' } },
                { role: 'buyer', name: 'acceptance', fields: { quote: 'Q-31', accepted: true, total: '18000.00', currency: 'MXN', reason: 'The buyer agrees to that price.' } },
            ],
            rule: ([q, a]) => same([q!.total, q!.currency], [a!.total, a!.currency], 'The accepted price'),
        },
        {
            id: 'change-order',
            steps: [
                { role: 'seller', name: 'change', fields: { order: 'Q-31', added: 'Online store', before: '18000.00', extra: '7000.00', after: '25000.00', currency: 'MXN', reason: 'Asked for after the quote was accepted.' } },
                { role: 'buyer', name: 'approval', fields: { order: 'Q-31', approved: true, after: '25000.00', currency: 'MXN', reason: 'The buyer approves the extra before it is built.' } },
            ],
            rule: ([c, a]) => [
                ...same(Number(c!.before) + Number(c!.extra), Number(c!.after), 'The new total'),
                ...same(c!.after, a!.after, 'The approved total'),
            ],
        },
        {
            id: 'internal-approval',
            steps: [
                { role: 'requester', name: 'request', fields: { request: 'D-9', what: 'Discount of 15% for Sample Co', status: 'held', reason: 'Above the 10% a salesperson can give.' } },
                { role: 'approver', name: 'decision', fields: { request: 'D-9', status: 'approved', reason: 'Yearly volume commitment.' } },
            ],
            rule: ([r, d]) => same(r!.request, d!.request, 'The request'),
        },
        {
            id: 'rental-handover',
            steps: [
                { role: 'owner', name: 'handover', fields: { rental: 'Scooter S-4', moment: 'handover', photoSha256: fileHash(files, 'handover-photo.txt'), reason: 'The state it was handed over in.' } },
                { role: 'renter', name: 'return', fields: { rental: 'Scooter S-4', moment: 'return', photoSha256: fileHash(files, 'return-photo.txt'), reason: 'The state it came back in.' } },
            ],
            rule: ([a, b], f) => [...fileIs(f, 'handover-photo.txt', a!.photoSha256), ...fileIs(f, 'return-photo.txt', b!.photoSha256)],
        },
        {
            id: 'api-response',
            steps: [{ role: 'provider', name: 'delivery', fields: { endpoint: 'GET /weather', request: 'city=CDMX', responseSha256: fileHash(files, 'api-response.json'), reason: 'The exact answer that was sent.' } }],
            rule: ([d], f) => fileIs(f, 'api-response.json', d!.responseSha256),
        },
        {
            id: 'event-ticket',
            steps: [
                { role: 'organizer', name: 'ticket', fields: { event: 'Sample Fest', ticket: 'T-0087', zone: 'General', price: '450.00', currency: 'MXN', reason: 'Issued by the organizer to the holder of one key.' },
                  live: (key) => ({ holderKey: key('holder').publicKey() }) },
                { role: 'organizer', name: 'check-in', fields: { ticket: 'T-0087', gate: 'North', reason: 'The holder proved the key at the door.' },
                  live: (key, ticketSha256) => {
                      const doorCode = randomBytes(16).toString('hex');
                      return { doorCode, holderSignature: Buffer.from(key('holder').sign(entryMessage(ticketSha256, doorCode))).toString('base64') };
                  } },
            ],
            rule: ([t, c]) => [
                ...same(t!.ticket, c!.ticket, 'The ticket number'),
                ...(holderSigned(String(t!.holderKey), (c!.refers as { sha256: string }).sha256, String(c!.doorCode), String(c!.holderSignature))
                    ? [] : ['Whoever came in did not prove the key of the ticket.']),
            ],
        },
        {
            id: 'stay-booking',
            steps: [
                { role: 'host', name: 'offer', fields: { booking: 'B-512', nights: 3, checkIn: '2027-01-10', total: '3600.00', currency: 'MXN', cancellation: 'Free until 3 days before', reason: 'Price and cancellation rule offered.' } },
                { role: 'guest', name: 'acceptance', fields: { booking: 'B-512', total: '3600.00', currency: 'MXN', cancellation: 'Free until 3 days before', reason: 'The guest accepts them.' } },
            ],
            rule: ([o, a]) => same([o!.total, o!.cancellation], [a!.total, a!.cancellation], 'The accepted price or cancellation rule'),
        },
        {
            id: 'ride',
            steps: [
                { role: 'platform', name: 'fare', fields: { ride: 'R-77', quoted: '86.00', currency: 'MXN', reason: 'The fare shown before the ride.' } },
                { role: 'rider', name: 'acceptance', fields: { ride: 'R-77', quoted: '86.00', currency: 'MXN', reason: 'The rider accepts it.' } },
                { role: 'platform', name: 'charge', fields: { ride: 'R-77', charged: '98.00', currency: 'MXN', difference: '12.00', reason: 'Toll on the route, added at the end.' } },
            ],
            rule: ([f, a, c]) => [
                ...same(f!.quoted, a!.quoted, 'The accepted fare'),
                ...same(Number(f!.quoted) + Number(c!.difference), Number(c!.charged), 'The charge'),
                ...(c!.reason ? [] : ['The charge differs from the fare and gives no reason.']),
            ],
        },
    ];
}

export const schemaOf = (c: Case, s: Step): string => `example.${c.id}.${s.name}.v1`;

/**
 * @param keys the public key each role gave you earlier, by a channel you trust. A receipt only shows
 *             that a key signed; it does not show whose key it is.
 */
export function checkCase(c: Case, receipts: Anchored<Record<string, unknown>>[], keys: Record<string, string>, files: (name: string) => Uint8Array): string[] {
    if (receipts.length !== c.steps.length) return [`${c.id}: ${c.steps.length} receipts expected, got ${receipts.length}.`];
    const errors: string[] = [];
    c.steps.forEach((step, i) => {
        const r = receipts[i]!;
        const name = `${c.id}/${step.name}`;
        if (!r.ok || r.signer !== keys[step.role]) errors.push(`${name}: does not verify with the key of the ${step.role}.`);
        if (r.record.schema !== schemaOf(c, step)) errors.push(`${name}: is another kind of record.`);
        const prev = receipts[i - 1];
        const link = r.record.refers as { cid?: string; sha256?: string } | undefined;
        if (prev && (link?.cid !== prev.cid || link.sha256 !== prev.sha256)) errors.push(`${name}: does not point to the step before it.`);
    });
    return errors.concat(c.rule(receipts.map((r) => r.record), files).map((e) => `${c.id}: ${e}`));
}
