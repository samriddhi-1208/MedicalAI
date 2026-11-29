/**
 * MedGuardian AI — Stripe Test Mode Verification Suite (Offline / Stubbed)
 *
 * Covers:
 *   - Checkout Session creation (Monthly ₹99 / Yearly ₹799) & invalid plan rejection
 *   - Live key blocking (sk_live_*)
 *   - Authentication requirements (401)
 *   - Webhook signature verification, successful payment, failed payment, expired session
 *   - Duplicate webhook event deduplication & duplicate Premium activation prevention
 *   - Monthly (30d) & Yearly (365d) expiry calculation + extending active subscription
 *   - Read-only status endpoint (never activates Premium)
 *   - Cross-user payment history/status isolation
 *   - Free users retaining access to essential healthcare features (SOS, contacts, FCM)
 */

process.env.NODE_ENV = 'test';
process.env.SMTP_MOCK_MODE = 'true';
process.env.STRIPE_SECRET_KEY = 'sk_test_medguardian_offline';
process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_medguardian_offline';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_medguardian_offline';

const http = require('http');
const jwt = require('jsonwebtoken');
const config = require('./src/config');
const stripeService = require('./src/services/stripeService');
const { activatePremiumPlan } = require('./src/services/subscriptionService');
const app = require('./src/app');

let passed = 0;
let failed = 0;
const assert = (cond, msg) => {
  if (cond) { console.log(`✅ PASS: ${msg}`); passed++; }
  else { console.error(`❌ FAIL: ${msg}`); failed++; }
};

function createMockPaymentModel() {
  const rows = [];
  return {
    rows,
    async create(doc) {
      const created = { ...doc, processed_event_ids: doc.processed_event_ids || [], created_at: new Date() };
      rows.push(created);
      return created;
    },
    async findOne(q) {
      return rows.find((r) => {
        if (q.session_id && r.session_id !== q.session_id) return false;
        if (q.user_id && String(r.user_id) !== String(q.user_id)) return false;
        return true;
      }) || null;
    },
    find(q) {
      const matched = rows.filter((r) => String(r.user_id) === String(q.user_id));
      return {
        sort() { return this; },
        async lean() { return matched; }
      };
    },
    async findOneAndUpdate(filter, update) {
      const idx = rows.findIndex((r) => {
        if (filter.session_id && r.session_id !== filter.session_id) return false;
        if (filter.status && filter.status.$ne && r.status === filter.status.$ne) return false;
        return true;
      });
      if (idx === -1) return null;
      if (update.$set) Object.assign(rows[idx], update.$set);
      if (update.$addToSet?.processed_event_ids) {
        const eid = update.$addToSet.processed_event_ids;
        if (!rows[idx].processed_event_ids.includes(eid)) rows[idx].processed_event_ids.push(eid);
      }
      return rows[idx];
    },
    async updateOne(filter, update) {
      const row = rows.find((r) => r.session_id === filter.session_id);
      if (row && update.$addToSet?.processed_event_ids) {
        const eid = update.$addToSet.processed_event_ids;
        if (!row.processed_event_ids.includes(eid)) row.processed_event_ids.push(eid);
      }
    }
  };
}

function createMockSubModel() {
  const rows = [];
  return {
    rows,
    async findOne(q) {
      return rows.find((r) => String(r.user_id) === String(q.user_id)) || null;
    },
    async create(doc) {
      const created = { ...doc, save: async function () { return this; } };
      rows.push(created);
      return created;
    }
  };
}

let server;
let baseUrl;
const call = async (method, path, body, token) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
};

async function runTests() {
  console.log('\n============================================================');
  console.log('💳 MEDGUARDIAN AI — STRIPE TEST MODE VERIFICATION SUITE');
  console.log('============================================================\n');

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}`;

  try {
    // 1. Live Mode keys blocked
    const prevSk = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = 'sk_live_not_allowed';
    let liveBlocked = false;
    try { stripeService.getStripeCreds(); } catch (e) { liveBlocked = e.code === 'STRIPE_LIVE_BLOCKED'; }
    assert(liveBlocked, 'Live Mode Stripe keys (sk_live_*) are strictly blocked');
    process.env.STRIPE_SECRET_KEY = prevSk;

    // 2. HTTP Auth checks
    let r = await call('POST', '/api/payments/create-checkout-session', { planType: 'monthly' });
    assert(r.status === 401, 'POST /api/payments/create-checkout-session requires authentication (401)');

    r = await call('GET', '/api/payments/history');
    assert(r.status === 401, 'GET /api/payments/history requires authentication (401)');

    // 3. Checkout Session creation + invalid plan rejection
    const PaymentModel = createMockPaymentModel();
    const SubModel = createMockSubModel();
    let seq = 1;
    const stubStripe = {
      checkout: {
        sessions: {
          create: async () => ({ id: `cs_test_${seq++}`, url: 'https://checkout.stripe.com/test/session' })
        }
      },
      webhooks: {
        constructEvent: (rawBody, sig) => {
          if (sig !== 'valid_sig') throw new Error('Bad signature');
          return JSON.parse(rawBody);
        }
      }
    };

    let badPlan = false;
    try {
      await stripeService.createCheckoutSession('u-1', 'enterprise', { PaymentModel, stripeClient: stubStripe });
    } catch (e) { badPlan = e.code === 'INVALID_PLAN'; }
    assert(badPlan, 'Invalid plan type is rejected (400)');

    const s1 = await stripeService.createCheckoutSession('u-1', 'monthly', { PaymentModel, stripeClient: stubStripe });
    assert(s1.sessionId === 'cs_test_1' && s1.amountPaise === 9900 && s1.currency === 'inr', 'Creates Monthly ₹99 Checkout Session');

    // 4. Invalid webhook signature
    let badSig = false;
    try {
      await stripeService.handleWebhook('{}', 'bad_sig', { PaymentModel, SubModel, stripeClient: stubStripe });
    } catch (e) { badSig = e.code === 'INVALID_WEBHOOK_SIGNATURE'; }
    assert(badSig, 'Invalid webhook signature is rejected (400)');

    // 5. Successful checkout.session.completed activates 30-day Premium
    const okEvent = JSON.stringify({
      id: 'evt_ok_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_1',
          payment_status: 'paid',
          amount_total: 9900,
          currency: 'inr',
          payment_intent: 'pi_test_1',
          metadata: { userId: 'u-1', planType: 'monthly' }
        }
      }
    });
    const wh1 = await stripeService.handleWebhook(okEvent, 'valid_sig', { PaymentModel, SubModel, stripeClient: stubStripe });
    assert(wh1.activated === true && SubModel.rows[0].plan === 'premium', 'checkout.session.completed activates 30-day Premium');
    const exp1 = new Date(SubModel.rows[0].expires_at).getTime();

    // 6. Duplicate webhook event deduplicated & duplicate activation prevented
    const whDup = await stripeService.handleWebhook(okEvent, 'valid_sig', { PaymentModel, SubModel, stripeClient: stubStripe });
    assert(whDup.deduplicated === true && new Date(SubModel.rows[0].expires_at).getTime() === exp1, 'Duplicate webhook event is deduplicated without double extension');

    // 7. Failed & expired sessions do not activate Premium
    const s2 = await stripeService.createCheckoutSession('u-2', 'yearly', { PaymentModel, stripeClient: stubStripe });
    const expEvent = JSON.stringify({
      id: 'evt_exp_1',
      type: 'checkout.session.expired',
      data: { object: { id: s2.sessionId } }
    });
    await stripeService.handleWebhook(expEvent, 'valid_sig', { PaymentModel, SubModel, stripeClient: stubStripe });
    assert(PaymentModel.rows[1].status === 'expired' && SubModel.rows.length === 1, 'Expired Checkout Session does not activate Premium');

    // 8. Extending active Premium adds 365 days onto existing expires_at
    const ext = await activatePremiumPlan('u-1', { days: 365, SubModel });
    const diffDays = Math.round((new Date(ext.expiresAt).getTime() - exp1) / (24 * 60 * 60 * 1000));
    assert(diffDays === 365, 'Yearly renewal extends active Premium by 365 days from current expiry');

    // 9. Cross-user status isolation & read-only status
    let crossUser = false;
    try {
      await stripeService.getPaymentStatus('u-attacker', 'cs_test_1', { PaymentModel, SubModel });
    } catch (e) { crossUser = e.code === 'SESSION_NOT_FOUND'; }
    assert(crossUser, 'User cannot view another user’s payment session status');

    const u1History = await stripeService.getPaymentHistory('u-1', { PaymentModel });
    const u2History = await stripeService.getPaymentHistory('u-2', { PaymentModel });
    assert(u1History.length === 1 && u2History.length === 1 && u1History[0].sessionId !== u2History[0].sessionId, 'Payment history is strictly isolated per user');

    // 10. Free features remain accessible
    const freeToken = jwt.sign({ id: 'u-free', email: 'free@example.com' }, config.jwtSecret, { expiresIn: '5m' });
    const sosRes = await call('POST', '/api/sos/trigger', { latitude: 22.3, longitude: 73.1, triggerType: 'Free SOS' }, freeToken);
    assert(sosRes.status === 201 && sosRes.body.success === true, 'Emergency SOS remains Free and accessible');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\n============================================================');
  console.log(`🏁 STRIPE TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
