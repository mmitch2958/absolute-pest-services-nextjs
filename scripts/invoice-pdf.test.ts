import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInvoicePdf,
  formatMoney,
  formatPdfDate,
  invoicePdfFileName,
  measureText,
  wrapText,
  type InvoicePdfData,
} from '../src/lib/invoice-pdf';

function baseInvoice(overrides: Partial<InvoicePdfData> = {}): InvoicePdfData {
  return {
    invoiceNumber: 'INV-2026-0001',
    status: 'sent',
    issueDate: '2026-11-16T12:00:00.000Z',
    dueDate: '2026-12-01T12:00:00.000Z',
    subtotal: '200.00',
    taxTotal: '12.00',
    total: '212.00',
    notes: 'Thank you for your business.',
    client: {
      name: 'Beatrice O\u2019Neil (R&D)',
      email: 'beatrice@example.com',
      phone: '(484) 555-0100',
      address: '12 Market Street\nWest Grove, PA 19390',
      propertyType: 'residential',
    },
    lineItems: [
      {
        description: 'General pest control \u2014 exterior treatment',
        quantity: '1',
        unitRate: '200.00',
        taxRate: '6',
        lineTotal: '200.00',
        lineTax: '12.00',
        serviceDate: '2026-11-14',
        technicianName: 'Rob',
        serviceType: 'General pest control',
        servicedArea: 'Exterior',
        serviceAddress: '12 Market Street',
        materials: { type: 'product', productName: 'Talstar P', volume: '1', unit: 'oz' },
      },
    ],
    ...overrides,
  };
}

function asText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

function xrefEntries(text: string): { offset: number; matches: boolean }[] {
  const startxrefMatch = text.match(/startxref\n(\d+)\n%%EOF\n$/);
  assert.ok(startxrefMatch, 'startxref must point at the xref table and EOF must be last');

  const xrefOffset = Number(startxrefMatch![1]);
  assert.equal(text.slice(xrefOffset, xrefOffset + 4), 'xref');

  const header = text.slice(xrefOffset).match(/^xref\n0 (\d+)\n/);
  assert.ok(header, 'xref header must list the object count');
  const count = Number(header![1]);

  const tableStart = xrefOffset + `xref\n0 ${count}\n`.length;
  const entries: { offset: number; matches: boolean }[] = [];

  for (let i = 1; i < count; i += 1) {
    const entry = text.slice(tableStart + i * 20, tableStart + (i + 1) * 20);
    assert.match(entry, /^\d{10} 00000 n \n$/, `object ${i} xref entry must be 20 bytes`);
    const offset = Number(entry.slice(0, 10));
    entries.push({ offset, matches: text.startsWith(`${i} 0 obj`, offset) });
  }

  return entries;
}

test('a basic invoice produces a structurally valid PDF', () => {
  const bytes = buildInvoicePdf(baseInvoice());
  const text = asText(bytes);

  assert.ok(bytes.byteLength > 1500, 'PDF should have real content');
  assert.ok(text.startsWith('%PDF-1.4\n'), 'PDF must declare version 1.4');
  assert.ok(text.endsWith('%%EOF\n'), 'PDF must end with EOF');
  assert.match(text, /\/Type \/Catalog/);
  assert.match(text, /\/Type \/Pages \/Kids \[[^\]]+\] \/Count 1/);
  assert.match(text, /\/BaseFont \/Helvetica/);
  assert.match(text, /\/BaseFont \/Helvetica-Bold/);

  const entries = xrefEntries(text);
  assert.ok(entries.length >= 6, 'catalog, pages, two fonts, page and content objects');
  for (const entry of entries) {
    assert.equal(entry.matches, true, `xref offset ${entry.offset} must point at an object header`);
  }

  // Text that must appear, escaped for the PDF string syntax.
  assert.ok(text.includes('(INV-2026-0001)'), 'invoice number must be rendered');
  assert.ok(text.includes('(Status: SENT)'), 'status must be rendered');
  assert.ok(text.includes('($212.00)'), 'total must be rendered');
  assert.ok(text.includes('(November 16, 2026)'), 'issue date must be rendered');
  assert.ok(text.includes('(December 1, 2026)'), 'due date must be rendered');
  assert.ok(text.includes('(Beatrice O\'Neil \\(R&D\\))'), 'parentheses must be escaped');
  assert.ok(text.includes('Talstar P'), 'materials must be rendered');

  // No raw control characters can leak into the content stream.
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text), false);
});

test('a draft invoice renders without payment details', () => {
  const text = asText(buildInvoicePdf(baseInvoice({ status: 'draft', paymentAmount: null })));
  assert.ok(text.includes('(Status: DRAFT)'));
  assert.equal(text.includes('Payment received'), false);
});

test('a paid invoice shows the payment received', () => {
  const text = asText(
    buildInvoicePdf(
      baseInvoice({ status: 'paid', paymentAmount: '212.00', paymentMethod: 'check' }),
    ),
  );
  assert.ok(text.includes('(Status: PAID)'));
  assert.ok(text.includes('Payment received: $212.00 via check'));
});

test('long invoices paginate and repeat the table header', () => {
  const lineItems = Array.from({ length: 60 }, (_, index) => ({
    description: `Service visit ${index + 1} with a deliberately long description that wraps across lines in the table`,
    quantity: '1',
    unitRate: '45.00',
    taxRate: '6',
    lineTotal: '45.00',
    serviceDate: '2026-11-14',
    technicianName: 'Rob',
    serviceType: 'General pest control',
    servicedArea: 'Exterior',
  }));

  const text = asText(buildInvoicePdf(baseInvoice({ lineItems })));
  const count = Number(text.match(/\/Type \/Pages \/Kids \[[^\]]+\] \/Count (\d+)/)![1]);

  assert.ok(count >= 2, `expected multiple pages, got ${count}`);
  assert.ok(text.includes('\\(continued\\)'), 'continuation header must appear');
  assert.ok(text.includes('Thank you for choosing Absolute Pest Services!'), 'footer must appear');
  assert.equal(xrefEntries(text).every((entry) => entry.matches), true);
});

test('an invoice with no line items still renders', () => {
  const text = asText(buildInvoicePdf(baseInvoice({ lineItems: [] })));
  assert.ok(text.includes('No line items on this invoice.'));
});

test('text measurement and wrapping stay inside the column', () => {
  assert.ok(measureText('Hello', 10) > 0);
  assert.ok(measureText('Hello', 20) > measureText('Hello', 10));
  assert.ok(measureText('MMMM', 10, true) > measureText('iiii', 10, true));

  const width = 120;
  const lines = wrapText(
    'Carpenter bee treatment along the north fence line, including a follow-up visit',
    width,
    8.5,
  );
  assert.ok(lines.length > 1);
  for (const line of lines) {
    assert.ok(measureText(line, 8.5) <= width, `"${line}" must fit in ${width}pt`);
  }

  const split = wrapText('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 40, 9);
  assert.ok(split.length > 1);
  for (const line of split) {
    assert.ok(measureText(line, 9) <= 40);
  }

  assert.deepEqual(wrapText('   ', 100, 9), []);
});

test('dates, money and file names are stable', () => {
  assert.equal(formatPdfDate('2026-11-16T23:30:00.000Z'), 'November 16, 2026');
  assert.equal(formatPdfDate(new Date('2026-01-02T00:00:00.000Z')), 'January 2, 2026');
  assert.equal(formatPdfDate(null), '—');
  assert.equal(formatPdfDate('not-a-date'), '—');

  assert.equal(formatMoney('1234.5'), '$1234.50');
  assert.equal(formatMoney(0), '$0.00');
  assert.equal(formatMoney(null), '$0.00');

  assert.equal(invoicePdfFileName('INV-2026-0001'), 'INV-2026-0001.pdf');
  assert.equal(invoicePdfFileName('INV/2026 1'), 'INV-2026-1.pdf');
  assert.equal(invoicePdfFileName(''), 'invoice.pdf');
});
