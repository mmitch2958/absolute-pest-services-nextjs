interface Smtp2goMessage {
  sender: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

interface Smtp2goSendResponse {
  failed?: unknown;
  failures?: unknown;
  data?: {
    failed?: unknown;
    failures?: unknown;
  };
}

const SMTP2GO_SEND_URL = 'https://api.smtp2go.com/v3/email/send';

export async function sendSmtp2goMail(message: Smtp2goMessage): Promise<void> {
  const apiKey = process.env.SMTP2GO_API_KEY;
  if (!apiKey) throw new Error('SMTP2GO_API_KEY is not configured');

  const response = await fetch(SMTP2GO_SEND_URL, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
    headers: {
      'X-Smtp2go-Api-Key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: message.sender,
      to: [message.to],
      subject: message.subject,
      text_body: message.text,
      html_body: message.html,
    }),
  });

  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`SMTP2GO rejected email (HTTP ${response.status})`);
  }

  let payload: Smtp2goSendResponse;
  try {
    payload = await response.json() as Smtp2goSendResponse;
  } catch {
    throw new Error('SMTP2GO returned an invalid response');
  }

  const result = payload.data ?? payload;
  const failed = result.failed;
  const failures = result.failures;

  if (!Number.isSafeInteger(failed) || (failed as number) < 0 || !Array.isArray(failures)) {
    throw new Error('SMTP2GO returned an unrecognized response');
  }

  const failedCount = failed as number;
  if (failedCount > 0 || failures.length > 0) {
    throw new Error(
      `SMTP2GO accepted HTTP 200 but reported ${Math.max(failedCount, failures.length)} failed recipient(s)`,
    );
  }
}
