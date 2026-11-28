const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const emailService = require('../services/emailService');

// Authenticated, sanitized email-service status.
// Returns only: mode, configured, connected, code, message, checkedAt. Never credentials, host, port or user.
// The SMTP check result is cached for 60s so this endpoint cannot be used to hammer the SMTP server.
router.get('/status', authMiddleware, async (req, res, next) => {
  try {
    const status = await emailService.getSanitizedStatus();
    res.json(status);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
