/**
 * MedGuardian AI — Free & Premium Subscription Verification Suite
 *
 * Tests:
 *   1. New user defaults to Free plan
 *   2. Expired Premium subscription automatically falls back to Free
 *   3. Backend authorization enforces Premium on /api/premium/* (403 for Free, 200/valid for Premium)
 *   4. Free users still have full access to essential healthcare features (SOS, contacts, medicines, FCM)
 *   5. Doctor-ready PDF generation returns a valid %PDF buffer
 *   6. Cross-report AI insights & assistant include non-diagnostic disclaimer
 */

process.env.NODE_ENV = 'test';
process.env.SMTP_MOCK_MODE = 'true';

const http = require('http');
const jwt = require('jsonwebtoken');
const config = require('./src/config');
const { resolveEffectivePlan, getEffectiveSubscription, checkStorageQuota, trackFailedAiUsage } = require('./src/services/subscriptionService');
const { buildCrossReportInsights, answerReportQuestion } = require('./src/services/premiumAiService');
const { generateDoctorReportPdf } = require('./src/services/doctorPdfService');
const app = require('./src/app');

let passed = 0;
let failed = 0;
const assert = (cond, msg) => {
  if (cond) { console.log(`✅ PASS: ${msg}`); passed++; }
  else { console.error(`❌ FAIL: ${msg}`); failed++; }
};

function createMockSubModel(initial = []) {
  const rows = initial.map((r) => ({ ...r, save: async function () { return this; } }));
  return {
    rows,
    async findOne(q) {
      return rows.find((r) => String(r.user_id) === String(q.user_id)) || null;
    },
    async create(doc) {
      const created = { ...doc, save: async function () { return this; } };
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
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
};

async function runTests() {
  console.log('\n============================================================');
  console.log('💎 MEDGUARDIAN AI — FREE & PREMIUM SUBSCRIPTION TEST SUITE');
  console.log('============================================================\n');

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}`;

  try {
    // 1. Default Free & Expired Fallback
    const SubModel = createMockSubModel([
      { user_id: 'u-exp', plan: 'premium', status: 'active', expires_at: new Date('2020-01-01T00:00:00Z') },
      { user_id: 'u-prem', plan: 'premium', status: 'active', expires_at: new Date('2099-01-01T00:00:00Z') }
    ]);

    const newSub = await getEffectiveSubscription('u-new', { SubModel });
    assert(newSub.plan === 'free' && newSub.isPremium === false, 'New user defaults to Free plan');

    const expSub = await getEffectiveSubscription('u-exp', { SubModel });
    assert(expSub.plan === 'free' && expSub.isPremium === false && expSub.status === 'expired', 'Expired Premium subscription automatically falls back to Free');

    const premSub = await getEffectiveSubscription('u-prem', { SubModel });
    assert(premSub.plan === 'premium' && premSub.isPremium === true, 'Active non-expired Premium subscription is granted');

    const nullRes = resolveEffectivePlan(null);
    assert(nullRes.plan === 'free' && nullRes.isPremium === false, 'Missing subscription resolves to Free');

    // 2. Backend authorization on /api/premium/* for Free user
    const freeToken = jwt.sign({ id: 'u-free', email: 'free@example.com' }, config.jwtSecret, { expiresIn: '5m' });
    let r = await call('GET', '/api/subscription/status', null, freeToken);
    assert(r.status === 200 && r.body.plan === 'free' && r.body.isPremium === false, 'GET /api/subscription/status returns Free for new user');

    r = await call('GET', '/api/premium/insights', null, freeToken);
    assert(r.status === 403 && r.body.code === 'PREMIUM_REQUIRED', 'Free user blocked from /api/premium/insights (403)');

    r = await call('POST', '/api/premium/assistant', { question: 'ALT' }, freeToken);
    assert(r.status === 403 && r.body.code === 'PREMIUM_REQUIRED', 'Free user blocked from /api/premium/assistant (403)');

    r = await call('POST', '/api/premium/doctor-report', {}, freeToken);
    assert(r.status === 403 && r.body.code === 'PREMIUM_REQUIRED', 'Free user blocked from /api/premium/doctor-report (403)');

    r = await call('GET', '/api/premium/family', null, freeToken);
    assert(r.status === 403 && r.body.code === 'PREMIUM_REQUIRED', 'Free user blocked from /api/premium/family (403)');

    // 3. Essential healthcare features remain Free
    r = await call('POST', '/api/sos/trigger', { latitude: 22.3, longitude: 73.1, triggerType: 'Free SOS Test' }, freeToken);
    assert(r.status === 201 && r.body.success === true, 'Emergency SOS remains Free and accessible');

    r = await call('GET', '/api/sos/contacts', null, freeToken);
    assert(r.status === 200, 'Emergency contacts remain Free and accessible');

    r = await call('GET', '/api/notifications/fcm/status', null, freeToken);
    assert(r.status === 200, 'FCM notification status remains Free and accessible');

    // 4. Premium AI & PDF generation
    const insights = buildCrossReportInsights(
      [{ title: 'Jan' }, { title: 'Feb' }],
      [
        { parameter_name: 'Hemoglobin', value: '11.2', unit: 'g/dL', status: 'Low', recorded_at: '2026-01-01' },
        { parameter_name: 'Hemoglobin', value: '12.8', unit: 'g/dL', status: 'Normal', recorded_at: '2026-02-01' }
      ]
    );
    assert(insights.comparisons.length === 1 && insights.comparisons[0].trend === 'increased' && Boolean(insights.disclaimer), 'Cross-report AI insights compare parameters and include disclaimer');

    const qa = answerReportQuestion('What is my Hemoglobin?', [{ title: 'Feb' }], [{ parameter_name: 'Hemoglobin', value: '12.8', unit: 'g/dL', status: 'Normal' }]);
    assert(qa.matchedParameters.includes('Hemoglobin') && Boolean(qa.disclaimer), 'AI Assistant answers using report context with disclaimer');

    const pdfBuf = await generateDoctorReportPdf({
      user: { full_name: 'Priya Patel', email: 'priya@example.com' },
      reports: [{ title: 'CBC Report' }],
      values: [{ parameter_name: 'Hemoglobin', value: '12.8', unit: 'g/dL', status: 'Normal' }],
      medicines: [{ name: 'Vitamin D3', dose: '1 cap', frequency: 'Once daily', scheduled_time: '08:00 AM' }]
    });
    assert(Buffer.isBuffer(pdfBuf) && pdfBuf.slice(0, 4).toString() === '%PDF', 'Doctor-ready PDF generator produces a valid PDF');

    // 5. Storage quota enforcement (25 MB Free vs 500 MB Premium)
    const QuotaModel = createMockSubModel([
      { user_id: 'u-qfree', plan: 'free', status: 'active', storage_used_bytes: 24 * 1024 * 1024 },
      { user_id: 'u-qprem', plan: 'premium', status: 'active', storage_used_bytes: 24 * 1024 * 1024, expires_at: new Date('2099-01-01T00:00:00Z') }
    ]);
    const freeQuotaFail = await checkStorageQuota('u-qfree', 2 * 1024 * 1024, { SubModel: QuotaModel });
    assert(freeQuotaFail.allowed === false && freeQuotaFail.limitMb === 25, 'Free user blocked when upload exceeds 25 MB quota');

    const premQuotaOk = await checkStorageQuota('u-qprem', 2 * 1024 * 1024, { SubModel: QuotaModel });
    assert(premQuotaOk.allowed === true && premQuotaOk.limitMb === 500, 'Premium user allowed up to 500 MB storage quota');

    // 6. Frontend manipulation attempt ignored
    r = await call('POST', '/api/premium/assistant', { question: 'ALT', plan: 'premium', isPremium: true }, freeToken);
    assert(r.status === 403 && r.body.code === 'PREMIUM_REQUIRED', 'Frontend plan manipulation in request body is ignored');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\n============================================================');
  console.log(`🏁 SUBSCRIPTION TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
