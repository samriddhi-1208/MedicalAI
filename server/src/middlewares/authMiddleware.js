const { authenticateRequest } = require('../services/authTokenService');

/**
 * Required authentication.
 *  401 -> missing / invalid / expired / revoked token
 *  403 -> valid token but access not allowed (unverified email, disabled account, account conflict)
 *  503 -> authentication backend not configured / user lookup unavailable
 * On success req.user = { id (MongoDB _id), email, name, firebaseUid, authProvider } — same shape the
 * existing controllers already rely on.
 */
module.exports = async (req, res, next) => {
  try {
    req.user = await authenticateRequest(req);
    return next();
  } catch (err) {
    if (err && err.status) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('[AUTH MIDDLEWARE] Unexpected authentication error:', err && err.name);
    return res.status(401).json({ error: 'Authentication failed.', code: 'AUTH_FAILED' });
  }
};
