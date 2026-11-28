/**
 * Request authentication shared by authMiddleware (required) and optionalAuthMiddleware.
 *
 * Accepted credentials in `Authorization: Bearer <token>`:
 *   - Firebase ID token (RS256, issuer https://securetoken.google.com/<project>)  -> verified by Firebase Admin
 *   - Legacy MedGuardian JWT (HS256)  -> only while AUTH_ACCEPT_LEGACY_JWT !== 'false' (transition period)
 * The token type is decided from the (unverified) header/issuer ONLY to pick the verifier; each token is then
 * verified with its own method, so a token can never be validated by the wrong key type.
 *
 * Identity is ALWAYS derived from the verified token — never from a body/query/header value sent by the client.
 * Tokens are never logged.
 */

const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const config = require('../config');
const firebaseAdmin = require('../config/firebaseAdmin');
const { resolveUser, nameFromToken } = require('./userLinkService');

class AuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.code = code;
  }
}

const legacyAllowed = () => process.env.AUTH_ACCEPT_LEGACY_JWT !== 'false';
const checkRevoked = () => process.env.FIREBASE_CHECK_REVOKED !== 'false';

const extractBearer = (req) => {
  const header = req.headers && req.headers.authorization;
  if (!header || !/^Bearer\s+\S+$/i.test(header)) return null;
  return header.split(/\s+/)[1];
};

const classify = (token) => {
  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || !decoded.header) return 'invalid';
  const iss = decoded.payload && decoded.payload.iss;
  if (decoded.header.alg === 'RS256' && typeof iss === 'string' && iss.startsWith('https://securetoken.google.com/')) {
    return 'firebase';
  }
  if (decoded.header.alg === 'HS256') return 'legacy';
  return 'invalid';
};

const mapFirebaseError = (err) => {
  const code = (err && err.code) || '';
  if (code === 'auth/id-token-expired') return new AuthError(401, 'AUTH_TOKEN_EXPIRED', 'Session expired. Please sign in again.');
  if (code === 'auth/id-token-revoked') return new AuthError(401, 'AUTH_TOKEN_REVOKED', 'Session was revoked. Please sign in again.');
  if (code === 'auth/user-disabled') return new AuthError(403, 'ACCOUNT_DISABLED', 'This account has been disabled.');
  if (code === 'auth/not-configured') return new AuthError(503, 'AUTH_NOT_CONFIGURED', 'Authentication service is not configured.');
  return new AuthError(401, 'AUTH_TOKEN_INVALID', 'Invalid authentication token.');
};

const authenticateFirebase = async (token) => {
  let decoded;
  try {
    decoded = await firebaseAdmin.verifyIdToken(token, checkRevoked());
  } catch (err) {
    throw mapFirebaseError(err);
  }

  if (decoded.email_verified !== true) {
    throw new AuthError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address to continue.');
  }

  if (mongoose.connection && mongoose.connection.readyState === 1) {
    let user;
    try {
      user = await resolveUser(decoded);
    } catch (err) {
      if (err && err.code === 'ACCOUNT_CONFLICT') throw new AuthError(403, 'ACCOUNT_CONFLICT', err.message);
      if (err && err.code === 'ACCOUNT_NO_EMAIL') throw new AuthError(403, 'ACCOUNT_NO_EMAIL', err.message);
      throw new AuthError(503, 'AUTH_USER_LOOKUP_FAILED', 'Could not load your account. Please try again.');
    }
    return {
      id: String(user._id),
      email: user.email,
      name: user.full_name || nameFromToken(decoded),
      firebaseUid: decoded.uid,
      authProvider: 'firebase'
    };
  }

  // Database offline (local development): identity still comes from the verified token.
  return {
    id: `fb-${decoded.uid}`,
    email: (decoded.email || '').toLowerCase(),
    name: nameFromToken(decoded),
    firebaseUid: decoded.uid,
    authProvider: 'firebase'
  };
};

const authenticateLegacy = (token) => {
  if (!legacyAllowed()) {
    throw new AuthError(401, 'AUTH_LEGACY_DISABLED', 'This session type is no longer supported. Please sign in again.');
  }
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    return { ...payload, authProvider: 'legacy' };
  } catch (err) {
    if (err && err.name === 'TokenExpiredError') {
      throw new AuthError(401, 'AUTH_TOKEN_EXPIRED', 'Session expired. Please sign in again.');
    }
    throw new AuthError(401, 'AUTH_TOKEN_INVALID', 'Invalid authentication token.');
  }
};

/** Returns req.user-shaped object, or throws AuthError. Missing token -> AUTH_TOKEN_MISSING. */
const authenticateRequest = async (req) => {
  const token = extractBearer(req);
  if (!token) throw new AuthError(401, 'AUTH_TOKEN_MISSING', 'Authentication token required. Please sign in.');

  const kind = classify(token);
  if (kind === 'firebase') return authenticateFirebase(token);
  if (kind === 'legacy') return authenticateLegacy(token);
  throw new AuthError(401, 'AUTH_TOKEN_INVALID', 'Invalid authentication token.');
};

module.exports = { authenticateRequest, AuthError, classify, legacyAllowed };
