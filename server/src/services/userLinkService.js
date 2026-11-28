/**
 * Links a verified Firebase identity to a MongoDB user record.
 *
 * Order of resolution (never creates duplicates):
 *   1. user with the same firebase_uid
 *   2. user with the same email that has no firebase_uid yet -> LINK (only if the token's email is verified,
 *      otherwise an attacker could pre-register a victim's email and hijack the existing account)
 *   3. otherwise create a new user
 *
 * `UserModel` is injectable so the logic can be unit-tested without MongoDB.
 */

const DEFAULT_USER_MODEL = () => require('../models/User');

class AccountConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AccountConflictError';
    this.code = 'ACCOUNT_CONFLICT';
  }
}

const nameFromToken = (decoded) => {
  const raw = (decoded.name || '').trim();
  if (raw) return raw;
  const prefix = (decoded.email || '').split('@')[0] || 'Patient';
  return prefix.charAt(0).toUpperCase() + prefix.slice(1);
};

const providerOf = (decoded) => (decoded.firebase && decoded.firebase.sign_in_provider) || 'firebase';

const resolveUser = async (decoded, { UserModel } = {}) => {
  const User = UserModel || DEFAULT_USER_MODEL();
  const uid = decoded.uid;
  const email = (decoded.email || '').toLowerCase().trim();

  if (!uid) throw new Error('Token has no uid');
  if (!email) {
    throw Object.assign(new Error('Firebase account has no email address'), { code: 'ACCOUNT_NO_EMAIL' });
  }
  if (decoded.email_verified !== true) {
    // Defensive: the middleware already rejects unverified tokens before calling this.
    throw Object.assign(new Error('Email not verified'), { code: 'EMAIL_NOT_VERIFIED' });
  }

  // 1. Already linked
  let user = await User.findOne({ firebase_uid: uid });
  if (user) return user;

  // 2. Link an existing (legacy) account that has the same verified email
  const byEmail = await User.findOne({ email });
  if (byEmail) {
    if (byEmail.firebase_uid && byEmail.firebase_uid !== uid) {
      throw new AccountConflictError('This email is already linked to a different sign-in account.');
    }
    const linked = await User.findOneAndUpdate(
      { _id: byEmail._id, $or: [{ firebase_uid: null }, { firebase_uid: { $exists: false } }, { firebase_uid: uid }] },
      { $set: { firebase_uid: uid, auth_provider: providerOf(decoded), email_verified: true } },
      { new: true }
    );
    if (linked) return linked;
    // Lost a race with another request that linked it first
    user = await User.findOne({ firebase_uid: uid });
    if (user) return user;
    throw new AccountConflictError('This email is already linked to a different sign-in account.');
  }

  // 3. Create
  try {
    return await User.create({
      firebase_uid: uid,
      email,
      full_name: nameFromToken(decoded),
      auth_provider: providerOf(decoded),
      email_verified: true,
      profile_completed: false
    });
  } catch (err) {
    // Duplicate key from a concurrent first request: return the record that won the race
    if (err && err.code === 11000) {
      const existing = (await User.findOne({ firebase_uid: uid })) || (await User.findOne({ email }));
      if (existing && (!existing.firebase_uid || existing.firebase_uid === uid)) return existing;
      throw new AccountConflictError('This email is already linked to a different sign-in account.');
    }
    throw err;
  }
};

module.exports = { resolveUser, AccountConflictError, nameFromToken };
