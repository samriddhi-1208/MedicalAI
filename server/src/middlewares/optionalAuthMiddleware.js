const { authenticateRequest } = require('../services/authTokenService');

/**
 * Optional authentication for zero-login emergency endpoints (public SOS).
 * A valid token populates req.user; a missing OR invalid token leaves req.user = null so the
 * emergency flow is never blocked by authentication problems.
 */
module.exports = async (req, res, next) => {
  try {
    req.user = await authenticateRequest(req);
  } catch (err) {
    req.user = null;
  }
  next();
};
