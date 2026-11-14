import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { sendGridMail } from '../src/lib/sendgrid';
import { sendContactFormNotification, sendInvoiceToCustomer, sendJobLogNotification } from '../src/lib/email';

const message = {
  from: 'sender@example.com',
  to: 'customer@example.com',
  subject: 'Test invoice',
  text: 'Plain text invoice',
  html: '<p>Invoice</p>',
};
const invoice = {
  to: message.to,
  customerName: 'Test Customer',
  invoiceNumber: 'TEST-1',
  total: '100.00',
  dueDate: '2026-12-01',
  invoiceUrl: 'https://example.com/invoice/test',
};

beforeEach(() => { process.env.SENDGRID_API_KEY = 'test-only-not-a-credential'; });
afterEach(() => { mock.restoreAll(); delete process.env.SENDGRID_API_KEY; });

test('sends the same sender, recipients, CC, subject and multipart content', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }));
  await sendGridMail({ ...message, cc: ['office@example.com'] });
  const [url, options] = fetchMock.mock.calls[0].arguments as unknown as [string, RequestInit];
  assert.equal(url, 'https://api.sendgrid.com/v3/mail/send');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(options.headers, {
    Authorization: 'Bearer test-only-not-a-credential',
    'Content-Type': 'application/json',
  });
  assert.deepEqual(JSON.parse(String(options.body)), {
    personalizations: [{ to: [{ email: message.to }], cc: [{ email: 'office@example.com' }] }],
    from: { email: message.from },
    subject: message.subject,
    content: [{ type: 'text/plain', value: message.text }, { type: 'text/html', value: message.html }],
  });
});

test('omits empty CC and rejects missing configuration without a request', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }));
  await sendGridMail({ ...message, cc: [] });
  const options = fetchMock.mock.calls[0].arguments[1] as RequestInit;
  assert.ok(!('cc' in JSON.parse(String(options.body)).personalizations[0]));
  delete process.env.SENDGRID_API_KEY;
  await assert.rejects(sendGridMail(message), /not configured/);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.deepEqual(await sendInvoiceToCustomer(invoice), { success: false, error: 'Email service not configured' });
});

test('provider failures never report success or leak the provider response body', async () => {
  for (const status of [200, 400, 401, 429, 500]) {
    mock.method(globalThis, 'fetch', async () => new Response('sensitive provider detail', { status }));
    await assert.rejects(sendGridMail(message), {
      message: `SendGrid rejected email (HTTP ${status})`,
    });
    mock.restoreAll();
  }
});

test('propagates network errors and timeouts', async () => {
  for (const error of [new Error('Network unavailable'), new DOMException('Timed out', 'TimeoutError')]) {
    mock.method(globalThis, 'fetch', async () => { throw error; });
    await assert.rejects(sendGridMail(message), error);
    mock.restoreAll();
  }
});

test('invoice delivery preserves CC, optional office copy and failure handling', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }));
  assert.deepEqual(await sendInvoiceToCustomer({ ...invoice, cc: ['office@example.com'], ccInternal: true }), { success: true });
  const bodies = fetchMock.mock.calls.map((call) => {
    const options = call.arguments[1] as RequestInit;
    return JSON.parse(String(options.body));
  });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].personalizations[0].to[0].email, invoice.to);
  assert.deepEqual(bodies[0].personalizations[0].cc, [{ email: 'office@example.com' }]);
  assert.equal(bodies[1].personalizations[0].to[0].email, bodies[0].from.email);
  assert.equal(bodies[1].subject, `[Copy] ${bodies[0].subject}`);
  assert.match(bodies[0].content[0].value, /https:\/\/example.com\/invoice\/test/);
  mock.restoreAll();
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async () => new Response(null, { status: 500 }));
  assert.deepEqual(await sendInvoiceToCustomer(invoice), {
    success: false, error: 'SendGrid rejected email (HTTP 500)',
  });
});

test('contact and job notifications still send individual emails to all office recipients', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }));
  await sendContactFormNotification({
    name: 'Test Customer', email: message.to, phone: '555-0100',
    service: 'Inspection', address: 'Test location',
  });
  await sendJobLogNotification({
    employeeName: 'Test Tech', customerName: 'Test Customer',
    siteLocation: 'Test location', servicedArea: 'Exterior',
    workPerformed: 'Inspection', jobDate: '2026-11-11',
  });
  assert.equal(fetchMock.mock.callCount(), 6);
  for (const call of fetchMock.mock.calls) {
    const options = call.arguments[1] as RequestInit;
    assert.equal(JSON.parse(String(options.body)).personalizations[0].to.length, 1);
  }
});
