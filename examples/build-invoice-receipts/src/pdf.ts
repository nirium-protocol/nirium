/** A one-page invoice PDF with no dependencies. Same invoice, same bytes: no dates, ids or random data inside. */

export interface InvoiceLine { description: string; quantity: number; unitPrice: string }

export interface Invoice {
    number: string;
    issueDate: string;
    currency: string;
    issuer: { name: string; address: string };
    customer: { name: string; address: string };
    lines: InvoiceLine[];
}

const ASCII = /^[\x20-\x7e]*$/;

function text(value: unknown, field: string): string {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} is missing.`);
    if (!ASCII.test(value)) throw new Error(`${field} must be plain ASCII text.`);
    return value;
}

export function toCents(amount: string): bigint {
    const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
    if (!m) throw new Error(`Not an amount: ${amount}`);
    return BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
}

export function fromCents(v: bigint): string {
    return `${v / 100n}.${(v % 100n).toString().padStart(2, '0')}`;
}

/** Checks an invoice read from JSON, so a typo fails here and not after it was anchored. */
export function parseInvoice(raw: unknown): Invoice {
    const o = (raw ?? {}) as Record<string, unknown>;
    const party = (v: unknown, field: string) => {
        const p = (v ?? {}) as Record<string, unknown>;
        return { name: text(p.name, `${field}.name`), address: text(p.address, `${field}.address`) };
    };
    if (!Array.isArray(o.lines) || o.lines.length === 0) throw new Error('lines must list at least one item.');
    const lines = o.lines.map((l: Record<string, unknown>, i) => {
        if (!Number.isInteger(l.quantity) || (l.quantity as number) < 1) throw new Error(`lines[${i}].quantity must be a positive integer.`);
        const unitPrice = text(l.unitPrice, `lines[${i}].unitPrice`);
        toCents(unitPrice);
        return { description: text(l.description, `lines[${i}].description`), quantity: l.quantity as number, unitPrice };
    });
    return {
        number: text(o.number, 'number'),
        issueDate: text(o.issueDate, 'issueDate'),
        currency: text(o.currency, 'currency'),
        issuer: party(o.issuer, 'issuer'),
        customer: party(o.customer, 'customer'),
        lines,
    };
}

export function invoiceTotal(invoice: Invoice): string {
    return fromCents(invoice.lines.reduce((sum, l) => sum + toCents(l.unitPrice) * BigInt(l.quantity), 0n));
}

/** Escapes the three characters that end or break a PDF string literal. */
export function escapePdfText(value: string): string {
    return value.replace(/[\\()]/g, (c) => `\\${c}`);
}

export function renderInvoicePdf(invoice: Invoice): Uint8Array {
    const rows: [font: 'F1' | 'F2', size: number, x: number, y: number, value: string][] = [];
    let y = 780;
    const put = (font: 'F1' | 'F2', size: number, x: number, value: string) => rows.push([font, size, x, y, text(value, 'text')]);

    put('F2', 20, 50, 'INVOICE');
    put('F1', 11, 380, `Number: ${invoice.number}`);
    y -= 16;
    put('F1', 11, 380, `Date: ${invoice.issueDate}`);
    y -= 34;
    put('F2', 11, 50, 'From');
    put('F2', 11, 300, 'Bill to');
    y -= 16;
    put('F1', 11, 50, invoice.issuer.name);
    put('F1', 11, 300, invoice.customer.name);
    y -= 14;
    put('F1', 10, 50, invoice.issuer.address);
    put('F1', 10, 300, invoice.customer.address);
    y -= 40;
    put('F2', 11, 50, 'Description');
    put('F2', 11, 330, 'Qty');
    put('F2', 11, 390, 'Unit price');
    put('F2', 11, 480, 'Amount');
    for (const line of invoice.lines) {
        y -= 18;
        put('F1', 11, 50, line.description);
        put('F1', 11, 330, String(line.quantity));
        put('F1', 11, 390, fromCents(toCents(line.unitPrice)));
        put('F1', 11, 480, fromCents(toCents(line.unitPrice) * BigInt(line.quantity)));
    }
    y -= 30;
    put('F2', 12, 390, `Total ${invoice.currency}`);
    put('F2', 12, 480, invoiceTotal(invoice));

    const content = rows.map(([f, s, x, ry, v]) => `BT /${f} ${s} Tf 1 0 0 1 ${x} ${ry} Tm (${escapePdfText(v)}) Tj ET`).join('\n');
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
        `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    ];

    // The second line holds bytes above 127 so tools treat the file as binary, as the PDF spec suggests.
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets: number[] = [];
    objects.forEach((body, i) => {
        offsets.push(Buffer.byteLength(out, 'latin1'));
        out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(out, 'latin1');
    // Every xref entry is exactly 20 bytes: 10-digit offset, space, 5-digit generation, space, flag, space, newline.
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new Uint8Array(Buffer.from(out, 'latin1'));
}
