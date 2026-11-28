const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const fcmService = require('../services/fcmService');
const Medicine = require('../models/Medicine');
const MedicineLog = require('../models/MedicineLog');

// Register or refresh an FCM device token for the authenticated user
router.post('/fcm/register', authMiddleware, async (req, res, next) => {
  try {
    if (!fcmService.isDbReady()) {
      return res.status(503).json({ error: 'Database unavailable. Please try again later.' });
    }
    const { token, timezone, deviceLabel } = req.body || {};
    const record = await fcmService.registerToken(req.user.id, { token, timezone, deviceLabel });
    return res.status(200).json({ success: true, device: record });
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

// Deactivate an FCM device token owned by the authenticated user
router.post('/fcm/deactivate', authMiddleware, async (req, res, next) => {
  try {
    if (!fcmService.isDbReady()) {
      return res.status(503).json({ error: 'Database unavailable. Please try again later.' });
    }
    const { token } = req.body || {};
    const result = await fcmService.deactivateToken(req.user.id, token);
    return res.json({ success: true, ...result });
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

// Sanitized status of the authenticated user's registered push devices (never returns raw tokens)
router.get('/fcm/status', authMiddleware, async (req, res, next) => {
  try {
    if (!fcmService.isDbReady()) {
      return res.json({ enabled: false, devices: [] });
    }
    const devices = await fcmService.listUserTokens(req.user.id);
    return res.json({ enabled: devices.length > 0, devices });
  } catch (err) {
    return next(err);
  }
});

// Handle Taken / Skipped action from a medication reminder notification
router.post('/fcm/action', authMiddleware, async (req, res, next) => {
  try {
    const { medicineId, action } = req.body || {};
    if (!medicineId || !['taken', 'skipped'].includes(action)) {
      return res.status(400).json({ error: 'Valid medicineId and action (taken or skipped) are required.' });
    }
    if (!fcmService.isDbReady() || !mongoose.Types.ObjectId.isValid(medicineId)) {
      return res.status(404).json({ error: 'Medicine record not found.' });
    }

    const med = await Medicine.findOne({ _id: medicineId, user_id: req.user.id });
    if (!med) {
      return res.status(404).json({ error: 'Medicine not found or access denied.' });
    }

    if (action === 'taken') {
      med.is_taken = true;
      med.last_taken_at = new Date();
      if (typeof med.pills_remaining === 'number' && med.pills_remaining > 0) {
        med.pills_remaining -= 1;
      }
      await med.save();
    }

    await MedicineLog.create({
      medicine_id: med._id,
      taken_at: new Date(),
      status: action === 'taken' ? 'Taken' : 'Skipped'
    });

    return res.json({ success: true, medicineId: String(med._id), status: action });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
