# Firebase Cloud Messaging (FCM) Setup Guide

## 1. Firebase Console Setup
1. Open your Firebase project in [Firebase Console](https://console.firebase.google.com/).
2. Go to **Project Settings → Cloud Messaging**.
3. Under **Web configuration → Web Push certificates**, click **Generate key pair**.
4. Copy the generated **Key pair** (this is your public `VITE_FIREBASE_VAPID_KEY`).

## 2. Environment Variables
**Frontend (Vercel & `.env`):**
- `VITE_FIREBASE_VAPID_KEY` = your Web Push VAPID key pair from step 1
*(Plus the existing `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`.)*

**Backend (Render & `server/.env`):**
- Uses the existing `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` (no extra backend secrets needed).

## 3. Service Worker
- Located at `public/firebase-messaging-sw.js` (served at `/firebase-messaging-sw.js`).
- Handles background push notifications and **Taken** / **Skipped** action buttons.

## 4. Manual Testing Steps
1. Sign in to MedGuardian AI and go to **Settings → Notifications**.
2. Click **Enable Notifications** and allow browser notifications when prompted.
3. Schedule a medication in **Medications** (`/app/medicines`) for 1–2 minutes from now.
4. Keep or background the tab — when the scheduled minute arrives, the backend scheduler sends the FCM push notification with **Taken** and **Skipped** actions.
