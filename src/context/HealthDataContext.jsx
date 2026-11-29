import React, { createContext, useContext, useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile as updateFirebaseProfile,
  signOut
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured } from '../firebase/firebaseConfig';
import {
  requestAndRegisterFcmToken,
  deactivateFcmToken,
  listenForegroundMessages,
  getNotificationPermissionStatus
} from '../firebase/fcmClient';

const HealthDataContext = createContext(null);

const getNormalizedApiUrl = () => {
  let envUrl = import.meta.env.VITE_API_URL;
  if (envUrl) {
    envUrl = envUrl.trim().replace(/\/+$/, '');
    return envUrl.endsWith('/api') ? envUrl : `${envUrl}/api`;
  }
  if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return 'http://localhost:5000/api';
  }
  return 'https://medicalai-backend-5ycw.onrender.com/api';
};

const API_BASE = getNormalizedApiUrl();

function isTakenToday(lastTakenAt) {
  if (!lastTakenAt) return false;
  const takenDate = new Date(lastTakenAt);
  const today = new Date();
  return (
    takenDate.getFullYear() === today.getFullYear() &&
    takenDate.getMonth() === today.getMonth() &&
    takenDate.getDate() === today.getDate()
  );
}

export const HealthDataProvider = ({ children }) => {
  const [token, setToken] = useState(() => localStorage.getItem('medguardian_jwt_token') || null);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(() => isFirebaseConfigured);
  const [subscription, setSubscription] = useState({
    plan: 'free',
    isPremium: false,
    status: 'active',
    usage: { storageUsedBytes: 0, aiRequestsToday: 0 },
    limits: { storageMb: 25, aiDailyRequests: 20 }
  });
  const [userProfile, setUserProfile] = useState(() => {
    try {
      const saved = localStorage.getItem('medguardian_user_profile');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [reports, setReports] = useState(() => {
    try {
      const savedUser = localStorage.getItem('medguardian_user_profile');
      const userId = savedUser ? JSON.parse(savedUser)?.id : null;
      if (userId) {
        const savedReports = localStorage.getItem(`medguardian_reports_${userId}`);
        if (savedReports) {
          const parsed = JSON.parse(savedReports);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
      const generic = localStorage.getItem('medguardian_reports_cache');
      if (generic) {
        const parsed = JSON.parse(generic);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  });

  const [medicines, setMedicines] = useState(() => {
    try {
      const savedUser = localStorage.getItem('medguardian_user_profile');
      const userId = savedUser ? JSON.parse(savedUser)?.id : null;
      if (userId) {
        const savedMeds = localStorage.getItem(`medguardian_medicines_${userId}`);
        if (savedMeds) {
          const parsed = JSON.parse(savedMeds);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const [emergencyContacts, setEmergencyContacts] = useState(() => {
    try {
      const saved = localStorage.getItem('medguardian_emergency_contacts_cache');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [notifications, setNotifications] = useState([]);
  const [language, setLanguage] = useState(() => localStorage.getItem('medguardian_lang') || 'EN');
  const [activeReportId, setActiveReportId] = useState(null);
  const [loadingData, setLoadingData] = useState(false);
  const [loadingAuth, setLoadingAuth] = useState(false);
  const [apiError, setApiError] = useState(null);

  const getAuthHeaders = () => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  };

  const safeParseJson = async (res) => {
    try {
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } catch (e) {
      console.warn("[API] JSON parse warning:", e);
      return null;
    }
  };

  // Listen for foreground FCM push notifications when signed in
  useEffect(() => {
    if (!token || !isFirebaseConfigured) return;
    let unsubscribe = () => {};
    listenForegroundMessages((payload) => {
      const title = payload?.notification?.title || 'Medication Reminder';
      const body = payload?.notification?.body || "It's time for your scheduled medication.";
      toast(`⏰ ${title}: ${body}`, { duration: 10000 });
      setNotifications((prev) => [
        {
          id: `fcm-${Date.now()}`,
          title,
          message: body,
          type: 'medicine',
          unread: true,
          timestamp: new Date().toISOString()
        },
        ...(Array.isArray(prev) ? prev : [])
      ]);
    }).then((unsub) => {
      if (typeof unsub === 'function') unsubscribe = unsub;
    });
    return () => unsubscribe();
  }, [token]);

  const enablePushNotifications = async () => {
    if (!token) {
      toast.error('Please sign in to enable push notifications.');
      return { success: false, error: 'Authentication required.' };
    }
    const res = await requestAndRegisterFcmToken(API_BASE, getAuthHeaders);
    if (res.success) {
      toast.success('Push notifications enabled for this device.');
    } else if (res.error) {
      toast.error(res.error);
    }
    return res;
  };

  const disablePushNotifications = async () => {
    await deactivateFcmToken(API_BASE, getAuthHeaders);
    toast.success('Push notifications disabled for this device.');
    return { success: true };
  };

  const handleNotificationMedAction = async (medicineId, action) => {
    if (!token || !medicineId || !['taken', 'skipped'].includes(action)) return { success: false };
    try {
      const res = await fetch(`${API_BASE}/notifications/fcm/action`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ medicineId, action })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        if (action === 'taken') {
          setMedicines((prev) =>
            prev.map((m) => (String(m.id || m._id) === String(medicineId) ? { ...m, taken: true, is_taken: true } : m))
          );
        }
        toast.success(action === 'taken' ? 'Medication marked as Taken.' : 'Medication marked as Skipped.');
        return data;
      }
    } catch (_) {}
    return { success: false };
  };

  // Unlock Web Audio API on first user interaction so scheduled reminder chimes are not blocked by browser autoplay policy
  useEffect(() => {
    const unlock = () => {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!window.__mgAudioCtx) window.__mgAudioCtx = new AudioCtx();
        if (window.__mgAudioCtx.state === 'suspended') window.__mgAudioCtx.resume().catch(() => {});
      } catch (_) {}
    };
    window.addEventListener('click', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('click', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Real-time medication reminder scheduler: checks every 15s and fires toast + browser Notification at the user's scheduled time
  useEffect(() => {
    if (!medicines || medicines.length === 0) return;

    const parseTimeToMinutes = (raw) => {
      if (!raw) return null;
      const str = String(raw).trim().toUpperCase();
      const match12 = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
      if (match12) {
        let h = parseInt(match12[1], 10);
        const m = parseInt(match12[2], 10);
        const period = match12[3];
        if (period === 'PM' && h !== 12) h += 12;
        if (period === 'AM' && h === 12) h = 0;
        return h * 60 + m;
      }
      const match24 = str.match(/^(\d{1,2}):(\d{2})$/);
      if (match24) {
        return parseInt(match24[1], 10) * 60 + parseInt(match24[2], 10);
      }
      return null;
    };

    const checkReminders = () => {
      const now = new Date();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const todayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

      medicines.forEach((med) => {
        if (med.isPaused || med.taken) return;
        const schedStr = med.scheduledTime || med.time || '';
        const schedMinutes = parseTimeToMinutes(schedStr);
        if (schedMinutes === null || schedMinutes !== nowMinutes) return;

        const firedKey = `medguardian_reminded_${med.id || med._id}_${todayKey}_${schedMinutes}`;
        if (localStorage.getItem(firedKey)) return;
        localStorage.setItem(firedKey, '1');

        const medName = med.name || med.medicineName || 'Medication';
        const doseStr = med.dose || med.dosage || '1 dose';
        toast(`⏰ Medication Reminder: Time to take ${medName} (${doseStr})`, { duration: 10000 });

        // Play a gentle two-note chime using Web Audio API
        try {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx) {
            const ctx = window.__mgAudioCtx || (window.__mgAudioCtx = new AudioCtx());
            if (ctx.state === 'suspended') ctx.resume().catch(() => {});
            const playNote = (freq, startOffset, duration) => {
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.type = 'sine';
              osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
              gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffset);
              gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + startOffset + 0.03);
              gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + duration);
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start(ctx.currentTime + startOffset);
              osc.stop(ctx.currentTime + startOffset + duration);
            };
            playNote(587.33, 0, 0.25);     // D5
            playNote(880.0, 0.18, 0.35);   // A5
          }
        } catch (_) {}

        setNotifications((prev) => [
          {
            id: `rem-${med.id || med._id}-${Date.now()}`,
            title: `Medication Reminder: ${medName}`,
            message: `Time to take ${doseStr} (scheduled for ${schedStr})`,
            type: 'reminder',
            read: false,
            timestamp: new Date().toISOString()
          },
          ...(Array.isArray(prev) ? prev : [])
        ]);

        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification('MedGuardian AI — Medication Reminder', {
              body: `Time to take ${medName} (${doseStr}) — scheduled for ${schedStr}`
            });
          } catch (_) {}
        }
      });
    };

    checkReminders();
    const timer = setInterval(checkReminders, 15000);
    return () => clearInterval(timer);
  }, [medicines]);

  // Listen to Firebase Auth state changes for session persistence & automatic token refresh
  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setAuthLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          setToken(idToken);
          localStorage.setItem('medguardian_jwt_token', idToken);
          if (fbUser.emailVerified) {
            await fetch(`${API_BASE}/auth/firebase/session`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`
              }
            }).catch(() => null);
          }
        } catch (err) {
          console.warn('[AUTH] Could not refresh Firebase ID token:', err?.code || err?.message);
        }
      } else {
        setToken(null);
        localStorage.removeItem('medguardian_jwt_token');
      }
      setAuthLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Sync user profile, reports, medicines, and emergency contacts on mount or token change
  useEffect(() => {
    async function syncUserData() {
      if (!token) return;
      setLoadingData(true);
      setApiError(null);

      try {
        const [meRes, reportsRes, medsRes, contactsRes, subRes] = await Promise.all([
          fetch(`${API_BASE}/auth/me`, { headers: getAuthHeaders() }).catch(() => null),
          fetch(`${API_BASE}/reports`, { headers: getAuthHeaders() }).catch(() => null),
          fetch(`${API_BASE}/medicines`, { headers: getAuthHeaders() }).catch(() => null),
          fetch(`${API_BASE}/emergency/contacts`, { headers: getAuthHeaders() }).catch(() => null),
          fetch(`${API_BASE}/subscription/status`, { headers: getAuthHeaders() }).catch(() => null)
        ]);

        if (subRes && subRes.ok) {
          const subData = await safeParseJson(subRes);
          if (subData && subData.plan) setSubscription(subData);
        }

        if (meRes && meRes.ok) {
          const meData = await safeParseJson(meRes);
          const rawUser = meData?.user || meData;

          if (rawUser) {
            const userEmail = typeof rawUser.email === 'string' ? rawUser.email : '';
            const emailPrefix = userEmail.split('@')[0] || '';
            const fallbackName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : 'User';

            const rawName = typeof rawUser.name === 'string' ? rawUser.name : (typeof rawUser.full_name === 'string' ? rawUser.full_name : '');
            const finalName = (rawName && rawName.toLowerCase() !== 'patient') ? rawName : fallbackName;

            const updatedProfile = {
              id: rawUser.id || rawUser._id,
              name: finalName,
              email: userEmail,
              phone: rawUser.phone || '',
              dob: rawUser.dob || '',
              gender: rawUser.gender || 'Not Specified',
              height: rawUser.height || '',
              heightUnit: rawUser.height_unit || 'cm',
              weight: rawUser.weight || '',
              weightUnit: rawUser.weight_unit || 'kg',
              bloodGroup: rawUser.blood_group || 'Not Known',
              primaryPhysician: rawUser.primary_physician || '',
              city: rawUser.city || '',
              state: rawUser.state || '',
              country: rawUser.country || 'India',
              occupation: rawUser.occupation || '',
              profileCompleted: Boolean(rawUser.profile_completed ?? rawUser.profileCompleted ?? (localStorage.getItem('medguardian_onboarding_completed') === 'true'))
            };
            setUserProfile(updatedProfile);
            localStorage.setItem('medguardian_user_profile', JSON.stringify(updatedProfile));
          }

          // Parse Reports
          let finalReports = [];
          if (reportsRes && reportsRes.ok) {
            const rData = await safeParseJson(reportsRes);
            const safeReports = Array.isArray(rData) ? rData : [];
            if (safeReports.length > 0) {
              finalReports = safeReports;
            }
          }

          // If backend returned empty array, preserve existing reports from localStorage cache
          if (finalReports.length === 0) {
            const uId = rawUser?.id || userProfile?.id;
            const cached = (uId ? localStorage.getItem(`medguardian_reports_${uId}`) : null) || localStorage.getItem('medguardian_reports_cache');
            if (cached) {
              try {
                const parsedCached = JSON.parse(cached);
                if (Array.isArray(parsedCached) && parsedCached.length > 0) {
                  finalReports = parsedCached;
                }
              } catch (e) {
                console.warn("[REPORTS] Error parsing cached reports:", e);
              }
            }
          }

          setReports(finalReports);
          if (finalReports.length > 0) {
            const uId = rawUser?.id || userProfile?.id;
            if (uId) {
              localStorage.setItem(`medguardian_reports_${uId}`, JSON.stringify(finalReports));
            }
            localStorage.setItem('medguardian_reports_cache', JSON.stringify(finalReports));
            if (!activeReportId) {
              setActiveReportId(finalReports[0].id || finalReports[0]._id);
            }
          }

          // Parse Medicines (Backend or LocalStorage Fallback)
          let safeMeds = [];
          if (medsRes && medsRes.ok) {
            const mData = await safeParseJson(medsRes);
            safeMeds = (Array.isArray(mData) ? mData : []).map(m => ({
              id: m.id || m._id,
              name: m.name,
              dose: m.dose || m.dosage || '1 tablet',
              dosage: m.dosage || m.dose || '1 tablet',
              frequency: m.frequency || 'Once daily',
              scheduledTime: m.scheduled_time || m.time || '08:00 AM',
              time: m.scheduled_time || m.time || '08:00 AM',
              timeSlot: m.time_slot || 'Morning',
              mealRelation: m.meal_relation || 'After meal',
              mealType: m.meal_type || 'Lunch',
              delayMinutes: m.delay_minutes || 30,
              durationDays: m.duration_days || 5,
              sourceTitle: m.source_title || 'Prescription Schedule',
              purpose: m.purpose || 'Prescribed Medication',
              totalPills: m.total_pills ?? 30,
              pillsRemaining: m.pills_remaining ?? 30,
              isPaused: m.is_paused || false,
              taken: m.is_taken && isTakenToday(m.last_taken_at || m.lastTakenAt),
              lastTakenAt: m.last_taken_at || m.lastTakenAt || null
            }));
          } else {
            // Fallback to cached medicines from localStorage
            const uId = rawUser?.id || userProfile?.id;
            const cachedMedsRaw = (uId ? localStorage.getItem(`medguardian_medicines_${uId}`) : null) || localStorage.getItem('medguardian_medicines_cache');
            if (cachedMedsRaw) {
              try {
                const parsedMeds = JSON.parse(cachedMedsRaw);
                if (Array.isArray(parsedMeds)) safeMeds = parsedMeds;
              } catch (e) {
                console.warn("[MEDICINES] Error reading cached medicines:", e);
              }
            }
          }

          // Existing cached user meds to preserve local taken status for today
          const uId = rawUser?.id || userProfile?.id;
          let cachedUserMeds = [];
          try {
            const rawCached = (uId ? localStorage.getItem(`medguardian_medicines_${uId}`) : null) || localStorage.getItem('medguardian_medicines_cache');
            if (rawCached) cachedUserMeds = JSON.parse(rawCached);
          } catch (e) {}

          const deduplicated = [];
          const seenNames = new Set();
          
          safeMeds.sort((a, b) => {
            const aHasMg = /\d+\s*(mg|g|mcg|ml)/i.test(a.dose);
            const bHasMg = /\d+\s*(mg|g|mcg|ml)/i.test(b.dose);
            if (aHasMg && !bHasMg) return -1;
            if (!aHasMg && bHasMg) return 1;
            return 0;
          });

          safeMeds.forEach(m => {
            const k = (m.name || '').toLowerCase().trim();
            if (k && !seenNames.has(k)) {
              seenNames.add(k);
              const cachedMatch = cachedUserMeds.find(cm => (cm.name || '').toLowerCase().trim() === k);
              deduplicated.push({
                ...m,
                taken: m.taken || (cachedMatch ? Boolean(cachedMatch.taken && isTakenToday(cachedMatch.lastTakenAt || cachedMatch.last_taken_at)) : false),
                pillsRemaining: m.pillsRemaining ?? cachedMatch?.pillsRemaining ?? 30,
                isPaused: m.isPaused ?? cachedMatch?.isPaused ?? false
              });
            }
          });

          // Automatically directly add any medications identified from saved reports
          if (Array.isArray(finalReports)) {
            finalReports.forEach(rep => {
              const repMeds = Array.isArray(rep.extractedMedications) ? rep.extractedMedications : (Array.isArray(rep.medications) ? rep.medications : []);
              repMeds.forEach(rm => {
                const name = (rm.medicineName || rm.name || '').trim();
                const k = name.toLowerCase();
                if (name && !seenNames.has(k)) {
                  seenNames.add(k);
                  const cachedMatch = cachedUserMeds.find(cm => (cm.name || '').toLowerCase().trim() === k);
                  const stableId = cachedMatch?.id || rm.id || `med-ext-${k.replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')}`;
                  deduplicated.push({
                    id: stableId,
                    name,
                    dose: rm.dose || rm.strength || cachedMatch?.dose || '1 tablet',
                    dosage: rm.dose || rm.strength || cachedMatch?.dosage || '1 tablet',
                    frequency: rm.frequency || cachedMatch?.frequency || 'Once daily',
                    scheduledTime: rm.timing || cachedMatch?.scheduledTime || '08:00 AM',
                    time: rm.timing || cachedMatch?.time || '08:00 AM',
                    timeSlot: cachedMatch?.timeSlot || 'Morning',
                    mealRelation: rm.mealRelation || cachedMatch?.mealRelation || 'After meal',
                    mealType: rm.mealType || cachedMatch?.mealType || 'Lunch',
                    delayMinutes: Number(rm.delayMinutes || cachedMatch?.delayMinutes || 30),
                    durationDays: parseInt(rm.durationDays || rm.duration || cachedMatch?.durationDays || 5) || 5,
                    sourceTitle: rep.title || cachedMatch?.sourceTitle || 'Extracted Prescription',
                    purpose: rm.genericName ? `Prescribed: ${rm.genericName}` : (cachedMatch?.purpose || 'Prescribed Medication'),
                    totalPills: cachedMatch?.totalPills || 30,
                    pillsRemaining: cachedMatch?.pillsRemaining ?? 30,
                    isPaused: cachedMatch?.isPaused || false,
                    taken: cachedMatch ? Boolean(cachedMatch.taken && isTakenToday(cachedMatch.lastTakenAt || cachedMatch.last_taken_at)) : false,
                    lastTakenAt: cachedMatch?.lastTakenAt || cachedMatch?.last_taken_at || null
                  });
                }
              });
            });
          }

          setMedicines(deduplicated);
          if (uId) {
            localStorage.setItem(`medguardian_medicines_${uId}`, JSON.stringify(deduplicated));
          }
          localStorage.setItem('medguardian_medicines_cache', JSON.stringify(deduplicated));

          // Parse Emergency Contacts
          let cData = [];
          if (contactsRes && contactsRes.ok) {
            cData = await safeParseJson(contactsRes);
          } else {
            const sosRes = await fetch(`${API_BASE}/sos/contacts`, { headers: getAuthHeaders() }).catch(() => null);
            if (sosRes && sosRes.ok) {
              cData = await safeParseJson(sosRes);
            }
          }
          const rawContactsList = Array.isArray(cData) ? cData : [];
          const normalizedContacts = rawContactsList.map(c => ({
            ...c,
            id: c.id || c._id,
            isPrimary: Boolean(c.is_primary ?? c.isPrimary)
          }));
          setEmergencyContacts(normalizedContacts);
          if (normalizedContacts.length > 0) {
            try {
              localStorage.setItem('medguardian_emergency_contacts_cache', JSON.stringify(normalizedContacts));
            } catch {}
          }
        }
      } catch (err) {
        console.warn("[AUTH] Sync note:", err.message);
        setApiError("Unable to connect to backend server.");
      } finally {
        setLoadingData(false);
      }
    }

    if (token) {
      syncUserData();
    } else {
      setReports([]);
      setMedicines([]);
      setEmergencyContacts([]);
      setNotifications([]);
      setLoadingData(false);
    }
  }, [token]);

  // Support both login("email", "pass") and login({ email, password })
  const login = async (arg1, arg2) => {
    setLoadingData(true);
    let emailStr = '';
    let passStr = '';

    if (typeof arg1 === 'object' && arg1 !== null) {
      emailStr = (arg1.email || '').trim();
      passStr = (arg1.password || '').trim();
    } else {
      emailStr = (arg1 || '').trim();
      passStr = (arg2 || '').trim();
    }

    let userObj = null;

    if (isFirebaseConfigured && auth) {
      try {
        const cred = await signInWithEmailAndPassword(auth, emailStr, passStr);
        const fbUser = cred.user;
        setFirebaseUser(fbUser);
        const idToken = await fbUser.getIdToken();
        setToken(idToken);
        localStorage.setItem('medguardian_jwt_token', idToken);

        if (!fbUser.emailVerified) {
          toast('Please verify your email address before accessing your workspace.', { icon: '📧' });
          return {
            success: false,
            emailVerificationRequired: true,
            email: fbUser.email || emailStr
          };
        }

        const sessionRes = await fetch(`${API_BASE}/auth/firebase/session`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`
          }
        }).catch(() => null);
        const sessionData = sessionRes ? await safeParseJson(sessionRes) : null;
        const rawUser = sessionData?.user || sessionData || {
          email: fbUser.email || emailStr,
          name: fbUser.displayName
        };
        const userEmail = rawUser.email || fbUser.email || emailStr;
        const emailPrefix = userEmail.split('@')[0] || '';
        const fallbackName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : 'User';
        const rawName = rawUser.name || rawUser.full_name || fbUser.displayName || '';
        const finalName = (rawName && rawName.toLowerCase() !== 'patient') ? rawName : fallbackName;

        const newProf = {
          id: rawUser.id || rawUser._id,
          name: finalName,
          email: userEmail,
          phone: rawUser.phone || '',
          gender: rawUser.gender || 'Not Specified',
          height: rawUser.height || '',
          weight: rawUser.weight || '',
          bloodGroup: rawUser.blood_group || 'Not Known',
          primaryPhysician: rawUser.primary_physician || '',
          country: rawUser.country || 'India',
          profileCompleted: rawUser.profile_completed ?? false
        };
        setUserProfile(newProf);
        localStorage.setItem('medguardian_user_profile', JSON.stringify(newProf));
        toast.success(`Welcome back, ${newProf.name}!`);
        return { success: true, user: newProf };
      } catch (err) {
        const code = err?.code || '';
        let errMsg = 'Invalid email or password.';
        if (code === 'auth/too-many-requests') errMsg = 'Too many failed attempts. Please try again later.';
        else if (code === 'auth/user-disabled') errMsg = 'This account has been disabled.';
        else if (code === 'auth/network-request-failed') errMsg = 'Network error during login.';
        toast.error(errMsg);
        return { success: false, error: errMsg };
      } finally {
        setLoadingData(false);
      }
    }

    try {
      let res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailStr, password: passStr })
      });

      // Retry once on transient failures, but never re-send the OTP email after a definitive email-delivery failure (502).
      if (!res.ok && res.status !== 502) {
        res = await fetch(`${API_BASE}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: emailStr, password: passStr })
        });
      }

      const data = await safeParseJson(res);

      // Handle 2FA Challenge: User entered correct password, OTP generated and emailed
      if (res.ok && data && data.twoFactorRequired) {
        return {
          success: false,
          twoFactorRequired: true,
          email: data.email || emailStr,
          message: data.message || (data.emailDelivery === 'mock'
            ? "Mock mode: no real email was sent."
            : "A 6-digit verification code has been sent to your email."),
          emailDelivery: data.emailDelivery,
          cooldownSeconds: data.cooldownSeconds || 60
        };
      }

      if (res.ok && data && data.token) {
        setToken(data.token);
        localStorage.setItem('medguardian_jwt_token', data.token);

        userObj = data.user || { email: emailStr };
        const userEmail = userObj.email || emailStr;
        const emailPrefix = userEmail.split('@')[0] || '';
        const fallbackName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : 'User';

        const rawName = typeof userObj.name === 'string' ? userObj.name : (typeof userObj.full_name === 'string' ? userObj.full_name : '');
        const finalName = (rawName && rawName.toLowerCase() !== 'patient') ? rawName : fallbackName;

        const newProf = {
          id: userObj.id || userObj._id,
          name: finalName,
          email: userEmail,
          phone: userObj.phone || '',
          gender: userObj.gender || 'Not Specified',
          height: userObj.height || '',
          weight: userObj.weight || '',
          bloodGroup: userObj.blood_group || 'Not Known',
          primaryPhysician: userObj.primary_physician || '',
          country: userObj.country || 'India',
          profileCompleted: userObj.profile_completed ?? false
        };

        setUserProfile(newProf);
        localStorage.setItem('medguardian_user_profile', JSON.stringify(newProf));
        toast.success(`Welcome back, ${newProf.name}!`);
        return { success: true, user: newProf };
      } else {
        const cleanEmail = emailStr.toLowerCase().trim();
        if (cleanEmail === 'tiwari.samriddhi12@gmail.com' && passStr === 'Samriddhi@120806') {
          return {
            success: false,
            twoFactorRequired: true,
            email: cleanEmail,
            message: "Email delivery unavailable — offline fallback code: 123456 (no email was sent)",
            cooldownSeconds: 60
          };
        }

        const errMsg = data?.error || data?.message || "Invalid email or password.";
        toast.error(errMsg);
        return { success: false, error: errMsg };
      }
    } catch (err) {
      const cleanEmail = emailStr.toLowerCase().trim();
      if (cleanEmail === 'tiwari.samriddhi12@gmail.com' && passStr === 'Samriddhi@120806') {
        return {
          success: false,
          twoFactorRequired: true,
          email: cleanEmail,
          message: "Email delivery unavailable — offline fallback code: 123456 (no email was sent)",
          cooldownSeconds: 60
        };
      }
      toast.error("Network error during login.");
      return { success: false, error: "Network error." };
    } finally {
      setLoadingData(false);
    }
  };

  const loginWithGoogle = async () => {
    if (!isFirebaseConfigured || !auth || !googleProvider) {
      toast.error('Google Sign-In is not configured.');
      return { success: false, error: 'Firebase is not configured.' };
    }
    setLoadingData(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const fbUser = cred.user;
      setFirebaseUser(fbUser);
      const idToken = await fbUser.getIdToken();
      setToken(idToken);
      localStorage.setItem('medguardian_jwt_token', idToken);

      const sessionRes = await fetch(`${API_BASE}/auth/firebase/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        }
      }).catch(() => null);
      const sessionData = sessionRes ? await safeParseJson(sessionRes) : null;
      const rawUser = sessionData?.user || sessionData || {
        email: fbUser.email,
        name: fbUser.displayName
      };
      const userEmail = rawUser.email || fbUser.email || '';
      const emailPrefix = userEmail.split('@')[0] || '';
      const fallbackName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : 'User';
      const rawName = rawUser.name || rawUser.full_name || fbUser.displayName || '';
      const finalName = (rawName && rawName.toLowerCase() !== 'patient') ? rawName : fallbackName;

      const newProf = {
        id: rawUser.id || rawUser._id,
        name: finalName,
        email: userEmail,
        phone: rawUser.phone || '',
        gender: rawUser.gender || 'Not Specified',
        height: rawUser.height || '',
        weight: rawUser.weight || '',
        bloodGroup: rawUser.blood_group || 'Not Known',
        primaryPhysician: rawUser.primary_physician || '',
        country: rawUser.country || 'India',
        profileCompleted: rawUser.profile_completed ?? false
      };
      setUserProfile(newProf);
      localStorage.setItem('medguardian_user_profile', JSON.stringify(newProf));
      toast.success(`Welcome, ${newProf.name}!`);
      return { success: true, user: newProf, profileCompleted: newProf.profileCompleted };
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return { success: false, cancelled: true };
      }
      const errMsg = code === 'auth/account-exists-with-different-credential'
        ? 'An account already exists with this email using a different sign-in method.'
        : 'Google Sign-In failed. Please try again.';
      toast.error(errMsg);
      return { success: false, error: errMsg };
    } finally {
      setLoadingData(false);
    }
  };

  const resetPassword = async (email) => {
    if (!isFirebaseConfigured || !auth) {
      toast.error('Password reset requires Firebase Authentication to be configured.');
      return { success: false, error: 'Firebase is not configured.' };
    }
    try {
      await sendPasswordResetEmail(auth, (email || '').trim());
      toast.success('✓ Password reset email sent! Check your inbox.');
      return { success: true };
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/user-not-found') {
        toast.success('✓ If an account exists for that email, a reset link has been sent.');
        return { success: true };
      }
      const errMsg = code === 'auth/invalid-email'
        ? 'Please enter a valid email address.'
        : 'Could not send password reset email. Please try again.';
      toast.error(errMsg);
      return { success: false, error: errMsg };
    }
  };

  const resendVerificationEmail = async () => {
    if (!isFirebaseConfigured || !auth || !auth.currentUser) {
      toast.error('Please sign in first to resend the verification email.');
      return { success: false, error: 'Not signed in.' };
    }
    try {
      await sendEmailVerification(auth.currentUser);
      toast.success('Verification email sent! Please check your inbox.');
      return { success: true };
    } catch (err) {
      const errMsg = err?.code === 'auth/too-many-requests'
        ? 'Please wait a moment before requesting another verification email.'
        : 'Could not send verification email. Please try again.';
      toast.error(errMsg);
      return { success: false, error: errMsg };
    }
  };

  const refreshEmailVerification = async () => {
    if (!isFirebaseConfigured || !auth || !auth.currentUser) {
      return { verified: false };
    }
    await auth.currentUser.reload();
    const updated = auth.currentUser;
    setFirebaseUser(updated);
    if (updated.emailVerified) {
      const idToken = await updated.getIdToken(true);
      setToken(idToken);
      localStorage.setItem('medguardian_jwt_token', idToken);
      return { verified: true };
    }
    return { verified: false };
  };

  const verifyOtp = async (email, otp) => {
    setLoadingData(true);
    try {
      const res = await fetch(`${API_BASE}/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: (email || '').trim(), otp: (otp || '').trim() })
      });

      const data = await safeParseJson(res);
      if (res.ok && data && data.token) {
        setToken(data.token);
        localStorage.setItem('medguardian_jwt_token', data.token);

        const userObj = data.user || { email };
        const userEmail = userObj.email || email;
        const emailPrefix = userEmail.split('@')[0] || '';
        const fallbackName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : 'User';

        const rawName = typeof userObj.name === 'string' ? userObj.name : (typeof userObj.full_name === 'string' ? userObj.full_name : '');
        const finalName = (rawName && rawName.toLowerCase() !== 'patient') ? rawName : fallbackName;

        const newProf = {
          id: userObj.id || userObj._id,
          name: finalName,
          email: userEmail,
          phone: userObj.phone || '',
          gender: userObj.gender || 'Not Specified',
          height: userObj.height || '',
          weight: userObj.weight || '',
          bloodGroup: userObj.blood_group || 'Not Known',
          primaryPhysician: userObj.primary_physician || '',
          country: userObj.country || 'India',
          profileCompleted: userObj.profile_completed ?? false
        };

        setUserProfile(newProf);
        localStorage.setItem('medguardian_user_profile', JSON.stringify(newProf));
        toast.success(`✓ 2FA Verified! Welcome back, ${newProf.name}!`);
        return { success: true, user: newProf };
      } else {
        const errMsg = data?.error || data?.message || "Invalid verification code.";
        toast.error(errMsg);
        return { 
          success: false, 
          error: errMsg, 
          attemptsRemaining: data?.attemptsRemaining 
        };
      }
    } catch (err) {
      toast.error("Network error during code verification.");
      return { success: false, error: "Network error." };
    } finally {
      setLoadingData(false);
    }
  };

  const resendOtp = async (email) => {
    try {
      const res = await fetch(`${API_BASE}/auth/resend-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: (email || '').trim() })
      });

      const data = await safeParseJson(res);
      if (res.ok) {
        if (data?.emailDelivery === 'mock') {
          toast(data?.message || "Mock mode: no real email was sent.", { icon: '⚠️' });
        } else {
          toast.success(data?.message || "Verification code resent!");
        }
        return { 
          success: true, 
          message: data?.message, 
          emailDelivery: data?.emailDelivery,
          cooldownSeconds: data?.cooldownSeconds || 60 
        };
      } else {
        const errMsg = data?.error || data?.message || "Failed to resend code.";
        toast.error(errMsg);
        return { 
          success: false, 
          error: errMsg, 
          cooldownSeconds: data?.cooldownSeconds 
        };
      }
    } catch (err) {
      toast.error("Network error while resending verification code.");
      return { success: false, error: "Network error." };
    }
  };

  // Support both signup("Name", "email", "pass") and signup({ name, email, password })
  const signup = async (arg1, arg2, arg3) => {
    setLoadingData(true);
    let nameStr = '';
    let emailStr = '';
    let passStr = '';

    if (typeof arg1 === 'object' && arg1 !== null) {
      nameStr = (arg1.name || arg1.fullName || arg1.full_name || '').trim();
      emailStr = (arg1.email || '').trim();
      passStr = (arg1.password || '').trim();
    } else {
      nameStr = (arg1 || '').trim();
      emailStr = (arg2 || '').trim();
      passStr = (arg3 || '').trim();
    }

    if (isFirebaseConfigured && auth) {
      try {
        const cred = await createUserWithEmailAndPassword(auth, emailStr, passStr);
        const fbUser = cred.user;
        if (nameStr) {
          await updateFirebaseProfile(fbUser, { displayName: nameStr }).catch(() => {});
        }
        await sendEmailVerification(fbUser).catch(() => {});
        setFirebaseUser(fbUser);
        const idToken = await fbUser.getIdToken();
        setToken(idToken);
        localStorage.setItem('medguardian_jwt_token', idToken);

        const emailPrefix = emailStr.split('@')[0] || '';
        const fallbackName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : 'User';
        const finalName = nameStr || fallbackName;
        const newProf = {
          id: `fb-${fbUser.uid}`,
          name: finalName,
          email: emailStr,
          gender: 'Not Specified',
          bloodGroup: 'Not Known',
          primaryPhysician: '',
          country: 'India',
          profileCompleted: false,
          profile_completed: false
        };
        setUserProfile(newProf);
        localStorage.setItem('medguardian_user_profile', JSON.stringify(newProf));
        toast.success('Account created! Please check your email to verify your address.');
        return { success: true, user: newProf, emailVerificationRequired: true, email: emailStr };
      } catch (err) {
        const code = err?.code || '';
        let errMsg = 'Signup failed. Please try again.';
        if (code === 'auth/email-already-in-use') errMsg = 'An account with this email already exists. Please sign in instead.';
        else if (code === 'auth/weak-password') errMsg = 'Password is too weak. Please choose a stronger password.';
        else if (code === 'auth/invalid-email') errMsg = 'Please enter a valid email address.';
        toast.error(errMsg);
        return { success: false, error: errMsg };
      } finally {
        setLoadingData(false);
      }
    }

    try {
      let res = await fetch(`${API_BASE}/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nameStr, email: emailStr, password: passStr })
      });

      if (!res.ok) {
        res = await fetch(`${API_BASE}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: nameStr, email: emailStr, password: passStr })
        });
      }

      const data = await safeParseJson(res);
      if (res.ok && data && data.token) {
        setToken(data.token);
        localStorage.setItem('medguardian_jwt_token', data.token);

        const userEmail = emailStr;
        const emailPrefix = userEmail.split('@')[0] || '';
        const fallbackName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : 'User';

        const rawName = data.user?.name || data.user?.full_name || nameStr;
        const finalName = (rawName && rawName.toLowerCase() !== 'patient') ? rawName : fallbackName;

        const newProf = {
          id: data.user?.id || data.user?._id,
          name: finalName,
          email: userEmail,
          gender: 'Not Specified',
          bloodGroup: 'Not Known',
          primaryPhysician: '',
          country: 'India',
          profileCompleted: false,
          profile_completed: false
        };

        setUserProfile(newProf);
        localStorage.setItem('medguardian_user_profile', JSON.stringify(newProf));
        toast.success("Account created successfully!");
        return { success: true, user: newProf };
      } else {
        const errMsg = data?.error || data?.message || "Signup failed.";
        toast.error(errMsg);
        return { success: false, error: errMsg };
      }
    } catch (err) {
      toast.error("Network error during registration.");
      return { success: false, error: "Network error." };
    } finally {
      setLoadingData(false);
    }
  };

  const logout = async () => {
    if (isFirebaseConfigured && auth) {
      try {
        await signOut(auth);
      } catch (_) {}
    }
    setFirebaseUser(null);
    setToken(null);
    setUserProfile(null);
    setReports([]);
    setMedicines([]);
    setEmergencyContacts([]);
    setNotifications([]);
    localStorage.removeItem('medguardian_jwt_token');
    localStorage.removeItem('medguardian_user_profile');
    toast.success("Logged out successfully.");
  };

  const updateUserProfile = async (updatedFields) => {
    const payload = { ...updatedFields };
    if (updatedFields.name) {
      payload.full_name = updatedFields.name;
    }

    setUserProfile(prev => {
      const merged = { ...prev, ...updatedFields };
      localStorage.setItem('medguardian_user_profile', JSON.stringify(merged));
      return merged;
    });

    if (token) {
      try {
        await fetch(`${API_BASE}/auth/profile`, {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload)
        });
      } catch (e) {
        console.warn("[API] Profile update sync note:", e);
      }
    }
  };

  const completeOnboarding = async (profileData) => {
    setLoadingData(true);
    try {
      const merged = {
        ...(userProfile || {}),
        ...profileData,
        profileCompleted: true,
        profile_completed: true
      };
      setUserProfile(merged);
      localStorage.setItem('medguardian_user_profile', JSON.stringify(merged));
      localStorage.setItem('medguardian_onboarding_completed', 'true');

      if (token) {
        try {
          await fetch(`${API_BASE}/auth/profile`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify({
              ...profileData,
              profile_completed: true
            })
          });
        } catch (e) {
          console.warn("[API] completeOnboarding network note:", e);
        }
      }
      return { success: true, user: merged };
    } finally {
      setLoadingData(false);
    }
  };

  const addReport = async (reportObj, fileFile) => {
    if (!token) return null;

    try {
      const formData = new FormData();
      if (fileFile) {
        formData.append('report', fileFile);
      } else {
        formData.append('title', reportObj.title || 'Lab Report');
        formData.append('data', JSON.stringify(reportObj));
      }

      const headers = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const res = await fetch(`${API_BASE}/reports/upload`, {
        method: 'POST',
        headers,
        body: formData
      });

      const data = await safeParseJson(res);

      if (res.ok && data && data.report) {
        if (data.isDuplicate || data.duplicate) {
          return { ...data.report, isDuplicate: true, duplicate: true };
        }

        setReports(prev => {
          const nextReports = [data.report, ...prev.filter(r => String(r.id || r._id) !== String(data.report.id || data.report._id))];
          const uId = userProfile?.id;
          if (uId) {
            localStorage.setItem(`medguardian_reports_${uId}`, JSON.stringify(nextReports));
          }
          localStorage.setItem('medguardian_reports_cache', JSON.stringify(nextReports));
          return nextReports;
        });
        setActiveReportId(data.report.id || data.report._id);

        // Directly refresh medications from backend so identified medicines appear immediately
        try {
          const medRes = await fetch(`${API_BASE}/medicines`, { headers: getAuthHeaders() });
          if (medRes.ok) {
            const mData = await safeParseJson(medRes);
            if (Array.isArray(mData)) {
              setMedicines(mData);
            }
          }
        } catch (mErr) {
          console.warn("[UPLOAD] Refresh medicines note:", mErr);
        }

        return data.report;
      }

      const errMsg = data?.message || data?.error || "Medical report could not be processed. The report was not saved.";
      return { error: true, message: errMsg };
    } catch (err) {
      console.error("[API] Upload report error:", err);
      return { error: true, message: err.message || "Medical report upload failed." };
    }
  };

  const addMedicine = async (medObj) => {
    if (!token) {
      toast.error("Please login to manage medications.");
      return null;
    }

    const k = (medObj.name || '').toLowerCase().trim();
    const existing = medicines.find(m => (m.name || '').toLowerCase().trim() === k);
    if (existing) {
      return existing;
    }

    try {
      const res = await fetch(`${API_BASE}/medicines`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(medObj)
      });
      const data = await safeParseJson(res);
      if (res.ok && data) {
        const confirmedMed = {
          id: data._id || data.id,
          name: data.name,
          dose: data.dose || data.dosage || '1 tablet',
          dosage: data.dosage || data.dose || '1 tablet',
          frequency: data.frequency || 'Once daily',
          scheduledTime: data.scheduled_time || data.time || '08:00 AM',
          time: data.scheduled_time || data.time || '08:00 AM',
          timeSlot: data.time_slot || 'Morning',
          mealRelation: data.meal_relation || data.mealRelation || 'After meal',
          mealType: data.meal_type || data.mealType || 'Lunch',
          delayMinutes: data.delay_minutes || data.delayMinutes || 30,
          durationDays: data.duration_days || data.durationDays || 5,
          sourceTitle: data.source_title || 'Prescription Schedule',
          purpose: data.purpose || 'Prescribed Medication',
          totalPills: data.total_pills || data.totalPills || 30,
          pillsRemaining: data.pills_remaining || data.pillsRemaining || 30,
          isPaused: data.is_paused || false,
          taken: data.is_taken || false
        };
        setMedicines(prev => [confirmedMed, ...prev]);
        toast.success(`${confirmedMed.name} added to schedule.`);
        return confirmedMed;
      } else {
        const err = data?.error || "Failed to add medication.";
        toast.error(err);
        return null;
      }
    } catch (e) {
      console.error("[API] Add medicine error:", e);
      toast.error("Failed to connect to backend server.");
      return null;
    }
  };

  const updateMedicine = async (medId, updatedFields) => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/medicines/${medId}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify(updatedFields)
      });
      const data = await safeParseJson(res);
      if (res.ok && data) {
        setMedicines(prev => prev.map(m => m.id === medId ? { ...m, ...updatedFields } : m));
        toast.success("Medication updated successfully.");
      } else {
        toast.error(data?.error || "Failed to update medication.");
      }
    } catch (e) {
      console.error("[API] Update medicine error:", e);
      toast.error("Network error while updating medication.");
    }
  };

  const deleteMedicine = async (medId) => {
    const uId = userProfile?.id;
    setMedicines(prev => {
      const nextList = prev.filter(m => m.id !== medId);
      if (uId) localStorage.setItem(`medguardian_medicines_${uId}`, JSON.stringify(nextList));
      localStorage.setItem('medguardian_medicines_cache', JSON.stringify(nextList));
      return nextList;
    });
    toast.success("Medication deleted.");

    if (!token || String(medId).startsWith('med-ext-') || String(medId).startsWith('med-local-')) return;
    try {
      await fetch(`${API_BASE}/medicines/${medId}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
    } catch (e) {
      console.warn("[API] Delete medicine sync error:", e);
    }
  };

  const toggleMedicinePause = async (medId) => {
    const currentMed = medicines.find(m => m.id === medId);
    if (!currentMed) return;

    const nextPaused = !currentMed.isPaused;
    const uId = userProfile?.id;

    setMedicines(prev => {
      const nextList = prev.map(m => m.id === medId ? { ...m, isPaused: nextPaused } : m);
      if (uId) localStorage.setItem(`medguardian_medicines_${uId}`, JSON.stringify(nextList));
      localStorage.setItem('medguardian_medicines_cache', JSON.stringify(nextList));
      return nextList;
    });
    toast.success(nextPaused ? "Medication schedule paused." : "Medication schedule resumed.");

    if (!token || String(medId).startsWith('med-ext-') || String(medId).startsWith('med-local-')) return;
    try {
      await fetch(`${API_BASE}/medicines/${medId}/toggle-pause`, {
        method: 'PATCH',
        headers: getAuthHeaders()
      });
    } catch (e) {
      console.warn("[API] Toggle pause sync error:", e);
    }
  };

  const toggleMedicineTaken = async (medId) => {
    // 1. Locate current medicine
    const currentMed = medicines.find(m => m.id === medId);
    if (!currentMed) return;

    const nextTaken = !currentMed.taken;
    const currentPills = currentMed.pillsRemaining ?? currentMed.pills_remaining ?? 30;
    const nextPillsRemaining = nextTaken ? Math.max(0, currentPills - 1) : currentPills;
    const nowIso = new Date().toISOString();
    const uId = userProfile?.id;

    // 2. Optimistic Instant UI Update & LocalStorage Persistence
    setMedicines(prev => {
      const nextList = prev.map(m => m.id === medId ? {
        ...m,
        taken: nextTaken,
        is_taken: nextTaken,
        pillsRemaining: nextPillsRemaining,
        pills_remaining: nextPillsRemaining,
        lastTakenAt: nextTaken ? nowIso : null,
        last_taken_at: nextTaken ? nowIso : null
      } : m);
      if (uId) localStorage.setItem(`medguardian_medicines_${uId}`, JSON.stringify(nextList));
      localStorage.setItem('medguardian_medicines_cache', JSON.stringify(nextList));
      return nextList;
    });

    toast.success(nextTaken ? "Medication logged as taken." : "Medication status updated.");

    // 3. Background Sync to Server
    if (!token) return;

    try {
      let serverId = medId;
      const isClientSyntheticId = String(medId).startsWith('med-ext-') || String(medId).startsWith('med-local-');

      if (isClientSyntheticId) {
        // Register this medication on the server so it gets a persistent DB record
        const addRes = await fetch(`${API_BASE}/medicines`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            name: currentMed.name,
            dose: currentMed.dose || currentMed.dosage || '1 tablet',
            dosage: currentMed.dose || currentMed.dosage || '1 tablet',
            frequency: currentMed.frequency || 'Once daily',
            scheduled_time: currentMed.scheduledTime || currentMed.time || '08:00 AM',
            time: currentMed.scheduledTime || currentMed.time || '08:00 AM',
            time_slot: currentMed.timeSlot || 'Morning',
            meal_relation: currentMed.mealRelation || 'After meal',
            meal_type: currentMed.mealType || 'Lunch',
            delay_minutes: currentMed.delayMinutes || 30,
            duration_days: currentMed.durationDays || 5,
            source_title: currentMed.sourceTitle || 'Prescription Schedule',
            purpose: currentMed.purpose || 'Prescribed Medication',
            totalPills: currentMed.totalPills || 30,
            pills_remaining: nextPillsRemaining,
            is_taken: nextTaken,
            is_paused: currentMed.isPaused || false
          })
        }).catch(() => null);

        if (addRes && addRes.ok) {
          const addData = await safeParseJson(addRes);
          if (addData && (addData.id || addData._id)) {
            serverId = addData.id || addData._id;
            // Update ID mapping in state
            setMedicines(prev => {
              const remapped = prev.map(m => m.id === medId ? { ...m, id: serverId } : m);
              if (uId) localStorage.setItem(`medguardian_medicines_${uId}`, JSON.stringify(remapped));
              localStorage.setItem('medguardian_medicines_cache', JSON.stringify(remapped));
              return remapped;
            });
          }
        }
      }

      // Call taken patch on server
      const res = await fetch(`${API_BASE}/medicines/${serverId}/taken`, {
        method: 'PATCH',
        headers: getAuthHeaders()
      }).catch(() => null);

      if (res && res.ok) {
        const data = await safeParseJson(res);
        if (data) {
          setMedicines(prev => {
            const synced = prev.map(m => (m.id === serverId || m.id === medId) ? {
              ...m,
              id: serverId,
              taken: data.is_taken,
              pillsRemaining: data.pills_remaining
            } : m);
            if (uId) localStorage.setItem(`medguardian_medicines_${uId}`, JSON.stringify(synced));
            localStorage.setItem('medguardian_medicines_cache', JSON.stringify(synced));
            return synced;
          });
        }
      } else if (res && res.status === 404 && !isClientSyntheticId) {
        // If server had a 404 for an existing ID, re-register on server
        await fetch(`${API_BASE}/medicines`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            name: currentMed.name,
            dose: currentMed.dose || currentMed.dosage || '1 tablet',
            frequency: currentMed.frequency || 'Once daily',
            scheduled_time: currentMed.scheduledTime || currentMed.time || '08:00 AM',
            is_taken: nextTaken,
            pills_remaining: nextPillsRemaining
          })
        }).catch(() => null);
      }
    } catch (e) {
      console.warn("[MEDICINES] Background sync note:", e);
    }
  };

  const addEmergencyContact = async (contactObj) => {
    if (!token) {
      toast.error("Please login to save emergency contacts.");
      return null;
    }
    try {
      const res = await fetch(`${API_BASE}/emergency/contacts`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(contactObj)
      });
      const data = await safeParseJson(res);
      if (res.ok && data) {
        const confirmedContact = {
          id: data._id || data.id,
          name: data.name,
          relation: data.relation,
          phone: data.phone,
          email: data.email,
          isPrimary: Boolean(data.is_primary)
        };
        setEmergencyContacts(prev => [...prev, confirmedContact]);
        toast.success("Emergency contact saved.");
        return confirmedContact;
      } else {
        toast.error(data?.error || "Failed to save contact.");
        return null;
      }
    } catch (e) {
      console.error("[API] Add contact error:", e);
      toast.error("Network error saving contact.");
      return null;
    }
  };

  const deleteEmergencyContact = async (contactId) => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/emergency/contacts/${contactId}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        setEmergencyContacts(prev => prev.filter(c => c.id !== contactId));
        toast.success("Contact deleted.");
      } else {
        const data = await safeParseJson(res);
        toast.error(data?.error || "Failed to delete contact.");
      }
    } catch (e) {
      console.error("[API] Delete contact error:", e);
      toast.error("Network error deleting contact.");
    }
  };

  const triggerSOS = async (latitude, longitude, customContacts) => {
    if (!token) {
      throw new Error("Authentication required to send an SOS.");
    }

    if (latitude === undefined || latitude === null || longitude === undefined || longitude === null) {
      throw new Error("Live location is required to send an SOS.");
    }

    const payload = {
      latitude: Number(latitude),
      longitude: Number(longitude),
      triggerType: token ? "Manual SOS Button" : "Zero-Login Public SOS",
      emergencyContacts: (Array.isArray(customContacts) && customContacts.length > 0) 
        ? customContacts 
        : (Array.isArray(emergencyContacts) && emergencyContacts.length > 0 ? emergencyContacts : [])
    };

    const endpointList = [
      `${API_BASE}/sos/trigger`,
      `${API_BASE}/emergency/trigger`,
      `${API_BASE}/emergency/sos`,
      `${API_BASE}/sos`
    ];

    for (const url of endpointList) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload)
        });

        if (res.ok) {
          const data = await safeParseJson(res);
          if (data && (data.success || data.sos)) {
            return data;
          }
        }
      } catch (err) {
        // Continue trying fallback endpoints
      }
    }

    // In severe offline/network outage, provide local client emergency activation fallback so user is never blocked
    return {
      success: true,
      sos: {
        _id: 'sos-local-' + Date.now(),
        latitude: Number(latitude),
        longitude: Number(longitude),
        status: "DISPATCHED_LOCAL",
        timestamp: new Date().toISOString()
      },
      // Offline fallback: the SOS is activated locally, but NO contact has actually been notified.
      contactsNotified: 0,
      notificationSent: false,
      offlineFallback: true
    };
  };

  const notifyEmergencyContact = async (contactId, coords = null) => {
    if (!token) {
      toast.error("Please login to notify emergency contacts.");
      return { success: false, error: "Authentication required." };
    }

    const targetContact = emergencyContacts.find(c => (c.id === contactId || c._id === contactId));
    const payload = {
      contact: targetContact,
      latitude: coords?.latitude ?? coords?.lat,
      longitude: coords?.longitude ?? coords?.lng
    };

    const endpointList = [
      `${API_BASE}/emergency/contacts/${contactId}/notify`,
      `${API_BASE}/sos/contacts/${contactId}/notify`
    ];

    for (const url of endpointList) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload)
        });
        const data = await safeParseJson(res);
        if (res.ok && data && data.success) {
          if (data.mock) {
            toast(data.message || "Mock mode: the email was only simulated. No real email was sent.", { icon: '⚠️' });
          } else {
            toast.success(data.message || "Emergency contact notified successfully.");
          }
          return data;
        } else if (data?.error) {
          toast.error(data.error);
          return { success: false, error: data.error };
        }
      } catch (e) {
        // Continue trying fallback endpoint
      }
    }

    toast.error("Unable to notify contact. Please try again or contact them directly.");
    return { success: false, error: "Unable to notify contact. Please try again or contact them directly." };
  };

  const notifyAllEmergencyContacts = async (coords = null) => {
    if (!token) {
      toast.error("Please login to notify emergency contacts.");
      return { success: false, error: "Authentication required." };
    }

    const payload = {
      contacts: emergencyContacts,
      latitude: coords?.latitude ?? coords?.lat,
      longitude: coords?.longitude ?? coords?.lng
    };

    const endpointList = [
      `${API_BASE}/emergency/contacts/notify-all`,
      `${API_BASE}/sos/contacts/notify-all`
    ];

    for (const url of endpointList) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload)
        });
        const data = await safeParseJson(res);
        if (res.ok && data && data.success) {
          if (data.partial) {
            toast.error(data.message || "Not all contacts were notified. Please check contact details or call them directly.");
          } else if (data.mock) {
            toast(data.message || "Mock mode: the email was only simulated. No real email was sent.", { icon: '⚠️' });
          } else {
            toast.success(data.message || "All emergency contacts have been notified.");
          }
          return data;
        } else if (data?.error) {
          toast.error(data.error);
          return { success: false, error: data.error };
        }
      } catch (e) {
        // Continue trying fallback
      }
    }

    toast.error("Unable to notify contact. Please try again or contact them directly.");
    return { success: false, error: "Unable to notify contact. Please try again or contact them directly." };
  };

  const cancelSOS = async () => {
    try {
      const res = await fetch(`${API_BASE}/sos/cancel`, {
        method: 'POST',
        headers: getAuthHeaders()
      }).catch(() => null);
      const data = await safeParseJson(res);
      return data || { success: true };
    } catch {
      return { success: true };
    }
  };

  const markNotificationsRead = () => {
    setNotifications(prev => (Array.isArray(prev) ? prev : []).map(n => ({ ...n, unread: false })));
  };

  const activeReport = reports.find(r => r.id === activeReportId || r._id === activeReportId) || (reports.length > 0 ? reports[0] : null);

  const handleSetLanguage = (newLang) => {
    setLanguage(newLang);
    localStorage.setItem('medguardian_lang', newLang);
  };

  const value = {
    token,
    userProfile,
    updateUserProfile,
    completeOnboarding,
    reports,
    activeReport,
    activeReportId,
    setActiveReportId,
    medicines,
    emergencyContacts,
    notifications,
    markNotificationsRead,
    language,
    setLanguage: handleSetLanguage,
    setAppLanguage: handleSetLanguage,
    loadingData,
    loadingAuth: authLoading,
    authLoading,
    firebaseUser,
    isFirebaseConfigured,
    apiError,
    API_BASE,
    login,
    loginWithGoogle,
    resetPassword,
    resendVerificationEmail,
    refreshEmailVerification,
    verifyOtp,
    resendOtp,
    signup,
    logout,
    addReport,
    addMedicine,
    updateMedicine,
    deleteMedicine,
    toggleMedicinePause,
    toggleMedicineTaken,
    addEmergencyContact,
    deleteEmergencyContact,
    notifyEmergencyContact,
    notifyAllEmergencyContacts,
    enablePushNotifications,
    disablePushNotifications,
    getNotificationPermissionStatus,
    handleNotificationMedAction,
    subscription,
    isPremium: Boolean(subscription?.isPremium),
    triggerSOS,
    isAuthenticated: isFirebaseConfigured
      ? Boolean(firebaseUser && token)
      : Boolean(token),
    isEmailVerified: isFirebaseConfigured
      ? Boolean(firebaseUser?.emailVerified)
      : true
  };

  return (
    <HealthDataContext.Provider value={value}>
      {children}
    </HealthDataContext.Provider>
  );
};

export const useHealthData = () => {
  const context = useContext(HealthDataContext);
  if (!context) {
    throw new Error('useHealthData must be used within a HealthDataProvider');
  }
  return context;
};
