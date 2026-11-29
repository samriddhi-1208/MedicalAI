const { getEffectiveSubscription } = require('../services/subscriptionService');

/**
 * Reusable backend middleware enforcing Premium subscription access.
 * Never trusts any plan/subscription value sent by the frontend.
 */
module.exports = async (req, res, next) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
    }
    const sub = await getEffectiveSubscription(req.user.id);
    req.subscription = sub;
    if (!sub.isPremium) {
      return res.status(403).json({
        error: 'This feature requires a MedGuardian AI Premium subscription.',
        code: 'PREMIUM_REQUIRED',
        plan: sub.plan,
        upgradeUrl: '/app/upgrade'
      });
    }
    return next();
  } catch (err) {
    return res.status(403).json({
      error: 'Unable to verify Premium subscription.',
      code: 'PREMIUM_CHECK_FAILED'
    });
  }
};
