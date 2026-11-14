interface SendGridMessage {
  from: string;
  to: string;
  cc?: string[];
  subject: string;
  text: string;
  html: string;
}

// Use SendGrid's Mail Send API directly: the SDK pulls in deepmerge, which
// has an unpatched prototype-poisoning advisory (GHSA-gcqx-w48m-w2h4).
export async function sendGridMail(message: SendGridMessage): Promise<void> {
  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) throw new Error('Email service not configured');

  const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      personalizations: [{
        to: [{ email: message.to }],
        ...(message.cc?.length
          ? { cc: message.cc.map((email) => ({ email })) }
          : {}),
      }],
      from: { email: message.from },
      subject: message.subject,
      content: [
        { type: 'text/plain', value: message.text },
        { type: 'text/html', value: message.html },
      ],
    }),
  });

  // Mail Send returns 202 once SendGrid accepts the message. Do not report
  // successful delivery for authentication, validation, or upstream failures.
  if (response.status !== 202) {
    // Avoid logging provider bodies, which may contain message or recipient data.
    await response.body?.cancel();
    throw new Error(`SendGrid rejected email (HTTP ${response.status})`);
  }
  await response.body?.cancel();
}
