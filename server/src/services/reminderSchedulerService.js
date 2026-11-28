/**
 * MedGuardian AI — Backend Medication Reminder Scheduler (FCM)
 *
 * Periodically checks active medicine schedules against each user's registered timezone,
 * atomically claims the occurrence in ReminderDispatchLog (preventing duplicates across restarts),
 * and sends a privacy-safe FCM push notification.
 */

const mongoose = require('mongoose');
const Medicine = require('../models/Medicine');
const FcmToken = require('../models/FcmToken');
const ReminderDispatchLog = require('../models/ReminderDispatchLog');
const fcmService = require('./fcmService');
const firebaseAdmin = require('../config/firebaseAdmin');

let intervalHandle = null;

const parseTimeTo24h = (raw) => {
  if (!raw) return null;
  const str = String(raw).trim().toUpperCase();
  const m12 = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (m12) {
    let h = parseInt(m12[1], 10);
    const m = parseInt(m12[2], 10);
    if (m12[3] === 'PM' && h !== 12) h += 12;
    if (m12[3] === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const m24 = str.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    return `${String(parseInt(m24[1], 10)).padStart(2, '0')}:${String(parseInt(m24[2], 10)).padStart(2, '0')}`;
  }
  return null;
};

const getNowInTimezone = (tz, now = new Date()) => {
  const safeTz = fcmService.isValidTimezone(tz) ? tz : 'UTC';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);

  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const hh = map.hour === '24' ? '00' : map.hour;
  return {
    dateKey: `${map.year}-${map.month}-${map.day}`,
    time24: `${hh}:${map.minute}`
  };
};

const runTick = async ({ now = new Date() } = {}) => {
  if (!mongoose.connection || mongoose.connection.readyState !== 1) return { checked: 0, sent: 0 };
  if (!firebaseAdmin.getMessaging()) return { checked: 0, sent: 0 };

  const activeTokens = await FcmToken.find({ active: true }).lean();
  if (!activeTokens.length) return { checked: 0, sent: 0 };

  // Map user_id -> preferred timezone from their most recently seen active token
  const userTzMap = new Map();
  for (const t of activeTokens) {
    const uid = String(t.user_id);
    if (!userTzMap.has(uid)) userTzMap.set(uid, t.timezone || 'UTC');
  }

  const medicines = await Medicine.find({ is_paused: { $ne: true }, is_taken: { $ne: true } }).lean();
  let sent = 0;

  for (const med of medicines) {
    const uid = String(med.user_id);
    if (!userTzMap.has(uid)) continue;

    const sched24 = parseTimeTo24h(med.scheduled_time);
    if (!sched24) continue;

    const { dateKey, time24 } = getNowInTimezone(userTzMap.get(uid), now);
    if (sched24 !== time24) continue;

    const occurrenceKey = `${dateKey}_${sched24}`;
    try {
      await ReminderDispatchLog.create({
        user_id: med.user_id,
        medicine_id: med._id,
        occurrence_key: occurrenceKey
      });
    } catch (err) {
      if (err && err.code === 11000) continue; // Already dispatched for this occurrence
      continue;
    }

    // Privacy-safe notification: never include sensitive medical report details
    const res = await fcmService.sendPushToUser(med.user_id, {
      title: 'Medication Reminder',
      body: "It's time for your scheduled medication.",
      data: {
        medicineId: String(med._id),
        occurrenceKey,
        actionUrl: '/app/medicines'
      }
    });
    if (res.acceptedCount > 0) sent++;
  }

  return { checked: medicines.length, sent };
};

const start = (intervalMs = 30000) => {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    runTick().catch((err) => {
      console.warn('[REMINDER SCHEDULER] Tick note:', err && err.message);
    });
  }, intervalMs);
  if (intervalHandle.unref) intervalHandle.unref();
};

const stop = () => {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
};

module.exports = { start, stop, runTick, parseTimeTo24h, getNowInTimezone };
