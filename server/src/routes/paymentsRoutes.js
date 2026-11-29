const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const stripeService = require('../services/stripeService');

router.post('/create-checkout-session', authMiddleware, async (req, res, next) => {
  try {
    const { planType } = req.body || {};
    const originUrl = req.headers.origin || process.env.CLIENT_URL || 'http://localhost:5173';
    const session = await stripeService.createCheckoutSession(req.user.id, planType, { originUrl });
    return res.json({ success: true, ...session });
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

router.get('/history', authMiddleware, async (req, res, next) => {
  try {
    const payments = await stripeService.getPaymentHistory(req.user.id);
    return res.json({ payments });
  } catch (err) {
    return next(err);
  }
});

router.get('/status/:sessionId', authMiddleware, async (req, res, next) => {
  try {
    const status = await stripeService.getPaymentStatus(req.user.id, req.params.sessionId);
    return res.json(status);
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

router.post('/webhook', async (req, res, next) => {
  try {
    const signature = req.headers['stripe-signature'];
    const result = await stripeService.handleWebhook(req.body, signature);
    return res.json({ received: true, ...result });
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

module.exports = router;
