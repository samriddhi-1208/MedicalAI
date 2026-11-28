# MedGuardian AI — Email (Nodemailer) Setup

Used for login OTP verification emails and emergency-contact notifications.
SMTP credentials live **only** in the backend environment (Render / `server/.env`). They are never sent to
the React app, never logged, and `server/.env` is git-ignored.

## 1. Create a Gmail App Password
1. Enable 2-Step Verification on the sending Google account.
2. Go to https://myaccount.google.com/apppasswords and create an app password.
3. Use the 16-character value as `SMTP_PASS` (spaces are ignored). Your normal Gmail password will not work.

## 2. Render environment variables (backend service)

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `587` |
| `SMTP_USER` | the Gmail address that owns the App Password |
| `SMTP_PASS` | the Gmail App Password |
| `SMTP_FROM_NAME` | `MedGuardian AI` |
| `JWT_SECRET` | long random value (the code has an insecure built-in fallback — always set this) |

Do **not** set `SMTP_MOCK_MODE`, `EMAIL_TEST_MODE` or `SMTP_TEST_RECIPIENT` in production (they are ignored there).
Vercel needs no SMTP variables; it only needs `VITE_API_URL=https://<your-render-service>.onrender.com/api`.

## 3. Delivery modes

| Mode | When | Behaviour |
|---|---|---|
| `real` | `SMTP_USER` + real `SMTP_PASS` set | Sends through SMTP. `sent: true` only when the SMTP server accepts the message. |
| `mock` | **Non-production only**: `SMTP_MOCK_MODE=true`, or SMTP not configured | Nothing is sent. Result is `mock: true, sent: false`; UI says "no real email was sent". |
| `unconfigured` | Production without SMTP credentials | Sending fails with `SMTP_NOT_CONFIGURED`; OTP login returns an error. |

"Accepted by the SMTP server" is not proof of inbox arrival — confirm in the real inbox.

## 4. Checking status
- Startup: the server logs `[EMAIL SERVICE] SMTP verified…` or a safe warning. A failure never stops the server.
- `GET /api/email/status` (requires a valid login JWT) returns only
  `{ mode, configured, connected, code, message, checkedAt }` (cached 60 s). No host, user or password.

## 5. Testing
```
npm test                 # existing 2FA suite + offline email suite (SMTP stubbed, nothing is sent)
npm run test:email:live  # sends ONE labelled email to SMTP_TEST_RECIPIENT (needs real SMTP creds)
```
Test mode (dev only): `EMAIL_TEST_MODE=true` **and** `SMTP_TEST_RECIPIENT=you@example.com` redirect every outgoing
email to that inbox with a `[TEST MODE]` subject prefix.
