import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSMSConfigured } from '../src/lib/sms';

const twilioConfiguration = {
  TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  TWILIO_AUTH_TOKEN: 'test-only-not-a-credential',
  TWILIO_PHONE_NUMBER: '+15550100000',
};

test('SMS remains disabled without explicit opt-in, even with provider settings', () => {
  assert.equal(isSMSConfigured(twilioConfiguration), false);
  assert.equal(isSMSConfigured({ ...twilioConfiguration, APS_SMS_ENABLED: 'false' }), false);
  assert.equal(isSMSConfigured({ ...twilioConfiguration, APS_SMS_ENABLED: 'TRUE' }), false);
});

test('SMS requires the explicit enable flag and all Twilio settings', () => {
  assert.equal(isSMSConfigured({ APS_SMS_ENABLED: 'true' }), false);
  assert.equal(
    isSMSConfigured({ ...twilioConfiguration, APS_SMS_ENABLED: 'true' }),
    true,
  );
});
