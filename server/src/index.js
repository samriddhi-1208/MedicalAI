require('dotenv').config();
const app = require('./app');
const constants = require('./constants');
const connectDB = require('./config/db');
const seedDatabase = require('./seed/seedData');

const PORT = process.env.PORT || constants.PORT || 5000;

const startServer = () => {
  // 1. Immediately bind HTTP server to PORT so backend is responsive without waiting for DB timeouts
  const server = app.listen(PORT, () => {
    console.log('\n=============================================================');
    console.log(`🏥 MedGuardian AI Backend API active on Port ${PORT}`);
    console.log(`➜ REST API Base: http://localhost:${PORT}/api`);
    console.log(`➜ Health Status: http://localhost:${PORT}/api/health`);
    console.log('=============================================================\n');
  });

  // 2. Connect to MongoDB Atlas asynchronously in background
  connectDB().then(async () => {
    if (require('mongoose').connection && require('mongoose').connection.readyState === 1) {
      await seedDatabase();
    }
  }).catch((err) => {
    console.warn('MongoDB Atlas connection note on startup:', err.message || err);
  });

  // 3. Verify SMTP in the background. This NEVER blocks or crashes startup; failures only log a safe warning.
  try {
    require('./services/emailService').verifyTransporter().then((result) => {
      if (result.ok) {
        console.log('[EMAIL SERVICE] SMTP verified: connection and authentication OK.');
      } else {
        console.warn(`[EMAIL SERVICE] SMTP not verified (mode: ${result.mode}, code: ${result.code}): ${result.message}`);
      }
    }).catch((err) => {
      console.warn('[EMAIL SERVICE] SMTP verification could not run:', err && err.code ? err.code : 'UNKNOWN');
    });
  } catch (err) {
    console.warn('[EMAIL SERVICE] SMTP verification could not start.');
  }

  // 4. Start backend medication reminder scheduler (FCM push notifications)
  if (process.env.NODE_ENV !== 'test') {
    require('./services/reminderSchedulerService').start();
  }

  return server;
};

startServer();
