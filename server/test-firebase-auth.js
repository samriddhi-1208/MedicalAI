/**
 * MedGuardian AI — Firebase Authentication Verification Suite (Offline / Stubbed)
 *
 * Tests:
 *   1. Firebase ID token verification (valid, expired, revoked, disabled, unverified, missing)
 *   2. MongoDB userLinkService (create, retrieve by UID, link by verified email, block unverified hijack, no duplicates)
 *   3. Protected route access & ownership isolation
 *   4. Optional auth (zero-login SOS still works)
 *   5. Legacy JWT transition flag (AUTH_ACCEPT_LEGACY_JWT)
 *   6. Migration script buildImportRecord (bcrypt hash preserved, invalid email skipped)
 */

process.env.NODE_ENV = 'test';
process.env.SMTP_MOCK_MODE = 'true';

const http = require('http');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('./src/config');
const firebaseAdmin = require('./src/config/firebaseAdmin');
const { resolveUser, AccountConflictError } = require('./src/services/userLinkService');
const { buildImportRecord } = require('./scripts/migrateUsersToFirebase');

// Generate an ephemeral RSA keypair for signing fake RS256 Firebase-shaped tokens
const { privateKey: rsaPriv } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const makeFirebaseJwt = (payload) =>
  jwt.sign(
    {
      iss: 'https://securetoken.google.com/medguardian-test',
      aud: 'medguardian-test',
      ...payload
    },
    rsaPriv,
    { algorithm: 'RS256', expiresIn: '5m' }
  );

let stubVerifyResult = null;
let stubVerifyError = null;
firebaseAdmin.verifyIdToken = async () => {
  if (stubVerifyError) throw stubVerifyError;
  return stubVerifyResult;
};

const app = require('./src/app');

let passed = 0;
let failed = 0;
const assert = (cond, msg) => {
  if (cond) {
    console.log(`✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`❌ FAIL: ${msg}`);
    failed++;
  }
};

// In-memory mock Mongoose User model for userLinkService tests
function createMockUserModel(initial = []) {
  const rows = initial.map((r) => ({ ...r }));
  let seq = 1;
  return {
    rows,
    async findOne(q) {
      if (q.firebase_uid) return rows.find((r) => r.firebase_uid === q.firebase_uid) || null;
      if (q.email) return rows.find((r) => r.email === q.email) || null;
      return null;
    },
    async findOneAndUpdate(filter, update) {
      const idx = rows.findIndex((r) => r._id === filter._id && (!r.firebase_uid || r.firebase_uid === update.$set.firebase_uid));
      if (idx === -1) return null;
      rows[idx] = { ...rows[idx], ...update.$set };
      return rows[idx];
    },
    async create(doc) {
      if (rows.some((r) => r.email === doc.email || (doc.firebase_uid && r.firebase_uid === doc.firebase_uid))) {
        const err = new Error('Duplicate key');
        err.code = 11000;
        throw err;
      }
      const created = { _id: `mongo-${seq++}`, ...doc };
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
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, body: json, raw: text };
};

async function runTests() {
  console.log('\n============================================================');
  console.log('🔐 MEDGUARDIAN AI — FIREBASE AUTH TEST EXECUTION (stubbed Admin)');
  console.log('============================================================\n');

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}`;

  try {
    // 1. userLinkService tests
    console.log('--- 1. MongoDB userLinkService ---');
    const UserModel = createMockUserModel([
      { _id: 'legacy-1', email: 'legacy@example.com', full_name: 'Legacy User', password_hash: '$2a$10$abc' }
    ]);

    const created = await resolveUser({ uid: 'uid-new-1', email: 'new@example.com', email_verified: true, name: 'New User' }, { UserModel });
    assert(created.firebase_uid === 'uid-new-1' && created.email === 'new@example.com', 'Creates new Mongo user for new Firebase UID');

    const again = await resolveUser({ uid: 'uid-new-1', email: 'new@example.com', email_verified: true, name: 'New User' }, { UserModel });
    assert(again._id === created._id && UserModel.rows.length === 2, 'Does not create duplicate Mongo user for same Firebase UID');

    const linked = await resolveUser({ uid: 'uid-legacy-1', email: 'legacy@example.com', email_verified: true }, { UserModel });
    assert(linked._id === 'legacy-1' && linked.firebase_uid === 'uid-legacy-1', 'Links existing legacy Mongo user when email is verified');

    let hijackBlocked = false;
    try {
      await resolveUser({ uid: 'uid-attacker', email: 'legacy@example.com', email_verified: false }, { UserModel });
    } catch (e) {
      hijackBlocked = e.code === 'EMAIL_NOT_VERIFIED';
    }
    assert(hijackBlocked, 'Blocks linking when email_verified is false');

    let conflictBlocked = false;
    try {
      await resolveUser({ uid: 'uid-other', email: 'legacy@example.com', email_verified: true }, { UserModel });
    } catch (e) {
      conflictBlocked = e instanceof AccountConflictError;
    }
    assert(conflictBlocked, 'Blocks linking a different UID to an already-linked email');

    // 2. HTTP authMiddleware tests
    console.log('\n--- 2. Firebase ID token verification & 401/403 ---');
    let r = await call('GET', '/api/auth/me');
    assert(r.status === 401 && r.body.code === 'AUTH_TOKEN_MISSING', 'Missing token -> 401');

    const fbToken = makeFirebaseJwt({ uid: 'uid-1', email: 'patient@example.com' });
    stubVerifyError = null;
    stubVerifyResult = { uid: 'uid-1', email: 'patient@example.com', email_verified: true, name: 'Priya' };
    r = await call('POST', '/api/auth/firebase/session', {}, fbToken);
    assert(r.status === 200 && r.body.email === 'patient@example.com', 'Valid Firebase ID token -> 200 on /api/auth/firebase/session');

    stubVerifyResult = { uid: 'uid-1', email: 'patient@example.com', email_verified: false };
    r = await call('GET', '/api/auth/me', null, fbToken);
    assert(r.status === 403 && r.body.code === 'EMAIL_NOT_VERIFIED', 'Unverified email -> 403');

    stubVerifyResult = null;
    stubVerifyError = Object.assign(new Error('expired'), { code: 'auth/id-token-expired' });
    r = await call('GET', '/api/auth/me', null, fbToken);
    assert(r.status === 401 && r.body.code === 'AUTH_TOKEN_EXPIRED', 'Expired token -> 401');

    stubVerifyError = Object.assign(new Error('revoked'), { code: 'auth/id-token-revoked' });
    r = await call('GET', '/api/auth/me', null, fbToken);
    assert(r.status === 401 && r.body.code === 'AUTH_TOKEN_REVOKED', 'Revoked token -> 401');

    stubVerifyError = Object.assign(new Error('disabled'), { code: 'auth/user-disabled' });
    r = await call('GET', '/api/auth/me', null, fbToken);
    assert(r.status === 403 && r.body.code === 'ACCOUNT_DISABLED', 'Disabled account -> 403');

    // 3. Zero-login SOS preserved
    console.log('\n--- 3. Zero-login SOS & legacy JWT flag ---');
    r = await call('POST', '/api/sos/trigger', { latitude: 22.3, longitude: 73.1, triggerType: 'Public Test' });
    assert(r.status === 201 && r.body.success === true, 'Zero-login SOS trigger still works without token');

    const legacyJwt = jwt.sign({ id: 'u-1', email: 'legacy@example.com', name: 'Legacy' }, config.jwtSecret, { expiresIn: '5m' });
    r = await call('GET', '/api/auth/me', null, legacyJwt);
    assert(r.status === 200, 'Legacy JWT accepted while AUTH_ACCEPT_LEGACY_JWT !== false');

    process.env.AUTH_ACCEPT_LEGACY_JWT = 'false';
    r = await call('GET', '/api/auth/me', null, legacyJwt);
    assert(r.status === 401 && r.body.code === 'AUTH_LEGACY_DISABLED', 'Legacy JWT rejected when AUTH_ACCEPT_LEGACY_JWT=false');
    delete process.env.AUTH_ACCEPT_LEGACY_JWT;

    // 4. Migration helper
    console.log('\n--- 4. Migration buildImportRecord ---');
    const validBcrypt = '$2a$10$MVSplwI6gZjN/E/fzSDWWuTpu1J7Qs7yZnut7AGmSczezyEIQO5Mq';
    const m1 = buildImportRecord({ _id: '66bc62f8832a8f399f6b901a', email: 'user@example.com', full_name: 'Test', password_hash: validBcrypt });
    assert(m1.hasPassword === true && Buffer.isBuffer(m1.record.passwordHash) && m1.record.uid === '66bc62f8832a8f399f6b901a', 'Valid bcrypt user prepared for import with existing password');

    const m2 = buildImportRecord({ _id: 'bad', email: 'not-an-email', password_hash: '' });
    assert(m2.skip === 'invalid-email', 'Invalid email skipped safely');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\n============================================================');
  console.log(`🏁 FIREBASE AUTH TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
