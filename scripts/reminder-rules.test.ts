import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_REMINDER_SETTINGS,
  DEFAULT_REVIEW_SETTINGS,
  classifyReminderWindow,
  evaluateReviewRequest,
  parseReminderSettings,
  parseReviewSettings,
  planReminderChannels,
  reminderJobEnabled,
  settingsLookup,
  unsubscribeUrlFor,
} from '../src/lib/reminder-rules.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// 2026-11-16 16:00 ET (EST = UTC-5) => 21:00 UTC
const NOW = new Date('2026-11-16T21:00:00.000Z');

test('a next-morning appointment is a 24h reminder', () => {
  const appointment = new Date('2026-11-17T15:00:00.000Z'); // 10:00 ET tomorrow
  assert.equal(classifyReminderWindow(appointment, NOW), '24h');
});

test('an appointment later today is a same-day reminder', () => {
  const appointment = new Date('2026-11-16T23:30:00.000Z'); // 18:30 ET today
  assert.equal(classifyReminderWindow(appointment, NOW), 'same_day');
});

test('past and far-future appointments get no reminder', () => {
  assert.equal(classifyReminderWindow(new Date('2026-11-16T18:00:00.000Z'), NOW), null);
  assert.equal(classifyReminderWindow(new Date(NOW.getTime() + 3 * DAY), NOW), null);
});

test('reminder settings default when the table has no rows', () => {
  assert.deepEqual(parseReminderSettings([]), DEFAULT_REMINDER_SETTINGS);
});

test('reminder settings are read from the key/value table', () => {
  const settings = parseReminderSettings([
    { key: 'reminders_enabled', value: 'true' },
    { key: 'reminder_24h_enabled', value: 'false' },
    { key: 'reminder_email_enabled', value: '0' },
    { key: 'reminder_time_hour', value: '15' },
    { key: 'reminder_timezone', value: 'America/New_York' },
  ]);
  assert.equal(settings.reminders_enabled, true);
  assert.equal(settings.reminder_24h_enabled, false);
  assert.equal(settings.reminder_email_enabled, false);
  assert.equal(settings.reminder_time_hour, 15);
});

test('the legacy singular reminder_enabled key is accepted and bad values fall back', () => {
  const settings = parseReminderSettings([
    { key: 'reminder_enabled', value: 'false' },
    { key: 'reminder_time_hour', value: '99' },
  ]);
  assert.equal(settings.reminders_enabled, false);
  assert.equal(settings.reminder_time_hour, DEFAULT_REMINDER_SETTINGS.reminder_time_hour);
});

test('the global switch disables both reminder jobs', () => {
  const settings = { ...DEFAULT_REMINDER_SETTINGS, reminders_enabled: false };
  assert.equal(reminderJobEnabled(settings, '24h'), false);
  assert.equal(reminderJobEnabled(settings, 'same_day'), false);
});

test('channel planning sends email and SMS when both are usable', () => {
  const channels = planReminderChannels({
    email: 'customer@example.com',
    phone: '2155550100',
    emailEnabled: true,
    smsEnabled: true,
    smsConfigured: true,
    emailOptOut: false,
    smsOptOut: false,
    emailAlreadyLogged: false,
    smsAlreadyLogged: false,
  });
  assert.deepEqual(channels, ['email', 'sms']);
});

test('channel planning suppresses opted-out, unconfigured and already-logged channels', () => {
  assert.deepEqual(
    planReminderChannels({
      email: 'customer@example.com',
      phone: '2155550100',
      emailEnabled: true,
      smsEnabled: true,
      smsConfigured: true,
      emailOptOut: true,
      smsOptOut: false,
      emailAlreadyLogged: false,
      smsAlreadyLogged: false,
    }),
    ['sms'],
  );

  assert.deepEqual(
    planReminderChannels({
      email: '',
      phone: '2155550100',
      emailEnabled: true,
      smsEnabled: true,
      smsConfigured: false,
      emailOptOut: false,
      smsOptOut: false,
      emailAlreadyLogged: false,
      smsAlreadyLogged: false,
    }),
    [],
  );

  assert.deepEqual(
    planReminderChannels({
      email: 'customer@example.com',
      phone: '2155550100',
      emailEnabled: true,
      smsEnabled: true,
      smsConfigured: true,
      emailOptOut: false,
      smsOptOut: false,
      emailAlreadyLogged: true,
      smsAlreadyLogged: true,
    }),
    [],
  );
});

test('review settings default and parse legacy review keys', () => {
  assert.deepEqual(parseReviewSettings([]), DEFAULT_REVIEW_SETTINGS);

  const settings = parseReviewSettings([
    { key: 'review_enabled', value: 'true' },
    { key: 'review_delay_hours', value: '48' },
    { key: 'review_cooldown_days', value: '45' },
    { key: 'review_custom_message', value: 'Thanks for choosing us.' },
  ]);
  assert.equal(settings.delayHours, 48);
  assert.equal(settings.cooldownDays, 45);
  assert.equal(settings.customMessage, 'Thanks for choosing us.');
  assert.equal(settings.googleReviewLink, DEFAULT_REVIEW_SETTINGS.googleReviewLink);
});

test('review request waits until the configured delay has elapsed', () => {
  const result = evaluateReviewRequest({
    settings: { ...DEFAULT_REVIEW_SETTINGS, delayHours: 24 },
    completedAt: new Date(NOW.getTime() - 2 * HOUR),
    now: NOW,
    lastSentAt: null,
    sentThisYear: 0,
  });
  assert.equal(result.decision, 'wait');
  assert.equal(result.scheduledAt?.getTime(), NOW.getTime() + 22 * HOUR);
});

test('review request sends once the delay has elapsed', () => {
  const result = evaluateReviewRequest({
    settings: { ...DEFAULT_REVIEW_SETTINGS, delayHours: 24 },
    completedAt: new Date(NOW.getTime() - 30 * HOUR),
    now: NOW,
    lastSentAt: null,
    sentThisYear: 2,
  });
  assert.equal(result.decision, 'send');
});

test('review request respects the cooldown, the yearly cap and the off switch', () => {
  const base = {
    settings: DEFAULT_REVIEW_SETTINGS,
    completedAt: new Date(NOW.getTime() - 30 * HOUR),
    now: NOW,
    lastSentAt: new Date(NOW.getTime() - 10 * DAY),
    sentThisYear: 1,
  };
  assert.equal(evaluateReviewRequest(base).decision, 'skip');
  assert.match(evaluateReviewRequest(base).reason, /cooldown/);

  const capped = evaluateReviewRequest({ ...base, lastSentAt: null, sentThisYear: 6 });
  assert.equal(capped.decision, 'skip');
  assert.match(capped.reason, /yearly cap/);

  const disabled = evaluateReviewRequest({
    ...base,
    settings: { ...DEFAULT_REVIEW_SETTINGS, enabled: false },
    lastSentAt: null,
  });
  assert.equal(disabled.decision, 'skip');

  const missingDate = evaluateReviewRequest({ ...base, lastSentAt: null, completedAt: null });
  assert.equal(missingDate.decision, 'skip');
});

test('settings lookup ignores incomplete rows', () => {
  const map = settingsLookup([
    { key: 'a', value: '1' },
    // Deliberately malformed input from an unexpected driver row.
    { key: undefined as unknown as string, value: '2' },
  ]);
  assert.equal(map.get('a'), '1');
  assert.equal(map.size, 1);
});

test('unsubscribe URLs are absolute and encoded', () => {
  assert.equal(
    unsubscribeUrlFor('abc.def', 'https://example.com/'),
    'https://example.com/api/reminders/unsubscribe?token=abc.def',
  );
  assert.equal(unsubscribeUrlFor(null), null);
  assert.equal(
    unsubscribeUrlFor('a b', 'https://example.com'),
    'https://example.com/api/reminders/unsubscribe?token=a%20b',
  );
});
