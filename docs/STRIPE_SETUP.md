# Stripe Test Mode Setup & Manual Testing Guide

## 1. Create a Stripe Account & Access Test Mode
1. Sign up or log in at https://dashboard.stripe.com/.
2. Toggle **Test mode** ON (top-right switch in the Stripe Dashboard).

## 2. Obtain Test API Keys
1. Go to **Developers → API keys**.
2. Copy:
   - **Publishable key** (`pk_test_...`) → `STRIPE_PUBLISHABLE_KEY`
   - **Secret key** (`sk_test_...`) → `STRIPE_SECRET_KEY`
3. Add both to `server/.env` (and Render Environment Variables). Never commit them to GitHub.

## 3. Configure a Webhook Endpoint
- **Local testing (Stripe CLI):**
  ```bash
  stripe listen --forward-to localhost:5000/api/payments/webhook
  ```
  Copy the printed `whsec_...` signing secret into `STRIPE_WEBHOOK_SECRET` in `server/.env`.
- **Render (Staging/Test Mode):**
  In Stripe Dashboard → **Developers → Webhooks → Add endpoint**:
  - Endpoint URL: `https://<your-render-service>.onrender.com/api/payments/webhook`
  - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`.
  - Copy the signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET` on Render.

## 4. Test Payments Using Official Stripe Test Cards
1. Open `http://localhost:5173/app/upgrade` and click **Monthly ₹99** or **Yearly ₹799**.
2. On Stripe Checkout, use official Stripe test cards (https://docs.stripe.com/testing):
   - **Success:** `4242 4242 4242 4242` (any future expiry, any 3-digit CVC).
   - **Declined / Failure:** `4000 0000 0000 0002`.

## 5. Verify Activation & History
- After a successful test payment, `Subscription` in MongoDB updates to `plan: "premium"`, `status: "active"`, `expires_at: +30d / +365d`.
- `Payment` in MongoDB records `session_id`, `payment_intent_id`, `amount_paise` (`9900` or `79900`), `currency: "inr"`, `status: "paid"`, and `processed_event_ids`.
- `GET /api/payments/history` returns the user's payment records.
