const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const { getEffectiveSubscription } = require('../services/subscriptionService');

// Returns the authenticated user's effective subscription plan, status, usage, and limits.
// Never trusts any plan value from the client.
router.get('/status', authMiddleware, async (req, res, next) => {
  try {
    const sub = await getEffectiveSubscription(req.user.id);
    return res.json(sub);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
