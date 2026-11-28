/**
 * MedGuardian AI — Firebase Cloud Messaging (FCM) Service
 *
 * Manages per-user FCM device tokens and dispatches push notifications via Firebase Admin SDK.
 * - Never exposes raw tokens or Firebase Admin credentials.
 * - Automatically deactivates invalid/expired tokens reported by Firebase.
 * - Never claims guaranteed end-device delivery; reports only Firebase acceptance vs failure counts.
 */

const mongoose = require('mongoose');
const FcmToken = require('../models/FcmToken');
const firebaseAdmin = require('../config/firebaseAdmin');

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential'
]);

const isDbReady = () => mongoose.connection && mongoose.connection.readyState === 1;

const isValidTimezone = (tz) => {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch (_) {
    return false;
  }
};

const registerToken = async (userId, { token, timezone, deviceLabel } = {}, { TokenModel } = {}) => {
  const Model = TokenModel || FcmToken;
  const cleanToken = String(token || '').trim();
  if (!cleanToken || cleanToken.length < 20) {
    throw Object.assign(new Error('A valid FCM registration token is required.'), { status: 400, code: 'FCM_INVALID_TOKEN' });
  }

  const safeTz = isValidTimezone(timezone) ? timezone.trim() : 'UTC';
  const safeLabel = String(deviceLabel || 'Web Browser').slice(0, 60).trim() || 'Web Browser';

  const existing = await Model.findOne({ token: cleanToken });
  if (existing && String(existing.user_id) !== String(userId)) {
    // Re-assigning a shared browser token to the newly authenticated user on this device
    existing.user_id = userId;
  }

  const doc = await Model.findOneAndUpdate(
    { token: cleanToken },
    {
      $set: {
        user_id: userId,
        timezone: safeTz,
        device_label: safeLabel,
        active: true,
        last_seen_at: new Date()
      }
    },
    { upsert: true, new: true }
  );

  return {
    id: String(doc._id || doc.id || ''),
    timezone: doc.timezone,
    deviceLabel: doc.device_label,
    active: Boolean(doc.active),
    lastSeenAt: doc.last_seen_at
  };
};

const deactivateToken = async (userId, token, { TokenModel } = {}) => {
  const Model = TokenModel || FcmToken;
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    throw Object.assign(new Error('FCM token is required.'), { status: 400, code: 'FCM_TOKEN_REQUIRED' });
  }

  // Only deactivate if owned by this authenticated user
  const updated = await Model.findOneAndUpdate(
    { token: cleanToken, user_id: userId },
    { $set: { active: false, last_seen_at: new Date() } },
    { new: true }
  );

  return { deactivated: Boolean(updated) };
};

const listUserTokens = async (userId, { TokenModel } = {}) => {
  const Model = TokenModel || FcmToken;
  const rows = await Model.find({ user_id: userId, active: true }).lean();
  return rows.map((r) => ({
    id: String(r._id || ''),
    timezone: r.timezone || 'UTC',
    deviceLabel: r.device_label || 'Web Browser',
    active: Boolean(r.active),
    lastSeenAt: r.last_seen_at
  }));
};

const sendPushToUser = async (userId, { title, body, data = {} }, { TokenModel, messagingClient } = {}) => {
  const Model = TokenModel || FcmToken;
  const messaging = messagingClient || firebaseAdmin.getMessaging();
  if (!messaging) {
    return {
      acceptedCount: 0,
      failedCount: 0,
      deactivatedCount: 0,
      error: 'Firebase Messaging is not configured on the server.'
    };
  }

  const activeTokens = await Model.find({ user_id: userId, active: true }).lean();
  if (!activeTokens || activeTokens.length === 0) {
    return { acceptedCount: 0, failedCount: 0, deactivatedCount: 0, noTokens: true };
  }

  const tokens = activeTokens.map((t) => t.token);
  const stringData = {};
  for (const [k, v] of Object.entries(data || {})) {
    stringData[k] = String(v ?? '');
  }

  const response = await messaging.sendEachForMulticast({
    tokens,
    notification: { title, body },
    data: stringData,
    webpush: {
      notification: {
        title,
        body,
        requireInteraction: true,
        actions: [
          { action: 'taken', title: 'Taken' },
          { action: 'skipped', title: 'Skipped' }
        ]
      }
    }
  });

  let deactivatedCount = 0;
  const invalidTokens = [];
  (response.responses || []).forEach((res, idx) => {
    if (!res.success && res.error && INVALID_TOKEN_CODES.has(res.error.code)) {
      invalidTokens.push(tokens[idx]);
    }
  });

  if (invalidTokens.length > 0) {
    await Model.updateMany(
      { token: { $in: invalidTokens } },
      { $set: { active: false, last_seen_at: new Date() } }
    );
    deactivatedCount = invalidTokens.length;
  }

  return {
    acceptedCount: response.successCount || 0,
    failedCount: response.failureCount || 0,
    deactivatedCount
  };
};

module.exports = {
  isDbReady,
  isValidTimezone,
  registerToken,
  deactivateToken,
  listUserTokens,
  sendPushToUser,
  INVALID_TOKEN_CODES
};
