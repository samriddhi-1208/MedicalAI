/**
 * MedGuardian AI — Firebase Admin SDK initialisation.
 *
 * Credentials come ONLY from environment variables (never from a file in the repo):
 *   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
 *
 * FIREBASE_PRIVATE_KEY may be pasted with literal "\n" sequences (how Render/Vercel store it) and may be
 * wrapped in quotes; both are normalised here. The key and tokens are never logged.
 *
 * If the variables are missing/invalid the server still starts; verifyIdToken() then rejects with
 * code 'auth/not-configured' so protected routes fail closed.
 */

const admin = require('firebase-admin');

let app = null;
let initFailed = false;

const readCredentials = () => {
  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  let privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').trim();
  if ((privateKey.startsWith('"') && privateKey.endsWith('"')) || (privateKey.startsWith("'") && privateKey.endsWith("'"))) {
    privateKey = privateKey.slice(1, -1);
  }
  privateKey = privateKey.replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) return null;
  return { projectId, clientEmail, privateKey };
};

const isConfigured = () => readCredentials() !== null;

const getApp = () => {
  if (app) return app;
  if (initFailed) return null;
  const creds = readCredentials();
  if (!creds) return null;
  try {
    app = admin.apps.length
      ? admin.app()
      : admin.initializeApp({ credential: admin.credential.cert(creds) });
    return app;
  } catch (err) {
    initFailed = true;
    // Do not print err.message: it can echo parts of the credential.
    console.error('[FIREBASE ADMIN] Initialisation failed. Check FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY.');
    return null;
  }
};

const getAuth = () => {
  const a = getApp();
  return a ? admin.auth(a) : null;
};

const getMessaging = () => {
  const a = getApp();
  return a ? admin.messaging(a) : null;
};

const verifyIdToken = async (idToken, checkRevoked = true) => {
  const auth = getAuth();
  if (!auth) {
    throw Object.assign(new Error('Firebase Admin is not configured'), { code: 'auth/not-configured' });
  }
  return auth.verifyIdToken(idToken, checkRevoked);
};

module.exports = { isConfigured, getApp, getAuth, getMessaging, verifyIdToken };
