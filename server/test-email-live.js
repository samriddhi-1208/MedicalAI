/**
 * MedGuardian AI — LIVE SMTP check (manual, opt-in).
 *
 * Sends ONE clearly-labelled test email to SMTP_TEST_RECIPIENT using the real SMTP settings in server/.env.
 * It never contacts patients or emergency contacts.
 *
 *   npm run test:email:live
 *
 * Required in server/.env:  SMTP_USER, SMTP_PASS (Gmail App Password), SMTP_TEST_RECIPIENT
 *
 * IMPORTANT: "accepted by the SMTP server" is NOT proof of inbox delivery. Only the person reading the
 * test inbox can confirm arrival; this script prints the subject to look for.
 */

require('dotenv').config();
process.env.NODE_ENV = process.env.NODE_ENV === 'production' ? 'production' : 'development';
delete process.env.SMTP_MOCK_MODE;

const emailService = require('./src/services/emailService');

(async () => {
  const recipient = (process.env.SMTP_TEST_RECIPIENT || '').trim();
  if (!recipient) {
    console.error('SMTP_TEST_RECIPIENT is not set. Refusing to send (no live test without an explicit test inbox).');
    process.exit(2);
  }

  const verification = await emailService.verifyTransporter();
  console.log(`SMTP verify -> mode=${verification.mode} ok=${verification.ok} code=${verification.code || 'none'}`);
  console.log(verification.message);
  if (!verification.ok) process.exit(1);

  const tag = `MG-LIVE-${Date.now().toString(36).toUpperCase()}`;
  const result = await emailService.sendEmail({
    to: recipient,
    subject: `[MedGuardian AI] SMTP live test ${tag}`,
    text: `This is a MedGuardian AI SMTP live test (${tag}). No action is required.`,
    html: `<p>This is a MedGuardian AI SMTP live test (<strong>${tag}</strong>). No action is required.</p>`
  });

  if (result.sent) {
    console.log(`Message ACCEPTED by the SMTP server for ${emailService.maskEmail(recipient)}.`);
    console.log(`Now check that inbox (and spam) for subject: "[MedGuardian AI] SMTP live test ${tag}". Inbox arrival is NOT confirmed until you see it.`);
    process.exit(0);
  }
  console.error(`Send FAILED: ${result.code || 'UNKNOWN'} — ${result.error || 'no detail'}`);
  process.exit(1);
})();
