# Firebase Authentication Setup & Deployment Guide

## 1. Create a Firebase Project
1. Go to https://console.firebase.google.com/ and click **Add project**.
2. Name it (e.g. `MedGuardian AI`) and complete creation.

## 2. Register the Web App (Frontend / Vercel)
1. In Project Overview, click the **Web (`</>`)** icon to register a web app.
2. Copy the `firebaseConfig` values into Vercel Environment Variables (and local `.env`):
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`

## 3. Enable Sign-in Methods
1. Go to **Authentication → Sign-in method**.
2. Enable **Email/Password**.
3. Enable **Google** and set a Project support email.

## 4. Configure Authorized Domains
1. Go to **Authentication → Settings → Authorized domains**.
2. Ensure `localhost` is listed (for local development).
3. Add your production Vercel domain(s) (e.g. `your-app.vercel.app` and any custom domain).

## 5. Generate Firebase Admin Credentials (Backend / Render)
1. Go to **Project Settings → Service accounts**.
2. Click **Generate new private key** and download the JSON file.
3. **NEVER commit this JSON file to GitHub or paste it into chat.**
4. Add these environment variables to **Render** (and `server/.env` locally):
   - `FIREBASE_PROJECT_ID` = `project_id` from the JSON
   - `FIREBASE_CLIENT_EMAIL` = `client_email` from the JSON
   - `FIREBASE_PRIVATE_KEY` = `private_key` from the JSON (keep the `\n` sequences)
   - `AUTH_ACCEPT_LEGACY_JWT` = `true` during migration, then `false` once users have migrated

## 6. Migrate Existing Users (No Password Reset Required)
1. Ensure `server/.env` has `MONGODB_URI`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`.
2. Preview the migration (dry run):
   ```bash
   cd server
   node scripts/migrateUsersToFirebase.js
   ```
3. Apply the migration:
   ```bash
   node scripts/migrateUsersToFirebase.js --apply
   ```
   Existing users keep their current password (bcrypt hashes are imported into Firebase) and all MongoDB medical records remain linked to the same user `_id`.
