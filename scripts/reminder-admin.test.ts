import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isCalendarDate,
  normalizeReminderSettings,
  normalizeReviewSettings,
  parseDeliveryLogQuery,
  reminderSettingRows,
  reviewSettingRows,
} from '../src/lib/reminder-admin';
import {
  DEFAULT_REMINDER_SETTINGS,
  DEFAULT_REVIEW_SETTINGS,
  explainReminderChannels,
  parseReminderSettings,
  parseReviewSettings,
  planReminderChannels,
} from '../src/lib/reminder-rules';

// ---------------------------------------------------------------------------
// Reminder settings
// ---------------------------------------------------------------------------

test('an empty reminder form resolves to the shipped defaults', () => {
  const result = normalizeReminderSettings({});
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.value, DEFAULT_REMINDER_SETTINGS);
});

test('reminder settings survive the round trip through system_settings rows', () => {
  const submitted = {
    ...DEFAULT_REMINDER_SETTINGS,
    reminders_enabled: false,
    reminder_sms_enabled: false,
    reminder_24h_enabled: false,
    reminder_time_hour: 9,
    reminder_timezone: 'America/Chicago',
  };
  const normalized = normalizeReminderSettings(submitted);
  assert.equal(normalized.ok, true);
  if (!normalized.ok) return;

  const rows = reminderSettingRows(normalized.value);
  assert.equal(rows.length, 10);
  assert.deepEqual(parseReminderSettings(rows), normalized.value);
});

test('reminder settings accept form strings for booleans and numbers', () => {
  const result = normalizeReminderSettings({
    reminders_enabled: 'false',
    reminder_email_enabled: 'YES',
    reminder_time_hour: '7',
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.reminders_enabled, false);
  assert.equal(result.value.reminder_email_enabled, true);
  assert.equal(result.value.reminder_time_hour, 7);
});

test('an impossible send hour is refused instead of silently replaced', () => {
  const result = normalizeReminderSettings({ reminder_time_hour: 24 });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.errors.join(' '), /Day-before send hour/);
});

test('a fractional or negative hour is refused', () => {
  assert.equal(normalizeReminderSettings({ reminder_time_hour: 4.5 }).ok, false);
  assert.equal(normalizeReminderSettings({ reminder_time_hour: -1 }).ok, false);
  assert.equal(normalizeReminderSettings({ reminder_time_hour: '4pm' }).ok, false);
});

test('an unknown time zone is refused and a real one is kept', () => {
  assert.equal(normalizeReminderSettings({ reminder_timezone: 'Mars/Olympus' }).ok, false);
  const kept = normalizeReminderSettings({ reminder_timezone: ' America/Denver ' });
  assert.equal(kept.ok, true);
  if (!kept.ok) return;
  assert.equal(kept.value.reminder_timezone, 'America/Denver');
});

test('a non-boolean toggle is refused', () => {
  const result = normalizeReminderSettings({ reminders_enabled: 'sometimes' });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.errors.join(' '), /must be true or false/);
});

test('every invalid field is reported in one response', () => {
  const result = normalizeReminderSettings({ reminder_time_hour: 30, reminders_enabled: 'nope' });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errors.length, 2);
});

// ---------------------------------------------------------------------------
// Review settings
// ---------------------------------------------------------------------------

test('an empty review form resolves to the shipped defaults', () => {
  const result = normalizeReviewSettings({});
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.value, DEFAULT_REVIEW_SETTINGS);
});

test('review settings survive the round trip through system_settings rows', () => {
  const submitted = {
    ...DEFAULT_REVIEW_SETTINGS,
    enabled: false,
    delayHours: 6,
    cooldownDays: 45,
    maxPerYear: 3,
    googleReviewLink: 'https://g.page/r/example/review',
    facebookReviewLink: 'https://facebook.com/example/reviews',
    customMessage: 'Thanks for choosing Absolute.',
  };
  const normalized = normalizeReviewSettings(submitted);
  assert.equal(normalized.ok, true);
  if (!normalized.ok) return;

  assert.deepEqual(parseReviewSettings(reviewSettingRows(normalized.value)), normalized.value);
});

test('an empty Facebook link clears the field instead of storing a blank URL', () => {
  const result = normalizeReviewSettings({ review_facebook_link: '   ' });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.facebookReviewLink, null);
});

test('an empty Google link is refused because every review email needs one', () => {
  const result = normalizeReviewSettings({ review_google_link: '' });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.errors.join(' '), /required/);
});

test('a review link that is not http or https is refused', () => {
  const result = normalizeReviewSettings({ review_google_link: 'g.page/example' });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.errors.join(' '), /http/);
});

test('review delays, cooldowns and the yearly cap are range checked', () => {
  assert.equal(normalizeReviewSettings({ review_delay_hours: 24 * 30 + 1 }).ok, false);
  assert.equal(normalizeReviewSettings({ review_cooldown_days: 3651 }).ok, false);
  assert.equal(normalizeReviewSettings({ review_max_per_year: 101 }).ok, false);
  assert.equal(normalizeReviewSettings({ review_max_per_year: 0 }).ok, true);
});

test('a custom message over 500 characters is refused and whitespace is trimmed', () => {
  assert.equal(
    normalizeReviewSettings({ review_custom_message: 'x'.repeat(501) }).ok,
    false,
  );
  const trimmed = normalizeReviewSettings({ review_custom_message: '  Great service.  ' });
  assert.equal(trimmed.ok, true);
  if (!trimmed.ok) return;
  assert.equal(trimmed.value.customMessage, 'Great service.');
});

test('a blank custom message saves as null', () => {
  const result = normalizeReviewSettings({ review_custom_message: '   ' });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.customMessage, null);
});

// ---------------------------------------------------------------------------
// Charter decisions used by the admin send-now screen
// ---------------------------------------------------------------------------

test('channel explanations agree with the send list', () => {
  const input = {
    email: 'customer@example.com',
    phone: '4846432225',
    emailEnabled: true,
    smsEnabled: true,
    smsConfigured: false,
    emailOptOut: false,
    smsOptOut: false,
    emailAlreadyLogged: true,
    smsAlreadyLogged: false,
  };
  const decisions = explainReminderChannels(input);
  assert.deepEqual(
    decisions.map((decision) => [decision.channel, decision.allowed, decision.code]),
    [
      ['email', false, 'already_sent'],
      ['sms', false, 'not_configured'],
    ],
  );
  assert.deepEqual(planReminderChannels(input), []);
});

test('a manual send limited to one channel only explains that channel', () => {
  const decisions = explainReminderChannels({
    email: '',
    phone: '4846432225',
    emailEnabled: true,
    smsEnabled: true,
    smsConfigured: true,
    emailOptOut: false,
    smsOptOut: false,
    emailAlreadyLogged: false,
    smsAlreadyLogged: false,
    only: ['sms'],
  });
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].channel, 'sms');
  assert.equal(decisions[0].allowed, true);
});

test('an opt-out is reported as opted out, never as an ordinary skip', () => {
  const decisions = explainReminderChannels({
    email: 'customer@example.com',
    phone: '',
    emailEnabled: true,
    smsEnabled: false,
    smsConfigured: true,
    emailOptOut: true,
    smsOptOut: false,
    emailAlreadyLogged: false,
    smsAlreadyLogged: false,
  });
  assert.equal(decisions[0].code, 'opted_out');
});

// ---------------------------------------------------------------------------
// Delivery log query
// ---------------------------------------------------------------------------

test('the log query defaults to the first page of reminders', () => {
  const result = parseDeliveryLogQuery(new URLSearchParams(''));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.kind, 'reminder');
  assert.equal(result.value.page, 1);
  assert.equal(result.value.pageSize, 25);
  assert.equal(result.value.offset, 0);
  assert.equal(result.value.status, 'all');
  assert.equal(result.value.dateFrom, null);
});

test('the log query reads review filters and computes the offset', () => {
  const result = parseDeliveryLogQuery(
    new URLSearchParams('kind=review&status=skipped&page=3&pageSize=10&search=smith'),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.kind, 'review');
  assert.equal(result.value.status, 'skipped');
  assert.equal(result.value.offset, 20);
  assert.equal(result.value.search, 'smith');
});

test('a reminder status that only exists for reviews is refused', () => {
  const result = parseDeliveryLogQuery(new URLSearchParams('kind=reminder&status=pending'));
  assert.equal(result.ok, false);
});

test('an unknown log kind is refused', () => {
  assert.equal(parseDeliveryLogQuery(new URLSearchParams('kind=everything')).ok, false);
});

test('page and page size must be whole positive numbers', () => {
  assert.equal(parseDeliveryLogQuery(new URLSearchParams('page=0')).ok, false);
  assert.equal(parseDeliveryLogQuery(new URLSearchParams('page=abc')).ok, false);
  assert.equal(parseDeliveryLogQuery(new URLSearchParams('pageSize=0')).ok, false);
});

test('page size is capped at 100', () => {
  const result = parseDeliveryLogQuery(new URLSearchParams('pageSize=5000'));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.pageSize, 100);
});

test('dates must be real calendar days', () => {
  assert.equal(isCalendarDate('2026-02-28'), true);
  assert.equal(isCalendarDate('2026-02-30'), false);
  assert.equal(isCalendarDate('2026-13-01'), false);
  assert.equal(isCalendarDate('16-02-2026'), false);
  assert.equal(parseDeliveryLogQuery(new URLSearchParams('from=2026-02-30')).ok, false);
});

test('a reversed date range is refused', () => {
  const result = parseDeliveryLogQuery(new URLSearchParams('from=2026-05-02&to=2026-05-01'));
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.errors.join(' '), /on or before/);
});

test('an invalid channel or reminder type is refused', () => {
  assert.equal(parseDeliveryLogQuery(new URLSearchParams('channel=carrier-pigeon')).ok, false);
  assert.equal(parseDeliveryLogQuery(new URLSearchParams('type=later')).ok, false);
});
