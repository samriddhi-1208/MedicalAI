/**
 * MedGuardian AI — Frontend FCM Client
 * Handles notification permission, service worker registration, token registration/deactivation,
 * and foreground message listening.
 */

import { getToken, deleteToken, onMessage } from 'firebase/messaging';
import { getMessagingInstance, isFirebaseConfigured } from './firebaseConfig';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY || '';
const FCM_TOKEN_STORAGE_KEY = 'medguardian_fcm_token';

export const getNotificationPermissionStatus = () => {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
};

export const requestAndRegisterFcmToken = async (apiBase, getAuthHeaders) => {
  if (!isFirebaseConfigured) {
    return { success: false, error: 'Firebase is not configured.' };
  }
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return { success: false, error: 'Push notifications are not supported in this browser.' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      success: false,
      denied: permission === 'denied',
      error: permission === 'denied'
        ? 'Notification permission was denied. Please allow notifications in your browser settings.'
        : 'Notification permission was not granted.'
    };
  }

  const messaging = await getMessagingInstance();
  if (!messaging) {
    return { success: false, error: 'Firebase Messaging is not supported in this browser.' };
  }

  const swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
  const fcmToken = await getToken(messaging, {
    vapidKey: VAPID_KEY || undefined,
    serviceWorkerRegistration: swReg
  });

  if (!fcmToken) {
    return { success: false, error: 'Could not generate a push notification token.' };
  }

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const res = await fetch(`${apiBase}/notifications/fcm/register`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({
      token: fcmToken,
      timezone,
      deviceLabel: navigator.userAgent.includes('Mobile') ? 'Mobile Browser' : 'Desktop Browser'
    })
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    return { success: false, error: data?.error || 'Failed to register notification token with server.' };
  }

  localStorage.setItem(FCM_TOKEN_STORAGE_KEY, fcmToken);
  return { success: true, device: data.device };
};

export const deactivateFcmToken = async (apiBase, getAuthHeaders) => {
  const savedToken = localStorage.getItem(FCM_TOKEN_STORAGE_KEY);
  try {
    const messaging = await getMessagingInstance();
    if (messaging) await deleteToken(messaging).catch(() => {});
  } catch (_) {}

  if (savedToken) {
    await fetch(`${apiBase}/notifications/fcm/deactivate`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ token: savedToken })
    }).catch(() => {});
    localStorage.removeItem(FCM_TOKEN_STORAGE_KEY);
  }
  return { success: true };
};

export const listenForegroundMessages = async (onPayload) => {
  const messaging = await getMessagingInstance();
  if (!messaging) return () => {};
  return onMessage(messaging, (payload) => {
    if (typeof onPayload === 'function') onPayload(payload);
  });
};
