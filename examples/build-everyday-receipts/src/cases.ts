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

/** What the holder's phone signs when collecting or entering: the receipt before this step and a code just made up. */
export const holderMessage = (ref: string, code: string): Buffer => Buffer.from(`example.holder:${ref}:${code}`);

export function holderSigned(holderKey: string, ref: string, code: string, signature: string): boolean {
    try {
        return Keypair.fromPublicKey(holderKey).verify(holderMessage(ref, code), Buffer.from(signature, 'base64'));
    } catch {
        return false;
    }
}

/**
 * A door, a front desk or a counter. A screenshot has no private key, an old signature does not fit a new code,
 * and `used` stops the same receipt from being redeemed twice. Returns why not, or null.
 * The caller must first check that the receipt verifies with the issuer's key.
 */
export function admit(used: Set<string>, receipt: { sha256: string; holderKey: string }, code: string, signature: string): string | null {
    if (!holderSigned(receipt.holderKey, receipt.sha256, code, signature)) return 'This phone does not hold the key on the receipt.';
    if (used.has(receipt.sha256)) return 'This receipt was already used.';
    used.add(receipt.sha256);
    return null;
}

/**
 * The register of whoever pays. A copy of an invoice, or the same number issued again with another file,
 * is refused. The key is who issued it and its number, not the bytes of the file.
 */
export function payOnce(paid: Set<string>, supplierKey: string, invoice: string): string | null {
    const id = `${supplierKey}:${invoice}`;
    if (paid.has(id)) return `Invoice ${invoice} of this supplier was already paid.`;
    paid.add(id);
    return null;
}

/** The fields a step records when the holder shows up. */
const proof = (role: string) => (key: (r: string) => Keypair, previousSha256: string): Record<string, unknown> => {
    const code = randomBytes(16).toString('hex');
    return { code, holderSignature: Buffer.from(key(role).sign(holderMessage(previousSha256, code))).toString('base64') };
};

/** `after` was made by the holder of the key in `before`. */
const proved = (before: Record<string, unknown>, after: Record<string, unknown>, who: string): string[] =>
    holderSigned(String(before.holderKey), (after.refers as { sha256: string }).sha256, String(after.code), String(after.holderSignature))
        ? [] : [`Whoever ${who} did not prove the key on the receipt.`];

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
                { role: 'owner', name: 'rental', fields: { rental: 'Scooter S-4', reason: 'Who may collect it.' },
                  live: (key) => ({ holderKey: key('renter').publicKey() }) },
                { role: 'owner', name: 'handover', fields: { rental: 'Scooter S-4', photoSha256: fileHash(files, 'handover-photo.txt'), reason: 'Collected by the holder of the key, in this state.' }, live: proof('renter') },
                { role: 'renter', name: 'return', fields: { rental: 'Scooter S-4', photoSha256: fileHash(files, 'return-photo.txt'), reason: 'The state it came back in.' } },
            ],
            rule: ([r, h, b], f) => [...proved(r!, h!, 'collected it'), ...fileIs(f, 'handover-photo.txt', h!.photoSha256), ...fileIs(f, 'return-photo.txt', b!.photoSha256)],
        },
        {
            id: 'parcel-pickup',
            steps: [
                { role: 'store', name: 'parcel', fields: { parcel: 'P-5531', counter: 'Sample Store', reason: 'Who may collect this parcel.' },
                  live: (key) => ({ holderKey: key('recipient').publicKey() }) },
                { role: 'store', name: 'pickup', fields: { parcel: 'P-5531', reason: 'Collected by the holder of the key.' }, live: proof('recipient') },
            ],
            rule: ([p, u]) => [...same(p!.parcel, u!.parcel, 'The parcel number'), ...proved(p!, u!, 'collected it')],
        },
        {
            id: 'invoice-once',
            steps: [
                { role: 'supplier', name: 'invoice', fields: { invoice: 'SP-204', total: '5400.00', currency: 'MXN', reason: 'What is owed.' } },
                { role: 'payer', name: 'paid', fields: { invoice: 'SP-204', amount: '5400.00', currency: 'MXN', reason: 'Paid once; a second copy is refused.' } },
            ],
            rule: ([i, p]) => [...same(i!.invoice, p!.invoice, 'The invoice number'), ...same([i!.total, i!.currency], [p!.amount, p!.currency], 'The amount paid')],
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
                  live: proof('holder') },
            ],
            rule: ([t, c]) => [...same(t!.ticket, c!.ticket, 'The ticket number'), ...proved(t!, c!, 'came in')],
        },
        {
            id: 'stay-booking',
            steps: [
                { role: 'host', name: 'offer', fields: { booking: 'B-512', nights: 3, checkIn: '2027-01-10', total: '3600.00', currency: 'MXN', cancellation: 'Free until 3 days before', reason: 'Price and cancellation rule offered.' },
                  live: (key) => ({ holderKey: key('guest').publicKey() }) },
                { role: 'guest', name: 'acceptance', fields: { booking: 'B-512', total: '3600.00', currency: 'MXN', cancellation: 'Free until 3 days before', reason: 'The guest accepts them.' } },
                { role: 'host', name: 'check-in', fields: { booking: 'B-512', reason: 'The holder of the key arrived.' }, live: proof('guest') },
            ],
            rule: ([o, a, c]) => [
                ...same([o!.total, o!.cancellation], [a!.total, a!.cancellation], 'The accepted price or cancellation rule'),
                // The acceptance sits in between: check the arrival against the key in the offer.
                ...proved(o!, c!, 'checked in'),
            ],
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
