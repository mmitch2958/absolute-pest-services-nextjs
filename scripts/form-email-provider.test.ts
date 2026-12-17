import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { sendContactFormNotification, sendPublicServiceRequestNotification } from '../src/lib/email.ts';

const sender = 'rob@absolutepestservices.com';
const recipients = [
  'rob@absolutepestservices.com',
  'mike@steelcity-ai.com',
  'rmitch21@gmail.com',
];
const formData = {
  name: 'Synthetic Contact',
  email: 'synthetic-customer@example.test',
  phone: '555-0100',
  service: 'Synthetic inspection',
  address: '10 Example Lane, Test City, PA 19000',
  message: 'Synthetic-only request',
};
const syntheticKey = 'synthetic-test-value-not-a-credential';

beforeEach(() => {
  delete process.env.APS_FORM_NOTIFICATION_PROVIDER;
  delete process.env.SENDGRID_API_KEY;
  delete process.env.SMTP2GO_API_KEY;
});

afterEach(() => {
  mock.restoreAll();
  delete process.env.APS_FORM_NOTIFICATION_PROVIDER;
  delete process.env.SENDGRID_API_KEY;
  delete process.env.SMTP2GO_API_KEY;
});

function sendgridPayload(options: RequestInit) {
  return JSON.parse(String(options.body)) as {
    personalizations: Array<{ to: Array<{ email: string }> }>;
    from: { email: string };
    subject: string;
    content: Array<{ type: string; value: string }>;
  };
}

function smtp2goPayload(options: RequestInit) {
  return JSON.parse(String(options.body)) as {
    sender: string;
    to: string[];
    subject: string;
    text_body: string;
    html_body: string;
    reply_to?: unknown;
    custom_headers?: unknown;
  };
}

test('no provider setting preserves the existing SendGrid form delivery', async () => {
  process.env.SENDGRID_API_KEY = syntheticKey;
  process.env.SMTP2GO_API_KEY = syntheticKey;
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }));

  const result = await sendPublicServiceRequestNotification(formData);

  assert.deepEqual(result, { provider: 'sendgrid', attempted: 3, accepted: 3, failed: 0 });
  assert.equal(fetchMock.mock.callCount(), recipients.length);

  const calls = fetchMock.mock.calls.map((call) => {
    const [url, options] = call.arguments as unknown as [string, RequestInit];
    assert.equal(url, 'https://api.sendgrid.com/v3/mail/send');
    return sendgridPayload(options);
  });

  assert.deepEqual(calls.map((body) => body.personalizations[0].to[0].email), recipients);
  assert.ok(calls.every((body) => body.from.email === sender));
  assert.ok(calls.every((body) => body.subject === 'New Service Request — Synthetic inspection (10 Example Lane, Test City, PA 19000)'));
  assert.ok(calls.every((body) => body.content[0].type === 'text/plain'));
  assert.ok(calls.every((body) => body.content[0].value ===
    'New Service Request\nName: Synthetic Contact\nEmail: synthetic-customer@example.test\nPhone: 555-0100\nService: Synthetic inspection\nMessage: Synthetic-only request'));
  assert.ok(calls.every((body) => body.content[1].type === 'text/html'));
});

test('SMTP2GO selection keeps the existing sender, recipients and message, with no Reply-To', async () => {
  process.env.SENDGRID_API_KEY = syntheticKey;
  process.env.SMTP2GO_API_KEY = syntheticKey;
  let responseFor: 'sendgrid' | 'smtp2go' = 'sendgrid';
  const fetchMock = mock.method(
    globalThis,
    'fetch',
    async () => responseFor === 'sendgrid'
      ? new Response(null, { status: 202 })
      : Response.json({ data: { failed: 0, failures: [] } }),
  );

  await sendContactFormNotification(formData);
  const sendgridBodies = fetchMock.mock.calls.slice(0, recipients.length).map((call) =>
    sendgridPayload(call.arguments[1] as RequestInit),
  );
  responseFor = 'smtp2go';
  process.env.APS_FORM_NOTIFICATION_PROVIDER = 'smtp2go';
  const result = await sendPublicServiceRequestNotification(formData);

  assert.deepEqual(result, { provider: 'smtp2go', attempted: 3, accepted: 3, failed: 0 });
  assert.equal(fetchMock.mock.callCount(), recipients.length * 2);

  const calls = fetchMock.mock.calls.slice(recipients.length).map((call) => {
    const [url, options] = call.arguments as unknown as [string, RequestInit];
    assert.equal(url, 'https://api.smtp2go.com/v3/email/send');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    const headers = new Headers(options.headers);
    assert.equal(headers.get('content-type'), 'application/json');
    assert.ok(headers.has('x-smtp2go-api-key'));
    return smtp2goPayload(options);
  });

  assert.deepEqual(calls.map((body) => body.to), recipients.map((recipient) => [recipient]));
  assert.ok(calls.every((body) => body.sender === sender));
  assert.ok(calls.every((body) => body.subject === 'New Service Request — Synthetic inspection (10 Example Lane, Test City, PA 19000)'));
  assert.deepEqual(
    calls.map((body) => ({
      sender: body.sender,
      to: body.to,
      subject: body.subject,
      text_body: body.text_body,
      html_body: body.html_body,
    })),
    sendgridBodies.map((body) => ({
      sender: body.from.email,
      to: body.personalizations[0].to.map((recipient) => recipient.email),
      subject: body.subject,
      text_body: body.content[0].value,
      html_body: body.content[1].value,
    })),
  );
  assert.ok(calls.every((body) => body.reply_to === undefined && body.custom_headers === undefined));
});

test('HTTP 200 with rejected recipients is counted as failure without retry or SendGrid fallback', async () => {
  process.env.APS_FORM_NOTIFICATION_PROVIDER = 'smtp2go';
  process.env.SMTP2GO_API_KEY = syntheticKey;
  process.env.SENDGRID_API_KEY = syntheticKey;
  let requestCount = 0;
  const fetchMock = mock.method(globalThis, 'fetch', async () => {
    requestCount += 1;
    return Response.json({
      data: {
        failed: requestCount === 2 ? 1 : 0,
        failures: requestCount === 2 ? [{ error: 'synthetic rejection' }] : [],
      },
    });
  });
  const errorLog = mock.method(console, 'error', () => {});

  const result = await sendPublicServiceRequestNotification(formData);

  assert.deepEqual(result, { provider: 'smtp2go', attempted: 3, accepted: 2, failed: 1 });
  assert.equal(fetchMock.mock.callCount(), recipients.length);
  assert.ok(fetchMock.mock.calls.every((call) =>
    call.arguments[0] === 'https://api.smtp2go.com/v3/email/send',
  ));
  assert.equal(errorLog.mock.callCount(), 1);
  assert.ok(JSON.stringify(errorLog.mock.calls[0].arguments).includes('provider_rejected_recipient'));
});

test('an SMTP2GO HTTP error never falls back to SendGrid or exposes provider details', async () => {
  process.env.APS_FORM_NOTIFICATION_PROVIDER = 'smtp2go';
  process.env.SMTP2GO_API_KEY = syntheticKey;
  process.env.SENDGRID_API_KEY = syntheticKey;
  const fetchMock = mock.method(
    globalThis,
    'fetch',
    async () => new Response('synthetic private provider body', { status: 401 }),
  );
  const errorLog = mock.method(console, 'error', () => {});

  const result = await sendPublicServiceRequestNotification(formData);

  assert.deepEqual(result, { provider: 'smtp2go', attempted: 3, accepted: 0, failed: 3 });
  assert.equal(fetchMock.mock.callCount(), recipients.length);
  assert.ok(fetchMock.mock.calls.every((call) =>
    call.arguments[0] === 'https://api.smtp2go.com/v3/email/send',
  ));
  assert.ok(errorLog.mock.calls.every((call) =>
    !JSON.stringify(call.arguments).includes('synthetic private provider body'),
  ));
  assert.ok(errorLog.mock.calls.every((call) =>
    !JSON.stringify(call.arguments).includes(syntheticKey),
  ));
  assert.ok(JSON.stringify(errorLog.mock.calls[0].arguments).includes('http_401'));
});

test('missing SMTP2GO configuration does not fall back to SendGrid', async () => {
  process.env.APS_FORM_NOTIFICATION_PROVIDER = 'smtp2go';
  process.env.SENDGRID_API_KEY = syntheticKey;
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }));
  const errorLog = mock.method(console, 'error', () => {});

  const result = await sendPublicServiceRequestNotification(formData);

  assert.deepEqual(result, { provider: 'smtp2go', attempted: 3, accepted: 0, failed: 3 });
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.ok(JSON.stringify(errorLog.mock.calls[0].arguments).includes('missing_api_key'));
});

test('portal and appointment helper remains on SendGrid even when the public form selects SMTP2GO', async () => {
  process.env.APS_FORM_NOTIFICATION_PROVIDER = 'smtp2go';
  process.env.SMTP2GO_API_KEY = syntheticKey;
  process.env.SENDGRID_API_KEY = syntheticKey;
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }));

  await sendContactFormNotification(formData);

  assert.equal(fetchMock.mock.callCount(), recipients.length);
  assert.ok(fetchMock.mock.calls.every((call) =>
    call.arguments[0] === 'https://api.sendgrid.com/v3/mail/send',
  ));
  const calls = fetchMock.mock.calls.map((call) =>
    sendgridPayload(call.arguments[1] as RequestInit),
  );
  assert.deepEqual(calls.map((body) => body.personalizations[0].to[0].email), recipients);
  assert.ok(calls.every((body) => body.from.email === sender));
});
