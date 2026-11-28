#!/usr/bin/env node
/**
 * One-time migration: legacy MongoDB users (bcrypt) -> Firebase Authentication.
 *
 *   node scripts/migrateUsersToFirebase.js            # DRY RUN (default): changes nothing, prints a plan
 *   node scripts/migrateUsersToFirebase.js --apply    # performs the migration
 *   node scripts/migrateUsersToFirebase.js --apply --limit 25
 *
 * Needs (in server/.env or the shell): MONGODB_URI, FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY.
 *
 * What it does for every Mongo user that has no firebase_uid:
 *   - imports the user into Firebase with their EXISTING bcrypt hash, so they keep their current password
 *     (no password reset needed). Firebase UID = the Mongo _id string, which makes re-runs idempotent.
 *   - users without a usable hash are imported without a password (they use "Forgot password" once).
 *   - writes firebase_uid back onto the SAME Mongo document. Nothing is deleted; reports, medicines, vitals,
 *     emergency contacts etc. are never touched (they keep referencing the same Mongo _id).
 *   - if a Firebase account with that email already exists: it is linked ONLY if its email is verified;
 *     otherwise it is reported as a conflict and skipped (it may have been pre-registered by someone else).
 *
 * Output contains counts only — never emails, hashes or keys.
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const BCRYPT_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const BATCH_SIZE = 500;

const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || ''));

/** Pure: builds the Firebase import record for one Mongo user, or reports why it must be skipped. */
const buildImportRecord = (user) => {
  const email = String(user.email || '').toLowerCase().trim();
  if (!isEmail(email)) return { skip: 'invalid-email' };

  const record = {
    uid: String(user._id),
    email,
    emailVerified: false, // users confirm their email once through Firebase
    displayName: user.full_name || undefined,
    disabled: false
  };

  const hash = String(user.password_hash || '');
  if (BCRYPT_RE.test(hash)) {
    record.passwordHash = Buffer.from(hash);
    return { record, hasPassword: true };
  }
  return { record, hasPassword: false };
};

const run = async ({ apply = false, limit = 0 } = {}) => {
  const mongoose = require('mongoose');
  const User = require('../src/models/User');
  const firebaseAdmin = require('../src/config/firebaseAdmin');

  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set.');
  if (!firebaseAdmin.isConfigured()) throw new Error('FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY are not set.');
  const auth = firebaseAdmin.getAuth();
  if (!auth) throw new Error('Firebase Admin could not be initialised. Check the credentials.');

  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });

  const stats = { scanned: 0, toImport: 0, withPassword: 0, withoutPassword: 0, linkedExisting: 0, conflicts: 0, skippedInvalid: 0, imported: 0, importFailed: 0 };

  try {
    const query = User.find({ $or: [{ firebase_uid: null }, { firebase_uid: { $exists: false } }] }).sort({ _id: 1 });
    if (limit > 0) query.limit(limit);
    const users = await query.lean();
    stats.scanned = users.length;

    const pending = []; // { user, record }
    for (const user of users) {
      const built = buildImportRecord(user);
      if (built.skip) { stats.skippedInvalid++; continue; }

      let existing = null;
      try {
        existing = await auth.getUserByEmail(built.record.email);
      } catch (err) {
        if (!err || err.code !== 'auth/user-not-found') throw err;
      }

      if (existing) {
        if (existing.emailVerified) {
          stats.linkedExisting++;
          if (apply) {
            await User.updateOne(
              { _id: user._id, $or: [{ firebase_uid: null }, { firebase_uid: { $exists: false } }] },
              { $set: { firebase_uid: existing.uid, email_verified: true } }
            );
          }
        } else {
          stats.conflicts++; // unverified pre-existing Firebase account: do not link automatically
        }
        continue;
      }

      stats.toImport++;
      built.hasPassword ? stats.withPassword++ : stats.withoutPassword++;
      pending.push({ user, record: built.record });
    }

    if (apply) {
      for (let i = 0; i < pending.length; i += BATCH_SIZE) {
        const batch = pending.slice(i, i + BATCH_SIZE);
        const withHash = batch.filter((b) => b.record.passwordHash);
        const withoutHash = batch.filter((b) => !b.record.passwordHash);

        const importGroup = async (group, options) => {
          if (group.length === 0) return;
          const result = await auth.importUsers(group.map((g) => g.record), options);
          const failedIdx = new Set((result.errors || []).map((e) => e.index));
          stats.importFailed += failedIdx.size;
          for (let idx = 0; idx < group.length; idx++) {
            if (failedIdx.has(idx)) continue;
            const { user, record } = group[idx];
            await User.updateOne(
              { _id: user._id },
              { $set: { firebase_uid: record.uid, auth_provider: 'password', email_verified: false } }
            );
            stats.imported++;
          }
        };

        await importGroup(withHash, { hash: { algorithm: 'BCRYPT' } });
        await importGroup(withoutHash, undefined);
      }
    }
  } finally {
    await mongoose.disconnect().catch(() => {});
  }

  return stats;
};

module.exports = { buildImportRecord, run };

if (require.main === module) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx >= 0 ? parseInt(args[limitIdx + 1], 10) || 0 : 0;

  console.log(apply ? 'MODE: APPLY (changes will be written)' : 'MODE: DRY RUN (no changes). Re-run with --apply to migrate.');
  run({ apply, limit })
    .then((stats) => {
      console.log('Result (counts only):');
      console.table(stats);
      if (!apply) console.log('Nothing was changed.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration aborted:', err && err.code ? err.code : err && err.message ? err.message : 'unknown error');
      process.exit(1);
    });
}
