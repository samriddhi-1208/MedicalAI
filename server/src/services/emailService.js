/**
 * MedGuardian AI — Email Notification Service
 * Encapsulates Nodemailer transport setup for OTP codes, medical alerts & emergency notifications.
 *
 * Result contract for sendEmail / sendOtpEmail (never throws):
 *   { success, sent, mock, ... }
 *   - sent === true   -> the SMTP server ACCEPTED the message for the recipient (real delivery attempt succeeded).
 *   - mock === true   -> the email was only SIMULATED. It was NOT sent. `sent` is always false in this case.
 *   - success === false -> `code` + sanitized `error` describe what failed.
 * Callers MUST use `sent` (not `success`) to decide whether to tell a user an email went out.
 *
 * Delivery modes (getDeliveryMode):
 *   - 'real'         : SMTP_USER + a real SMTP_PASS (Gmail App Password) are configured.
 *   - 'mock'         : non-production only — SMTP_MOCK_MODE=true, or SMTP is not configured (local development).
 *   - 'unconfigured' : production without usable SMTP credentials. Sending fails with SMTP_NOT_CONFIGURED.
 *
 * SMTP credentials are never logged or returned.
 */

const nodemailer = require('nodemailer');

const PLACEHOLDER_PASSWORDS = new Set([
  '',
  'demo_app_password',
  'your_app_specific_password',
  'your_app_password',
  'changeme'
]);

const isProduction = () => process.env.NODE_ENV === 'production';
const isTestEnv = () => process.env.NODE_ENV === 'test';

const readConfig = () => {
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const fromName = (process.env.SMTP_FROM_NAME || 'MedGuardian AI').replace(/[\r\n"<>]/g, '').trim();
  return {
    host: (process.env.SMTP_HOST || 'smtp.gmail.com').trim(),
    port: Number.isFinite(port) ? port : 587,
    user: (process.env.SMTP_USER || '').trim(),
    // Google shows App Passwords in 4 space-separated groups; the spaces are not part of the password.
    pass: (process.env.SMTP_PASS || '').replace(/\s+/g, ''),
    fromName: fromName || 'MedGuardian AI'
  };
};

const hasCredentials = (cfg) =>
  Boolean(cfg.user) && !PLACEHOLDER_PASSWORDS.has(cfg.pass.toLowerCase());

/** 'real' | 'mock' | 'unconfigured' — see header comment. */
const hasResend = () => Boolean((process.env.RESEND_API_KEY || '').trim());

const getDeliveryMode = () => {
  const cfg = readConfig();
  if (isProduction()) {
    // Mock mode is never allowed in production: a missing config must surface as an error.
    return (hasResend() || hasCredentials(cfg)) ? 'real' : 'unconfigured';
  }
  if (process.env.SMTP_MOCK_MODE === 'true') return 'mock';
  return (hasResend() || hasCredentials(cfg)) ? 'real' : 'mock';
};

const getMockReason = () =>
  process.env.SMTP_MOCK_MODE === 'true' && !isProduction() ? 'SMTP_MOCK_MODE' : 'SMTP_NOT_CONFIGURED';

/** Explicit test mode: only active outside production AND when EMAIL_TEST_MODE=true AND a recipient is set. */
const isTestRedirectActive = () =>
  !isProduction() &&
  process.env.EMAIL_TEST_MODE === 'true' &&
  Boolean((process.env.SMTP_TEST_RECIPIENT || '').trim());

let warnedTestModeInProduction = false;
const warnIfTestModeMisconfigured = () => {
  if (isProduction() && !warnedTestModeInProduction &&
      (process.env.EMAIL_TEST_MODE === 'true' || process.env.SMTP_MOCK_MODE === 'true')) {
    warnedTestModeInProduction = true;
    console.warn('[EMAIL SERVICE] EMAIL_TEST_MODE / SMTP_MOCK_MODE are ignored in production. Emails are never redirected or simulated.');
  }
};

const maskEmail = (email) => {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at < 1) return '***';
  return `${value[0]}***${value.slice(at)}`;
};

const escapeHtml = (value) =>
  String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isValidEmail = (value) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(String(value || '').trim());

const classifyError = (err) => {
  const code = err && err.code;
  const responseCode = err && err.responseCode;
  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) {
    return {
      code: 'SMTP_AUTH_FAILED',
      message: 'SMTP authentication failed. Check SMTP_USER and use a Gmail App Password for SMTP_PASS.'
    };
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNREFUSED', 'ENOTFOUND', 'EDNS', 'ECONNRESET'].includes(code)) {
    return {
      code: 'SMTP_CONNECTION_FAILED',
      message: 'Could not connect to the SMTP server. Check SMTP_HOST, SMTP_PORT and network access.'
    };
  }
  if (code === 'EENVELOPE') {
    return { code: 'SMTP_RECIPIENT_REJECTED', message: 'The recipient address was rejected.' };
  }
  return { code: 'SMTP_SEND_FAILED', message: 'The email could not be sent.' };
};

let transporterCache = { key: null, transporter: null };

const createTransporter = () => {
  if (getDeliveryMode() !== 'real') return null;
  const cfg = readConfig();
  const key = JSON.stringify([cfg.host, cfg.port, cfg.user, cfg.pass]);
  if (transporterCache.key === key && transporterCache.transporter) return transporterCache.transporter;

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    requireTLS: cfg.port === 587,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000
  });
  transporterCache = { key, transporter };
  return transporter;
};

const withTimeout = (promise, ms) =>
  Promise.race([
    promise,
    new Promise((_, reject) => {
      const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), ms);
      if (t.unref) t.unref();
    })
  ]);

/**
 * Verifies SMTP connectivity + authentication using transporter.verify().
 * Never throws and never includes credentials in its result.
 */
const verifyTransporter = async () => {
  warnIfTestModeMisconfigured();
  const mode = getDeliveryMode();

  if (mode === 'unconfigured') {
    return {
      ok: false, verified: false, mode, configured: false,
      code: 'SMTP_NOT_CONFIGURED',
      message: 'SMTP_USER / SMTP_PASS are missing or still set to a placeholder.'
    };
  }
  if (mode === 'mock') {
    return {
      ok: false, verified: false, mode, configured: hasCredentials(readConfig()),
      code: 'MOCK_MODE',
      message: 'Mock mode is active. No SMTP connection was attempted and no real email can be sent.'
    };
  }

  try {
    const transporter = createTransporter();
    await withTimeout(transporter.verify(), 15000);
    return { ok: true, verified: true, mode, configured: true, message: 'SMTP connection and authentication succeeded.' };
  } catch (err) {
    const info = classifyError(err);
    return { ok: false, verified: true, mode, configured: true, code: info.code, message: info.message };
  }
};

// Sanitized status for the (authenticated) /api/email/status endpoint. Cached so it cannot be used to hammer SMTP.
let statusCache = { at: 0, value: null };
const STATUS_TTL_MS = 60 * 1000;

const getSanitizedStatus = async () => {
  if (statusCache.value && Date.now() - statusCache.at < STATUS_TTL_MS) return statusCache.value;
  const result = await verifyTransporter();
  const value = {
    mode: result.mode,
    configured: result.configured,
    connected: result.verified ? result.ok : null,
    code: result.code || null,
    message: result.message,
    checkedAt: new Date().toISOString()
  };
  statusCache = { at: Date.now(), value };
  return value;
};

const sendEmail = async ({ to, subject, text, html }) => {
  warnIfTestModeMisconfigured();

  const originalTo = String(to || '').trim();
  if (!isValidEmail(originalTo)) {
    return { success: false, sent: false, mock: false, code: 'EMAIL_INVALID_RECIPIENT', error: 'A valid recipient email address is required.' };
  }

  const mode = getDeliveryMode();

  let target = originalTo;
  let finalSubject = subject;
  let finalText = text;
  let finalHtml = html || undefined;
  let redirected = false;
  if (isTestRedirectActive()) {
    target = process.env.SMTP_TEST_RECIPIENT.trim();
    redirected = true;
    finalSubject = `[TEST MODE] ${subject}`;
    finalText = `[TEST MODE — originally addressed to ${maskEmail(originalTo)}]\n\n${text || ''}`;
    if (finalHtml) {
      finalHtml = `<p style="font-size:12px;color:#92400E;">[TEST MODE — originally addressed to ${escapeHtml(maskEmail(originalTo))}]</p>${finalHtml}`;
    }
  }

  if (mode === 'unconfigured') {
    console.error('[EMAIL SERVICE ERROR] SMTP is not configured (SMTP_USER / SMTP_PASS). Email was NOT sent.');
    return {
      success: false, sent: false, mock: false,
      code: 'SMTP_NOT_CONFIGURED',
      error: 'Email service is not configured on the server.'
    };
  }

  if (mode === 'mock') {
    console.log(`[EMAIL SERVICE MOCK] Simulated only — NOT sent — to ${maskEmail(target)} (reason: ${getMockReason()})`);
    return { success: true, sent: false, mock: true, mockReason: getMockReason(), redirected };
  }

  // Prefer Resend HTTPS API when RESEND_API_KEY is set (bypasses Render Free tier SMTP port blocks)
  if (hasResend()) {
    try {
      const cfg = readConfig();
      const fromAddr = (process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev').trim();
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.RESEND_API_KEY.trim()}`
        },
        body: JSON.stringify({
          from: `${cfg.fromName} <${fromAddr}>`,
          to: [target],
          subject: String(finalSubject || '').replace(/[\r\n]+/g, ' '),
          text: finalText,
          html: finalHtml || finalText
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.id) {
        console.log(`[EMAIL SERVICE] Email accepted by Resend HTTPS API for ${maskEmail(target)} (id: ${data.id})`);
        return { success: true, sent: true, mock: false, messageId: data.id, redirected };
      }
      console.error(`[EMAIL SERVICE ERROR] Resend API rejected email to ${maskEmail(target)} (status: ${res.status})`);
      return { success: false, sent: false, mock: false, code: 'HTTPS_SEND_FAILED', error: 'The email could not be sent.' };
    } catch (_) {
      console.error(`[EMAIL SERVICE ERROR] HTTPS_CONNECTION_FAILED while sending to ${maskEmail(target)}`);
      return { success: false, sent: false, mock: false, code: 'SMTP_CONNECTION_FAILED', error: 'Could not connect to the email service.' };
    }
  }

  try {
    const transporter = createTransporter();
    const cfg = readConfig();
    const info = await transporter.sendMail({
      from: { name: cfg.fromName, address: cfg.user },
      to: target,
      subject: String(finalSubject || '').replace(/[\r\n]+/g, ' '),
      text: finalText,
      html: finalHtml || finalText
    });

    const accepted = Array.isArray(info.accepted) ? info.accepted : [];
    if (accepted.length === 0) {
      console.error(`[EMAIL SERVICE ERROR] SMTP server rejected recipient ${maskEmail(target)}`);
      return { success: false, sent: false, mock: false, code: 'SMTP_RECIPIENT_REJECTED', error: 'The recipient address was rejected by the mail server.' };
    }

    console.log(`[EMAIL SERVICE] Email accepted by SMTP server for ${maskEmail(target)} (id: ${info.messageId})`);
    return { success: true, sent: true, mock: false, messageId: info.messageId, redirected };
  } catch (err) {
    const info = classifyError(err);
    // Only the classified code is logged: raw SMTP errors can echo account details.
    console.error(`[EMAIL SERVICE ERROR] ${info.code} while sending to ${maskEmail(target)}`);
    return { success: false, sent: false, mock: false, code: info.code, error: info.message };
  }
};

/**
 * Send 2FA One-Time Verification Code.
 * The raw OTP is NEVER logged or returned. It is only retained in memory when NODE_ENV === 'test'
 * so the automated verification suite can complete the login flow.
 */
let lastDispatchedOtp = null;
Object.defineProperty(exports, '__lastDispatchedOtp', {
  enumerable: true,
  get: () => (isTestEnv() ? lastDispatchedOtp : null)
});

const sendOtpEmail = async (toEmail, otp, recipientName = 'Patient') => {
  if (isTestEnv()) lastDispatchedOtp = otp;

  const safeName = escapeHtml(recipientName);
  const subject = 'Your MedGuardian AI Verification Code';
  const text = `Hello ${recipientName},\n\nYour MedGuardian AI verification code is: ${otp}\n\nThis code will expire in 5 minutes.\nIf you did not request this code, please secure your account immediately.\n\n— MedGuardian AI Clinical Security`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 540px; margin: 0 auto; padding: 24px; border: 1px solid #E2E8F0; border-radius: 16px; background-color: #FFFFFF;">
      <div style="text-align: center; margin-bottom: 24px;">
        <div style="display: inline-block; background-color: #5B648F; color: #FFFFFF; font-weight: 800; font-size: 20px; padding: 10px 18px; border-radius: 12px; margin-bottom: 12px;">
          MedGuardian AI
        </div>
        <h2 style="color: #1E293B; font-size: 22px; font-weight: 700; margin: 0 0 6px 0;">Two-Factor Authentication</h2>
        <p style="color: #64748B; font-size: 14px; margin: 0;">Secure Clinical Workspace Login</p>
      </div>

      <p style="color: #334155; font-size: 15px; line-height: 1.5; margin: 0 0 16px 0;">
        Hello <strong>${safeName}</strong>,
      </p>
      <p style="color: #334155; font-size: 14px; line-height: 1.5; margin: 0 0 24px 0;">
        Use the 6-digit verification code below to complete your login. This code is valid for <strong>5 minutes</strong>.
      </p>

      <div style="background-color: #F8FAFC; border: 2px dashed #CBD5E1; border-radius: 12px; padding: 18px; text-align: center; margin-bottom: 24px;">
        <span style="font-family: monospace, Courier; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #5B648F;">
          ${escapeHtml(otp)}
        </span>
      </div>

      <div style="background-color: #F1F5F9; border-radius: 8px; padding: 12px; margin-bottom: 24px;">
        <p style="color: #475569; font-size: 12px; line-height: 1.4; margin: 0;">
          🔒 <strong>Security Notice:</strong> Never share this code with anyone. MedGuardian AI support will never ask you for your verification code.
        </p>
      </div>

      <p style="color: #94A3B8; font-size: 12px; text-align: center; margin: 0; border-top: 1px solid #E2E8F0; padding-top: 16px;">
        If you did not initiate this login request, please ignore this email or change your password immediately.
      </p>
    </div>
  `;

  return await exports.sendEmail({ to: toEmail, subject, text, html });
};

exports.sendEmail = sendEmail;
exports.sendOtpEmail = sendOtpEmail;
exports.verifyTransporter = verifyTransporter;
exports.getSanitizedStatus = getSanitizedStatus;
exports.getDeliveryMode = getDeliveryMode;
exports.isProduction = isProduction;
exports.maskEmail = maskEmail;
exports.escapeHtml = escapeHtml;
exports.isValidEmail = isValidEmail;
exports.createTransporter = createTransporter;
