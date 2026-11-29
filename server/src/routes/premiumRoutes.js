const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const requirePremium = require('../middlewares/requirePremium');
const Report = require('../models/Report');
const ReportValue = require('../models/ReportValue');
const Medicine = require('../models/Medicine');
const User = require('../models/User');
const FamilyMember = require('../models/FamilyMember');
const { buildCrossReportInsights, answerReportQuestion } = require('../services/premiumAiService');
const { generateDoctorReportPdf } = require('../services/doctorPdfService');
const { trackAiUsage, trackFailedAiUsage } = require('../services/subscriptionService');

const isDbReady = () => mongoose.connection && mongoose.connection.readyState === 1;

// All Premium routes require authentication + verified server-side Premium subscription
router.use(authMiddleware, requirePremium);

// A. Advanced AI Health Insights (cross-report comparison + doctor questions)
router.get('/insights', async (req, res, next) => {
  try {
    const usageCheck = await trackAiUsage(req.user.id);
    if (!usageCheck.allowed) {
      return res.status(429).json({ error: `Daily AI request limit (${usageCheck.limit}) reached.` });
    }
    const reports = isDbReady() ? await Report.find({ user_id: req.user.id }).sort({ created_at: -1 }).lean() : [];
    const reportIds = reports.map((r) => r._id);
    const values = isDbReady() && reportIds.length
      ? await ReportValue.find({ report_id: { $in: reportIds } }).lean()
      : [];
    return res.json(buildCrossReportInsights(reports, values));
  } catch (err) {
    await trackFailedAiUsage(req.user.id).catch(() => {});
    return next(err);
  }
});

// B. Advanced Health Analytics (yearly/multi-parameter summary)
router.get('/analytics', async (req, res, next) => {
  try {
    const reports = isDbReady() ? await Report.find({ user_id: req.user.id }).sort({ created_at: 1 }).lean() : [];
    const reportIds = reports.map((r) => r._id);
    const values = isDbReady() && reportIds.length
      ? await ReportValue.find({ report_id: { $in: reportIds } }).lean()
      : [];
    return res.json({
      totalReports: reports.length,
      totalParameters: values.length,
      insights: buildCrossReportInsights(reports, values)
    });
  } catch (err) {
    return next(err);
  }
});

// C. Doctor-ready Consolidated PDF Report
router.post('/doctor-report', async (req, res, next) => {
  try {
    const user = isDbReady() && mongoose.Types.ObjectId.isValid(req.user.id)
      ? await User.findById(req.user.id).lean()
      : req.user;
    const reports = isDbReady() ? await Report.find({ user_id: req.user.id }).sort({ created_at: -1 }).lean() : [];
    const reportIds = reports.map((r) => r._id);
    const values = isDbReady() && reportIds.length
      ? await ReportValue.find({ report_id: { $in: reportIds } }).lean()
      : [];
    const medicines = isDbReady() ? await Medicine.find({ user_id: req.user.id }).lean() : [];

    const pdfBuffer = await generateDoctorReportPdf({ user, reports, values, medicines });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="MedGuardian_Doctor_Report.pdf"');
    return res.send(pdfBuffer);
  } catch (err) {
    return next(err);
  }
});

// D. Family Health Management (strict owner_user_id isolation + consent check)
router.get('/family', async (req, res, next) => {
  try {
    if (!isDbReady()) return res.json({ members: [] });
    const members = await FamilyMember.find({ owner_user_id: req.user.id }).sort({ created_at: -1 }).lean();
    return res.json({ members });
  } catch (err) {
    return next(err);
  }
});

router.post('/family', async (req, res, next) => {
  try {
    const { name, relation, age, gender, consentConfirmed } = req.body || {};
    if (!name || !String(name).trim() || !relation || !String(relation).trim()) {
      return res.status(400).json({ error: 'Family member name and relation are required.' });
    }
    if (consentConfirmed !== true) {
      return res.status(400).json({ error: 'Explicit authorization and consent confirmation is required.' });
    }
    if (!isDbReady()) {
      return res.status(503).json({ error: 'Database unavailable.' });
    }
    const created = await FamilyMember.create({
      owner_user_id: req.user.id,
      name: String(name).trim(),
      relation: String(relation).trim(),
      age: age ? Number(age) : null,
      gender: gender || 'Not Specified',
      consent_confirmed: true
    });
    return res.status(201).json({ member: created });
  } catch (err) {
    return next(err);
  }
});

router.delete('/family/:id', async (req, res, next) => {
  try {
    if (!isDbReady() || !mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Family profile not found.' });
    }
    const deleted = await FamilyMember.findOneAndDelete({
      _id: req.params.id,
      owner_user_id: req.user.id
    });
    if (!deleted) {
      return res.status(404).json({ error: 'Family profile not found or access denied.' });
    }
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

// F. Advanced AI Assistant (Q&A across uploaded reports)
router.post('/assistant', async (req, res, next) => {
  try {
    const usageCheck = await trackAiUsage(req.user.id);
    if (!usageCheck.allowed) {
      return res.status(429).json({ error: `Daily AI request limit (${usageCheck.limit}) reached.` });
    }
    const { question } = req.body || {};
    const reports = isDbReady() ? await Report.find({ user_id: req.user.id }).lean() : [];
    const reportIds = reports.map((r) => r._id);
    const values = isDbReady() && reportIds.length
      ? await ReportValue.find({ report_id: { $in: reportIds } }).lean()
      : [];
    return res.json(answerReportQuestion(question, reports, values));
  } catch (err) {
    await trackFailedAiUsage(req.user.id).catch(() => {});
    return next(err);
  }
});

module.exports = router;
