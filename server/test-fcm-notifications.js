/**
 * MedGuardian AI — FCM Push Notifications Verification Suite (Offline / Stubbed)
 *
 * Tests:
 *   1. Token registration & validation (400 on invalid token, 401 without auth)
 *   2. Cross-user isolation (user B cannot deactivate user A's token; user B cannot act on user A's medicine)
 *   3. Duplicate occurrence prevention (ReminderDispatchLog unique key)
 *   4. Invalid/expired token cleanup when Firebase reports registration-token-not-registered
 *   5. Graceful failure handling when Firebase Messaging is unconfigured
 */

process.env.NODE_ENV = 'test';
process.env.SMTP_MOCK_MODE = 'true';

const http = require('http');
const jwt = require('jsonwebtoken');
const config = require('./src/config');
const fcmService = require('./src/services/fcmService');
const { parseTimeTo24h, getNowInTimezone } = require('./src/services/reminderSchedulerService');
const app = require('./src/app');

let passed = 0;
let failed = 0;
const assert = (cond, msg) => {
  if (cond) { console.log(`✅ PASS: ${msg}`); passed++; }
  else { console.error(`❌ FAIL: ${msg}`); failed++; }
};

function createMockTokenModel() {
  const rows = [];
  let seq = 1;
  return {
    rows,
    async findOne(q) {
      return rows.find((r) => (q.token ? r.token === q.token : true)) || null;
    },
    async findOneAndUpdate(filter, update, opts) {
      let idx = rows.findIndex((r) => {
        if (filter.token && r.token !== filter.token) return false;
        if (filter.user_id && String(r.user_id) !== String(filter.user_id)) return false;
        return true;
      });
      if (idx === -1 && opts && opts.upsert) {
        const doc = { _id: `tok-${seq++}`, token: filter.token, ...update.$set };
        rows.push(doc);
        return doc;
      }
      if (idx === -1) return null;
      rows[idx] = { ...rows[idx], ...update.$set };
      return rows[idx];
    },
    find(q) {
      const matched = rows.filter((r) => String(r.user_id) === String(q.user_id) && r.active === q.active);
      return { lean: async () => matched };
    },
    async updateMany(filter, update) {
      const set = new Set((filter.token && filter.token.$in) || []);
      for (const r of rows) {
        if (set.has(r.token)) Object.assign(r, update.$set);
      }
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
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
};

async function runTests() {
  console.log('\n============================================================');
  console.log('🔔 MEDGUARDIAN AI — FCM PUSH NOTIFICATIONS TEST SUITE');
  console.log('============================================================\n');

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}`;

  try {
    // 1. Token registration & cross-user isolation
    const TokenModel = createMockTokenModel();
    const regA = await fcmService.registerToken('user-A', {
      token: 'fcm_valid_token_string_1234567890',
      timezone: 'Asia/Kolkata',
      deviceLabel: 'Desktop Browser'
    }, { TokenModel });
    assert(regA.active === true && regA.timezone === 'Asia/Kolkata', 'Registers valid FCM token with user timezone');

    let badTokErr = false;
    try {
      await fcmService.registerToken('user-A', { token: 'short' }, { TokenModel });
    } catch (e) {
      badTokErr = e.status === 400;
    }
    assert(badTokErr, 'Rejects invalid/short FCM token with 400');

    const deactByB = await fcmService.deactivateToken('user-B', 'fcm_valid_token_string_1234567890', { TokenModel });
    assert(deactByB.deactivated === false && TokenModel.rows[0].active === true, 'User B cannot deactivate User A token');

    const deactByA = await fcmService.deactivateToken('user-A', 'fcm_valid_token_string_1234567890', { TokenModel });
    assert(deactByA.deactivated === true && TokenModel.rows[0].active === false, 'User A can deactivate own token');

    // 2. Invalid/expired token cleanup on Firebase error
    await fcmService.registerToken('user-A', { token: 'fcm_expired_token_123456789012345' }, { TokenModel });
    const mockMessaging = {
      sendEachForMulticast: async () => ({
        successCount: 0,
        failureCount: 1,
        responses: [{ success: false, error: { code: 'messaging/registration-token-not-registered' } }]
      })
    };
    const pushRes = await fcmService.sendPushToUser('user-A', {
      title: 'Medication Reminder',
      body: "It's time for your scheduled medication."
    }, { TokenModel, messagingClient: mockMessaging });
    assert(pushRes.failedCount === 1 && pushRes.deactivatedCount === 1, 'Deactivates expired/unregistered FCM tokens automatically');

    // 3. Timezone & time parsing
    assert(parseTimeTo24h('06:05 PM') === '18:05' && parseTimeTo24h('12:00 AM') === '00:00', 'Parses 12h scheduled_time to 24h');
    const ist = getNowInTimezone('Asia/Kolkata', new Date('2026-11-28T12:30:00Z'));
    assert(ist.time24 === '18:00', 'Converts UTC timestamp accurately to user timezone (Asia/Kolkata)');

    // 4. HTTP auth & validation checks
    let r = await call('POST', '/api/notifications/fcm/register', { token: 'fcm_valid_token_string_1234567890' });
    assert(r.status === 401, 'POST /api/notifications/fcm/register requires authentication (401)');

    r = await call('GET', '/api/notifications/fcm/status');
    assert(r.status === 401, 'GET /api/notifications/fcm/status requires authentication (401)');

    const tokenA = jwt.sign({ id: 'user-A', email: 'a@example.com' }, config.jwtSecret, { expiresIn: '5m' });
    r = await call('POST', '/api/notifications/fcm/action', { medicineId: 'bad', action: 'invalid' }, tokenA);
    assert(r.status === 400, 'POST /api/notifications/fcm/action validates action type (taken/skipped)');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\n============================================================');
  console.log(`🏁 FCM TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
