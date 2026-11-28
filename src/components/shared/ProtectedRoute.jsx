import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Mail, RefreshCw, LogOut, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useHealthData } from '../../context/HealthDataContext';

/**
 * Route Guard for Authenticated Users
 * Waits for Firebase Auth initialization, redirects unauthenticated requests to /login,
 * and gates access until email verification is completed for email/password accounts.
 */
export const ProtectedRoute = ({ children }) => {
  const {
    isAuthenticated,
    isEmailVerified,
    authLoading,
    firebaseUser,
    resendVerificationEmail,
    refreshEmailVerification,
    logout
  } = useHealthData();
  const [checking, setChecking] = useState(false);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] flex items-center justify-center">
        <div className="w-8 h-8 border-3 border-[var(--color-primary)] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (!isEmailVerified) {
    const handleCheck = async () => {
      setChecking(true);
      try {
        const res = await refreshEmailVerification();
        if (res.verified) {
          toast.success('Email verified! Loading your workspace...');
        } else {
          toast('Email not verified yet. Please check your inbox and click the link.', { icon: '📧' });
        }
      } finally {
        setChecking(false);
      }
    };

    return (
      <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-main)] flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-8 shadow-xl text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#EEF7F1] dark:bg-[#568570]/20 border border-[#D5E8DC] dark:border-[#568570]/40 flex items-center justify-center mx-auto">
            <Mail className="w-7 h-7 text-[var(--color-primary)]" />
          </div>
          <h2 className="text-xl font-extrabold text-[var(--text-main)]">Verify Your Email Address</h2>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            We sent a verification link to <strong className="text-[var(--text-main)]">{firebaseUser?.email}</strong>.
            Please verify your email to access your medical workspace.
          </p>
          <div className="space-y-3 pt-2">
            <button
              type="button"
              onClick={handleCheck}
              disabled={checking}
              className="w-full py-3 px-4 rounded-xl bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-md"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{checking ? 'Checking...' : "I've Verified My Email"}</span>
            </button>
            <button
              type="button"
              onClick={() => resendVerificationEmail()}
              className="w-full py-2.5 px-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-main)] font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Resend Verification Email</span>
            </button>
            <button
              type="button"
              onClick={() => logout()}
              className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-main)] inline-flex items-center gap-1.5 cursor-pointer pt-1"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out and use another account</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return children;
};
