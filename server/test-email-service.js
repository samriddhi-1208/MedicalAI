/**
 * MedGuardian AI — Email Service Verification Suite
 *
 * Offline tests: Nodemailer's transport is STUBBED, so this suite never opens an SMTP connection and
 * never sends a real email. It proves our handling (mock vs real vs failure, sanitization, gating),
 * NOT that Gmail delivers mail. Real delivery must be confirmed with `npm run test:email:live`.
 */

process.env.NODE_ENV = 'test';
delete process.env.SMTP_MOCK_MODE;
delete process.env.EMAIL_TEST_MODE;
delete process.env.SMTP_TEST_RECIPIENT;
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';

const http = require('http');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const app = require('./src/app');
const config = require('./src/config');
const emailService = require('./src/services/emailService');
const sosAlertService = require('./src/services/sosAlertService');

let passed = 0;
let failed = 0;
const assert = (cond, msg) => {
  if (cond) { console.log(`✅ PASS: ${msg}`); passed++; }
  else { console.error(`❌ FAIL: ${msg}`); failed++; }
};

// ---- helpers -------------------------------------------------------------------------------------------------
let passCounter = 0;
const useRealCreds = () => {
  // A distinct password per call invalidates the transporter cache.
  process.env.SMTP_USER = 'sender@example.com';
  process.env.SMTP_PASS = `super-secret-app-pass-${++passCounter}`;
};
const clearCreds = () => { process.env.SMTP_USER = ''; process.env.SMTP_PASS = ''; };

let lastMail = null;
let stubBehavior = 'ok';
nodemailer.createTransport = () => ({
  sendMail: async (mail) => {
    lastMail = mail;
    if (stubBehavior === 'eauth') throw Object.assign(new Error('Invalid login: 535 secret-detail user@example.com'), { code: 'EAUTH', responseCode: 535 });
    if (stubBehavior === 'econn') throw Object.assign(new Error('connect ECONNREFUSED 1.2.3.4:587'), { code: 'ECONNECTION' });
    if (stubBehavior === 'rejected') return { accepted: [], rejected: [mail.to], messageId: 'x' };
    return { accepted: [mail.to], rejected: [], messageId: '<stub-id@test>' };
  },
  verify: async () => {
    if (stubBehavior === 'eauth') throw Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 });
    if (stubBehavior === 'econn') throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' });
    return true;
  }
});

const captureLogs = async (fn) => {
  const out = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  console.log = (...a) => out.push(a.join(' '));
  console.warn = (...a) => out.push(a.join(' '));
  console.error = (...a) => out.push(a.join(' '));
  try { await fn(); } finally { Object.assign(console, orig); }
  return out.join('\n');
};

const withEnv = async (env, fn) => {
  const prev = {};
  for (const k of Object.keys(env)) { prev[k] = process.env[k]; process.env[k] = env[k]; }
  try { return await fn(); }
  finally { for (const k of Object.keys(env)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } }
};

const msg = { to: 'patient@example.com', subject: 'Hello', text: 'Body', html: '<p>Body</p>' };

// ---- tests ---------------------------------------------------------------------------------------------------
async function testDeliveryModes() {
  console.log('\n--- 1. Mock vs real vs unconfigured ---');
  clearCreds();
  let r = await emailService.sendEmail(msg);
  assert(r.mock === true && r.sent === false, 'Dev with no SMTP credentials -> mock, sent=false (never reported as delivered)');
  assert(r.success === true && r.mockReason === 'SMTP_NOT_CONFIGURED', 'Mock result is flagged with its reason');

  r = await withEnv({ NODE_ENV: 'production' }, () => emailService.sendEmail(msg));
  assert(r.success === false && r.sent === false && r.mock === false && r.code === 'SMTP_NOT_CONFIGURED', 'Production with no SMTP credentials -> hard error, no silent mock');

  r = await withEnv({ NODE_ENV: 'production', SMTP_MOCK_MODE: 'true' }, () => emailService.sendEmail(msg));
  assert(r.success === false && r.mock === false, 'SMTP_MOCK_MODE is ignored in production');

  process.env.SMTP_USER = 'alerts@medguardian.ai'; process.env.SMTP_PASS = 'demo_app_password';
  r = await emailService.sendEmail(msg);
  assert(r.mock === true && r.sent === false, 'Placeholder password (demo_app_password) is treated as unconfigured');

  useRealCreds(); stubBehavior = 'ok';
  r = await emailService.sendEmail(msg);
  assert(r.success === true && r.sent === true && r.mock === false && r.messageId, 'Real mode + SMTP accepts -> sent=true, mock=false');

  r = await withEnv({ SMTP_MOCK_MODE: 'true' }, () => emailService.sendEmail(msg));
  assert(r.mock === true && r.sent === false, 'Explicit SMTP_MOCK_MODE=true wins over configured credentials in non-production');

  useRealCreds();
  r = await emailService.sendEmail({ ...msg, to: 'not-an-email' });
  assert(r.success === false && r.code === 'EMAIL_INVALID_RECIPIENT', 'Invalid recipient address is rejected');
}

async function testErrorsAndSecrets() {
  console.log('\n--- 2. Error handling & secret hygiene ---');
  useRealCreds();
  const secret = process.env.SMTP_PASS;

  stubBehavior = 'eauth';
  let r;
  let logs = await captureLogs(async () => { r = await emailService.sendEmail(msg); });
  assert(r.success === false && r.sent === false && r.code === 'SMTP_AUTH_FAILED', 'Invalid credentials -> SMTP_AUTH_FAILED (not swallowed, not success)');
  assert(!JSON.stringify(r).includes('secret-detail') && !JSON.stringify(r).includes('user@example.com'), 'Raw SMTP error text is not returned to callers');
  assert(!logs.includes(secret) && !logs.includes('secret-detail'), 'SMTP password / raw error detail never logged');
  assert(!logs.includes('patient@example.com'), 'Recipient address is masked in logs');

  stubBehavior = 'econn';
  r = await emailService.sendEmail(msg);
  assert(r.success === false && r.code === 'SMTP_CONNECTION_FAILED', 'Connection failure -> SMTP_CONNECTION_FAILED');

  stubBehavior = 'rejected';
  r = await emailService.sendEmail(msg);
  assert(r.success === false && r.sent === false && r.code === 'SMTP_RECIPIENT_REJECTED', 'No accepted recipients -> failure, not success');

  stubBehavior = 'ok';
  logs = await captureLogs(async () => { await emailService.sendEmail(msg); });
  assert(!logs.includes(secret), 'Password absent from logs on successful send');
}

async function testVerify() {
  console.log('\n--- 3. transporter.verify() ---');
  clearCreds();
  let r = await emailService.verifyTransporter();
  assert(r.mode === 'mock' && r.ok === false && r.verified === false, 'Mock mode: verify does not pretend to connect');

  r = await withEnv({ NODE_ENV: 'production' }, () => emailService.verifyTransporter());
  assert(r.ok === false && r.code === 'SMTP_NOT_CONFIGURED' && r.configured === false, 'Missing credentials detected');

  useRealCreds(); stubBehavior = 'ok';
  r = await emailService.verifyTransporter();
  assert(r.ok === true && r.verified === true && r.mode === 'real', 'Valid SMTP -> ok');

  useRealCreds(); stubBehavior = 'eauth';
  r = await emailService.verifyTransporter();
  assert(r.ok === false && r.code === 'SMTP_AUTH_FAILED', 'Invalid credentials detected');

  useRealCreds(); stubBehavior = 'econn';
  r = await emailService.verifyTransporter();
  assert(r.ok === false && r.code === 'SMTP_CONNECTION_FAILED', 'Connection failure detected');
  stubBehavior = 'ok';
}

async function testOtpGating() {
  console.log('\n--- 4. OTP exposure gating ---');
  clearCreds();
  await emailService.sendOtpEmail('patient@example.com', '123987', 'Priya');
  assert(emailService.__lastDispatchedOtp === '123987', 'NODE_ENV=test: OTP capture hook available to the test suite');

  await withEnv({ NODE_ENV: 'development' }, async () => {
    assert(emailService.__lastDispatchedOtp === null, 'NODE_ENV=development: __lastDispatchedOtp is hidden');
  });
  await withEnv({ NODE_ENV: 'production' }, async () => {
    assert(emailService.__lastDispatchedOtp === null, 'NODE_ENV=production: __lastDispatchedOtp is hidden');
    const before = emailService.__lastDispatchedOtp;
    await emailService.sendOtpEmail('patient@example.com', '555444', 'Priya').catch(() => {});
    assert(before === null && emailService.__lastDispatchedOtp === null, 'Production never records OTPs');
  });

  useRealCreds(); stubBehavior = 'ok';
  const logs = await captureLogs(async () => { await emailService.sendOtpEmail('patient@example.com', '246810', 'Priya'); });
  assert(!logs.includes('246810'), 'OTP value is never written to logs');
  assert(lastMail.text.includes('246810'), 'OTP is delivered inside the email itself');

  await emailService.sendOtpEmail('patient@example.com', '111222', '<script>alert(1)</script>');
  assert(!lastMail.html.includes('<script>'), 'Recipient name is HTML-escaped in the OTP email');
}

async function testTestModeRedirect() {
  console.log('\n--- 5. SMTP_TEST_RECIPIENT only in explicit test mode ---');
  useRealCreds(); stubBehavior = 'ok';
  await withEnv({ SMTP_TEST_RECIPIENT: 'qa@example.com' }, async () => {
    await emailService.sendEmail(msg);
    assert(lastMail.to === 'patient@example.com', 'SMTP_TEST_RECIPIENT alone does NOT redirect');
  });
  await withEnv({ SMTP_TEST_RECIPIENT: 'qa@example.com', EMAIL_TEST_MODE: 'true' }, async () => {
    const r = await emailService.sendEmail(msg);
    assert(lastMail.to === 'qa@example.com' && r.redirected === true, 'EMAIL_TEST_MODE=true + recipient -> redirected');
    assert(lastMail.subject.startsWith('[TEST MODE]'), 'Redirected mail is clearly labelled as a test');
  });
  await withEnv({ SMTP_TEST_RECIPIENT: 'qa@example.com', EMAIL_TEST_MODE: 'true', NODE_ENV: 'production' }, async () => {
    useRealCreds();
    await captureLogs(async () => { await emailService.sendEmail(msg); });
    assert(lastMail.to === 'patient@example.com', 'Production NEVER redirects, even with EMAIL_TEST_MODE=true');
  });
}

async function testSosDispatch() {
  console.log('\n--- 6. SOS dispatch accuracy ---');
  const user = { full_name: 'Priya Patel', email: 'priya@example.com' };
  const contact = (n, email) => ({ id: n, name: n, phone: '+910000000000', email });
  const original = emailService.sendEmail;
  const sent = [];
  try {
    emailService.sendEmail = async ({ to }) => { sent.push(to); return { success: true, sent: true, mock: false }; };
    let r = await sosAlertService.dispatchSOSAlert(user, [contact('A', 'a@example.com')], { latitude: 1, longitude: 2 });
    assert(r.delivery === 'sent' && r.contactsNotified === 1 && sent[0] === 'a@example.com', 'Real send -> delivery=sent to the saved contact email');

    sent.length = 0;
    r = await sosAlertService.dispatchSOSAlert(user, [contact('B', '')], {});
    assert(r.delivery === 'failed' && r.contactsNotified === 0 && sent.length === 0, 'Contact without email -> failed; patient email is NOT used as a fallback');
    assert(r.results[0].code === 'NO_CONTACT_EMAIL', 'Failure reason reported');

    emailService.sendEmail = async () => ({ success: true, sent: false, mock: true });
    r = await sosAlertService.dispatchSOSAlert(user, [contact('C', 'c@example.com')], {});
    assert(r.delivery === 'mock' && r.contactsNotified === 0 && r.mockCount === 1, 'Mock send -> delivery=mock, contactsNotified=0 (not counted as delivered)');

    emailService.sendEmail = async () => ({ success: false, sent: false, mock: false, code: 'SMTP_AUTH_FAILED', error: 'x' });
    r = await sosAlertService.dispatchSOSAlert(user, [contact('D', 'd@example.com')], {});
    assert(r.delivery === 'failed' && r.success === false && r.failedCount === 1, 'SMTP failure -> delivery=failed, success=false');

    emailService.sendEmail = async ({ to }) => (to === 'ok@example.com'
      ? { success: true, sent: true, mock: false }
      : { success: false, sent: false, mock: false, code: 'SMTP_SEND_FAILED', error: 'x' });
    r = await sosAlertService.dispatchSOSAlert(user, [contact('E', 'ok@example.com'), contact('F', 'bad@example.com')], {});
    assert(r.delivery === 'partial' && r.contactsNotified === 1 && r.failedCount === 1, 'Mixed outcome -> partial with exact counts');

    let html = '';
    emailService.sendEmail = async (m) => { html = m.html; return { success: true, sent: true, mock: false }; };
    await sosAlertService.dispatchSOSAlert({ full_name: '<img src=x onerror=1>' }, [contact('G', 'g@example.com')], { notes: '<script>x</script>' });
    assert(!html.includes('<img src=x') && !html.includes('<script>'), 'Patient name / notes are HTML-escaped in SOS email');

    const logs = await captureLogs(async () => { await sosAlertService.dispatchSOSAlert(user, [contact('H', 'h@example.com')], { latitude: 12.34, longitude: 56.78 }); });
    assert(!logs.includes('12.34') && !logs.includes('Priya Patel'), 'SOS alert body (location / patient name) is not logged');
  } finally {
    emailService.sendEmail = original;
  }
}

// ---- HTTP-level tests ----------------------------------------------------------------------------------------
let server; let baseUrl;
const call = async (method, path, body, token) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, body: json, raw: text };
};

async function testHttp() {
  console.log('\n--- 7. HTTP: status endpoint, OTP flows, SOS ---');
  clearCreds();

  let r = await call('GET', '/api/email/status');
  assert(r.status === 401, '/api/email/status without a token -> 401');

  const token = jwt.sign({ id: 'u-test', email: 'status@example.com' }, config.jwtSecret, { expiresIn: '5m' });
  useRealCreds(); stubBehavior = 'ok';
  r = await call('GET', '/api/email/status', null, token);
  const keys = Object.keys(r.body || {}).sort().join(',');
  assert(r.status === 200 && keys === 'checkedAt,code,configured,connected,message,mode', 'Status returns only sanitized fields');
  assert(!r.raw.includes(process.env.SMTP_PASS) && !r.raw.includes('sender@example.com') && !r.raw.includes('smtp.gmail.com'), 'Status never exposes password, user or host');

  // Signup (no OTP email is sent at signup in this app — see report) then login
  const email = `otp_${Date.now()}@example.com`;
  const password = 'StrongPass123!@';
  r = await call('POST', '/api/auth/signup', { name: 'Priya Patel', email, password });
  assert(r.status === 201, 'Signup succeeds');

  // Real mode, SMTP accepts
  useRealCreds(); stubBehavior = 'ok';
  r = await call('POST', '/api/auth/login', { email, password });
  assert(r.status === 200 && r.body.twoFactorRequired === true && r.body.emailDelivery === 'sent', 'Login OTP: real send -> emailDelivery=sent');
  assert(r.body.devOtp === undefined && !r.raw.includes(lastMail.text.match(/\d{6}/)[0]), 'Login OTP: OTP is not exposed in the API response when emailed');
  assert(!r.body.token, 'Login OTP: no JWT before verification');
  const realOtp = lastMail.text.match(/code is: (\d{6})/)[1];

  r = await call('POST', '/api/auth/verify-otp', { email, otp: '000000' });
  assert(r.status === 400, 'Real mode: wrong OTP rejected');
  r = await call('POST', '/api/auth/verify-otp', { email, otp: '123456' });
  assert(r.status === 400, 'Real mode: dev shortcut 123456 is NOT accepted');
  r = await call('POST', '/api/auth/verify-otp', { email, otp: realOtp });
  assert(r.status === 200 && !!r.body.token, 'Real mode: emailed OTP verifies and issues JWT');

  // SMTP failure
  stubBehavior = 'eauth';
  r = await call('POST', '/api/auth/login', { email, password });
  assert(r.status === 502 && r.body.emailDelivery === 'failed' && !r.body.twoFactorRequired && !r.body.devOtp, 'Login OTP: SMTP failure -> 502, no false success, no OTP leaked');
  assert(!r.raw.includes('535') && !r.raw.includes('secret-detail'), 'Login OTP: SMTP error details are not leaked');
  const dead = lastMail.text.match(/code is: (\d{6})/)[1];
  r = await call('POST', '/api/auth/verify-otp', { email, otp: dead });
  assert(r.status !== 200, 'Undelivered OTP is invalidated');

  // Resend failure then success
  stubBehavior = 'ok';
  await call('POST', '/api/auth/login', { email, password });
  const cached = require('./src/controllers/authController').__otpStore.get(email);
  if (cached) cached.lastSentAt = new Date(Date.now() - 65000);
  stubBehavior = 'econn';
  r = await call('POST', '/api/auth/resend-otp', { email });
  assert(r.status === 502 && r.body.emailDelivery === 'failed', 'Resend OTP: SMTP failure reported as failure');

  // Production without SMTP: hard error, never an exposed OTP
  clearCreds();
  await withEnv({ NODE_ENV: 'production' }, async () => {
    const pr = await call('POST', '/api/auth/login', { email, password });
    assert(pr.status === 502 && pr.body.code === 'SMTP_NOT_CONFIGURED' && !pr.body.devOtp && !pr.body.twoFactorRequired, 'Production + no SMTP: login OTP fails loudly, no devOtp exposed');
    const pv = await call('POST', '/api/auth/verify-otp', { email, otp: '123456' });
    assert(pv.status !== 200, 'Production: 123456 dev shortcut is never accepted');
  });

  // Mock mode (dev, no SMTP): clearly labelled
  r = await call('POST', '/api/auth/login', { email, password });
  assert(r.status === 200 && r.body.emailDelivery === 'mock' && /no real email/i.test(r.body.message), 'Dev mock: response says no real email was sent');

  // SOS HTTP flow
  const sosToken = jwt.sign({ id: 'u-sos', email: 'sos@example.com', name: 'Test User' }, config.jwtSecret, { expiresIn: '5m' });
  r = await call('POST', '/api/sos/trigger', { latitude: 22.3, longitude: 73.1, triggerType: 'Automated Email Test' }, sosToken);
  assert(r.status === 201 && r.body.success === true && r.body.contactsNotified === 0, 'SOS trigger still records the SOS and reports 0 real notifications when none were sent');
  const nc = await call('POST', '/api/sos/contacts/c-1/notify', { contact: { id: 'c-1', name: 'Rahul', phone: '+911111111111', email: 'rahul@example.com' } }, sosToken);
  assert(nc.status === 200 && nc.body.mock === true && nc.body.delivery === 'mock' && /NO real email/i.test(nc.body.message), 'Notify contact in mock mode says it was simulated');
  useRealCreds(); stubBehavior = 'eauth';
  const nf = await call('POST', '/api/sos/contacts/c-1/notify', { contact: { id: 'c-1', name: 'Rahul', phone: '+911111111111', email: 'rahul@example.com' } }, sosToken);
  assert(nf.status === 502 && nf.body.success === false, 'Notify contact with SMTP failure -> 502 failure (no false success)');
  stubBehavior = 'ok';
  const ns = await call('POST', '/api/sos/contacts/c-1/notify', { contact: { id: 'c-1', name: 'Rahul', phone: '+911111111111', email: 'rahul@example.com' } }, sosToken);
  assert(ns.status === 200 && ns.body.delivery === 'sent' && ns.body.mock === false, 'Notify contact with accepted send -> delivery=sent');
}

(async () => {
  console.log('\n============================================================');
  console.log('📧 MEDGUARDIAN AI — EMAIL SERVICE TEST EXECUTION (stubbed SMTP)');
  console.log('============================================================');
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}`;
  try {
    await testDeliveryModes();
    await testErrorsAndSecrets();
    await testVerify();
    await testOtpGating();
    await testTestModeRedirect();
    await testSosDispatch();
    await testHttp();
  } catch (err) {
    console.error('❌ Unexpected test error:', err);
    failed++;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  console.log('\n============================================================');
  console.log(`🏁 EMAIL TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
})();
