/**
 * MedGuardian AI — Stripe Test Mode Payment Service
 *
 * - Uses official Stripe Node.js SDK in Test Mode only (blocks sk_live_ / pk_live_ keys).
 * - One-time Checkout payments: Monthly ₹99 (30 days), Yearly ₹799 (365 days).
 * - Webhook-driven activation with raw-body signature verification and event.id deduplication.
 * - Read-only status endpoint (never activates Premium).
 */

const Stripe = require('stripe');
const Payment = require('../models/Payment');
const { activatePremiumPlan, getEffectiveSubscription } = require('./subscriptionService');

const PLANS = {
  monthly: { planType: 'monthly', amountPaise: 9900, amountInr: 99, days: 30, label: 'MedGuardian AI Premium — Monthly (30 days)' },
  yearly: { planType: 'yearly', amountPaise: 79900, amountInr: 799, days: 365, label: 'MedGuardian AI Premium — Yearly (365 days)' }
};

const getStripeCreds = () => {
  const secretKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  const publishableKey = (process.env.STRIPE_PUBLISHABLE_KEY || '').trim();
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();

  if (secretKey.startsWith('sk_live_') || publishableKey.startsWith('pk_live_')) {
    throw Object.assign(new Error('Stripe Live Mode keys are not permitted. Use Test Mode (sk_test_*) only.'), {
      status: 403,
      code: 'STRIPE_LIVE_BLOCKED'
    });
  }
  return { secretKey, publishableKey, webhookSecret };
};

const getStripeClient = () => {
  const { secretKey } = getStripeCreds();
  if (!secretKey) {
    throw Object.assign(new Error('Stripe Test Mode secret key is not configured on the server.'), {
      status: 503,
      code: 'STRIPE_NOT_CONFIGURED'
    });
  }
  return new Stripe(secretKey);
};

const createCheckoutSession = async (
  userId,
  planType,
  { originUrl = 'http://localhost:5173', PaymentModel = Payment, stripeClient = null } = {}
) => {
  const plan = PLANS[planType];
  if (!plan) {
    throw Object.assign(new Error('Invalid planType. Choose monthly or yearly.'), {
      status: 400,
      code: 'INVALID_PLAN'
    });
  }

  const stripe = stripeClient || getStripeClient();
  const cleanOrigin = String(originUrl).replace(/\/+$/, '');

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    line_items: [
      {
        price_data: {
          currency: 'inr',
          unit_amount: plan.amountPaise,
          product_data: { name: plan.label }
        },
        quantity: 1
      }
    ],
    metadata: {
      userId: String(userId),
      planType: plan.planType,
      durationDays: String(plan.days)
    },
    success_url: `${cleanOrigin}/app/upgrade?status=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${cleanOrigin}/app/upgrade?status=cancelled&session_id={CHECKOUT_SESSION_ID}`
  });

  await PaymentModel.create({
    user_id: userId,
    session_id: session.id,
    plan_type: plan.planType,
    duration_days: plan.days,
    amount_paise: plan.amountPaise,
    currency: 'inr',
    status: 'created'
  });

  return {
    sessionId: session.id,
    url: session.url,
    planType: plan.planType,
    amountPaise: plan.amountPaise,
    currency: 'inr'
  };
};

const handleWebhook = async (
  rawBody,
  signature,
  { PaymentModel = Payment, SubModel, stripeClient = null } = {}
) => {
  const { webhookSecret } = getStripeCreds();
  if (!webhookSecret) {
    throw Object.assign(new Error('Stripe webhook secret is not configured.'), {
      status: 503,
      code: 'WEBHOOK_NOT_CONFIGURED'
    });
  }

  const stripe = stripeClient || getStripeClient();
  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    throw Object.assign(new Error('Invalid Stripe webhook signature.'), {
      status: 400,
      code: 'INVALID_WEBHOOK_SIGNATURE'
    });
  }

  const eventId = event.id;
  const obj = event?.data?.object || {};
  const sessionId = obj.id && String(obj.id).startsWith('cs_') ? obj.id : null;

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    if (!sessionId) return { handled: false, reason: 'NO_SESSION_ID' };
    const record = await PaymentModel.findOne({ session_id: sessionId });
    if (!record) return { handled: false, reason: 'SESSION_NOT_FOUND' };

    if (eventId && Array.isArray(record.processed_event_ids) && record.processed_event_ids.includes(eventId)) {
      return { handled: true, deduplicated: true };
    }

    // Verify payment_status, amount, currency, and user metadata
    if (
      obj.payment_status !== 'paid' ||
      Number(obj.amount_total) !== Number(record.amount_paise) ||
      String(obj.currency || '').toLowerCase() !== 'inr' ||
      (obj.metadata?.userId && String(obj.metadata.userId) !== String(record.user_id))
    ) {
      return { handled: false, reason: 'PAYMENT_VERIFICATION_MISMATCH' };
    }

    const updated = await PaymentModel.findOneAndUpdate(
      { session_id: sessionId, status: { $ne: 'paid' } },
      {
        $set: {
          status: 'paid',
          payment_intent_id: obj.payment_intent || undefined
        },
        ...(eventId ? { $addToSet: { processed_event_ids: eventId } } : {})
      },
      { new: true }
    );

    if (updated) {
      await activatePremiumPlan(record.user_id, { days: record.duration_days, SubModel });
      return { handled: true, activated: true };
    }

    if (eventId) {
      await PaymentModel.updateOne({ session_id: sessionId }, { $addToSet: { processed_event_ids: eventId } });
    }
    return { handled: true, alreadyProcessed: true };
  }

  if (event.type === 'checkout.session.async_payment_failed') {
    if (!sessionId) return { handled: false };
    await PaymentModel.findOneAndUpdate(
      { session_id: sessionId, status: { $ne: 'paid' } },
      {
        $set: { status: 'failed', failure_reason: 'Async payment failed' },
        ...(eventId ? { $addToSet: { processed_event_ids: eventId } } : {})
      }
    );
    return { handled: true, status: 'failed' };
  }

  if (event.type === 'checkout.session.expired') {
    if (!sessionId) return { handled: false };
    await PaymentModel.findOneAndUpdate(
      { session_id: sessionId, status: { $ne: 'paid' } },
      {
        $set: { status: 'expired' },
        ...(eventId ? { $addToSet: { processed_event_ids: eventId } } : {})
      }
    );
    return { handled: true, status: 'expired' };
  }

  return { handled: false, reason: 'UNHANDLED_EVENT' };
};

const getPaymentStatus = async (userId, sessionId, { PaymentModel = Payment, SubModel } = {}) => {
  const record = await PaymentModel.findOne({ session_id: sessionId, user_id: userId });
  if (!record) {
    throw Object.assign(new Error('Payment session not found.'), { status: 404, code: 'SESSION_NOT_FOUND' });
  }
  const subscription = await getEffectiveSubscription(userId, { SubModel });
  return {
    sessionId: record.session_id,
    planType: record.plan_type,
    amountPaise: record.amount_paise,
    currency: record.currency,
    paymentStatus: record.status,
    subscription
  };
};

const getPaymentHistory = async (userId, { PaymentModel = Payment } = {}) => {
  const rows = await PaymentModel.find({ user_id: userId })
    .sort({ created_at: -1 })
    .lean();
  return rows.map((r) => ({
    sessionId: r.session_id,
    paymentIntentId: r.payment_intent_id || null,
    planType: r.plan_type,
    amountPaise: r.amount_paise,
    currency: r.currency,
    status: r.status,
    createdAt: r.created_at
  }));
};

module.exports = {
  PLANS,
  getStripeCreds,
  createCheckoutSession,
  handleWebhook,
  getPaymentStatus,
  getPaymentHistory
};
