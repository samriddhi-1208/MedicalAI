/**
 * MedGuardian AI — Centralized Subscription & Usage Tracking Service
 *
 * - Every new user defaults to 'free'.
 * - Expired subscriptions automatically fall back to 'free' (without blocking old reports).
 * - Fails closed to 'free' when database is offline.
 */

const mongoose = require('mongoose');
const Subscription = require('../models/Subscription');

const getLimits = (plan) => {
  const freeStorageMb = parseInt(process.env.FREE_STORAGE_LIMIT_MB || '25', 10);
  const premStorageMb = parseInt(process.env.PREMIUM_STORAGE_LIMIT_MB || '500', 10);
  const freeAiDaily = parseInt(process.env.FREE_AI_DAILY_LIMIT || '20', 10);
  const premAiDaily = parseInt(process.env.PREMIUM_AI_DAILY_LIMIT || '200', 10);

  if (plan === 'premium') {
    return {
      storageBytes: premStorageMb * 1024 * 1024,
      storageMb: premStorageMb,
      aiDailyRequests: premAiDaily
    };
  }
  return {
    storageBytes: freeStorageMb * 1024 * 1024,
    storageMb: freeStorageMb,
    aiDailyRequests: freeAiDaily
  };
};

const isDbReady = () => mongoose.connection && mongoose.connection.readyState === 1;

const resolveEffectivePlan = (subDoc, now = new Date()) => {
  if (!subDoc) return { plan: 'free', status: 'active', isPremium: false };
  const isExpired = subDoc.expires_at && new Date(subDoc.expires_at) <= now;
  if (subDoc.plan === 'premium' && subDoc.status === 'active' && !isExpired) {
    return { plan: 'premium', status: 'active', isPremium: true };
  }
  return {
    plan: 'free',
    status: isExpired ? 'expired' : (subDoc.status || 'active'),
    isPremium: false
  };
};

const getEffectiveSubscription = async (userId, { SubModel } = {}) => {
  const Model = SubModel || Subscription;
  if (!SubModel && !isDbReady()) {
    // Fail closed to free when DB is offline
    return {
      plan: 'free',
      isPremium: false,
      status: 'active',
      startedAt: null,
      expiresAt: null,
      usage: { storageUsedBytes: 0, aiRequestsToday: 0 },
      limits: getLimits('free')
    };
  }

  let sub = await Model.findOne({ user_id: userId });
  if (!sub) {
    sub = await Model.create({ user_id: userId, plan: 'free', status: 'active' });
  }

  const effective = resolveEffectivePlan(sub);
  if (sub.plan === 'premium' && !effective.isPremium && sub.status === 'active') {
    sub.plan = 'free';
    sub.status = 'expired';
    await sub.save();
  }

  const today = new Date().toISOString().split('T')[0];
  const monthKey = today.slice(0, 7);
  const aiToday = sub.ai_window_date === today ? (sub.ai_requests_today || 0) : 0;
  const aiMonth = sub.ai_month_key === monthKey ? (sub.ai_requests_month || 0) : 0;

  return {
    plan: effective.plan,
    isPremium: effective.isPremium,
    status: effective.status,
    startedAt: sub.started_at || null,
    expiresAt: sub.expires_at || null,
    usage: {
      storageUsedBytes: sub.storage_used_bytes || 0,
      aiRequestsToday: aiToday,
      aiRequestsMonth: aiMonth,
      aiFailedRequests: sub.ai_failed_requests || 0
    },
    limits: getLimits(effective.plan)
  };
};

const trackAiUsage = async (userId, { SubModel } = {}) => {
  const Model = SubModel || Subscription;
  if (!SubModel && !isDbReady()) return { allowed: true };

  const subInfo = await getEffectiveSubscription(userId, { SubModel: Model });
  const today = new Date().toISOString().split('T')[0];
  const monthKey = today.slice(0, 7);
  if (subInfo.usage.aiRequestsToday >= subInfo.limits.aiDailyRequests) {
    return { allowed: false, limit: subInfo.limits.aiDailyRequests };
  }

  await Model.findOneAndUpdate(
    { user_id: userId },
    {
      $set: {
        ai_window_date: today,
        ai_month_key: monthKey
      },
      $inc: {
        ai_requests_today: subInfo.usage.aiRequestsToday === 0 ? 1 : 1,
        ai_requests_month: 1
      }
    },
    { upsert: true }
  );
  return { allowed: true };
};

const trackFailedAiUsage = async (userId, { SubModel } = {}) => {
  const Model = SubModel || Subscription;
  if (!SubModel && !isDbReady()) return;
  await Model.findOneAndUpdate(
    { user_id: userId },
    { $inc: { ai_failed_requests: 1 } },
    { upsert: true }
  );
};

const checkStorageQuota = async (userId, incomingBytes, { SubModel } = {}) => {
  const Model = SubModel || Subscription;
  const bytes = Math.max(0, Number(incomingBytes) || 0);
  const subInfo = await getEffectiveSubscription(userId, { SubModel: Model });
  const projected = subInfo.usage.storageUsedBytes + bytes;
  if (projected > subInfo.limits.storageBytes) {
    return {
      allowed: false,
      usedBytes: subInfo.usage.storageUsedBytes,
      limitBytes: subInfo.limits.storageBytes,
      limitMb: subInfo.limits.storageMb,
      plan: subInfo.plan
    };
  }
  return {
    allowed: true,
    usedBytes: subInfo.usage.storageUsedBytes,
    limitBytes: subInfo.limits.storageBytes,
    limitMb: subInfo.limits.storageMb,
    plan: subInfo.plan
  };
};

const reserveStorageQuota = async (userId, incomingBytes, { SubModel } = {}) => {
  const Model = SubModel || Subscription;
  const bytes = Math.max(0, Number(incomingBytes) || 0);
  const subInfo = await getEffectiveSubscription(userId, { SubModel: Model });
  if (!SubModel && !isDbReady()) {
    return { allowed: true, usedBytes: 0, limitBytes: subInfo.limits.storageBytes, limitMb: subInfo.limits.storageMb, plan: subInfo.plan };
  }

  // Atomic conditional update prevents concurrent uploads from exceeding quota
  const updated = await Model.findOneAndUpdate(
    {
      user_id: userId,
      $expr: { $lte: [{ $add: [{ $ifNull: ['$storage_used_bytes', 0] }, bytes] }, subInfo.limits.storageBytes] }
    },
    { $inc: { storage_used_bytes: bytes } },
    { new: true }
  );

  if (!updated) {
    return {
      allowed: false,
      usedBytes: subInfo.usage.storageUsedBytes,
      limitBytes: subInfo.limits.storageBytes,
      limitMb: subInfo.limits.storageMb,
      plan: subInfo.plan
    };
  }

  return {
    allowed: true,
    usedBytes: updated.storage_used_bytes,
    limitBytes: subInfo.limits.storageBytes,
    limitMb: subInfo.limits.storageMb,
    plan: subInfo.plan
  };
};

const trackStorageUsage = async (userId, bytesDelta, { SubModel } = {}) => {
  const Model = SubModel || Subscription;
  const delta = Number(bytesDelta) || 0;
  if ((!SubModel && !isDbReady()) || delta === 0) return;

  if (delta < 0) {
    // Decrement on report deletion, clamped at 0
    const sub = await Model.findOne({ user_id: userId });
    if (!sub) return;
    const nextBytes = Math.max(0, (sub.storage_used_bytes || 0) + delta);
    await Model.updateOne({ user_id: userId }, { $set: { storage_used_bytes: nextBytes } });
    return;
  }

  await Model.findOneAndUpdate(
    { user_id: userId },
    { $inc: { storage_used_bytes: delta } },
    { upsert: true }
  );
};

const activatePremiumPlan = async (userId, { days = 30, SubModel } = {}) => {
  const Model = SubModel || Subscription;
  const now = new Date();
  let sub = await Model.findOne({ user_id: userId });
  if (!sub) {
    sub = await Model.create({ user_id: userId, plan: 'free', status: 'active' });
  }

  // Extend from current expires_at if still active in the future; otherwise start from now
  const baseDate =
    sub.plan === 'premium' && sub.status === 'active' && sub.expires_at && new Date(sub.expires_at) > now
      ? new Date(sub.expires_at)
      : now;

  const newExpiry = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);
  sub.plan = 'premium';
  sub.status = 'active';
  if (!sub.started_at || baseDate === now) sub.started_at = now;
  sub.expires_at = newExpiry;
  await sub.save();

  return {
    plan: sub.plan,
    status: sub.status,
    startedAt: sub.started_at,
    expiresAt: sub.expires_at
  };
};

module.exports = {
  getLimits,
  resolveEffectivePlan,
  getEffectiveSubscription,
  trackAiUsage,
  trackFailedAiUsage,
  checkStorageQuota,
  reserveStorageQuota,
  trackStorageUsage,
  activatePremiumPlan
};
