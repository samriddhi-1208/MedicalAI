import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ArrowRight, Lock, Mail, User, Activity, Eye, EyeOff, Check, X, Siren, Sun, Moon } from 'lucide-react';
import toast from 'react-hot-toast';
import { useHealthData } from '../context/HealthDataContext';
import { useTheme } from '../context/ThemeContext';

export const SignupPage = () => {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { signup, loginWithGoogle, isFirebaseConfigured } = useHealthData();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  // Live password complexity conditions
  const hasLength = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password);

  const isPasswordValid = hasLength && hasUpper && hasLower && hasNumber && hasSpecial;

  const handleSignup = async (e) => {
    e.preventDefault();

    if (!fullName || !email || !password || !confirmPassword) {
      toast.error("Please fill in all required fields.");
      return;
    }

    if (password !== confirmPassword) {
      toast.error("Passwords do not match. Please re-enter.");
      return;
    }

    if (!isPasswordValid) {
      toast.error("Password must meet all complexity requirements: 1 uppercase, 1 lowercase, 1 number, 1 special character, and min 8 characters.");
      return;
    }

    setLoading(true);
    try {
      const res = await signup({
        name: fullName,
        email,
        password,
        confirmPassword
      });

      if (res && res.success) {
        navigate('/complete-profile');
      } else {
        setLoading(false);
      }
    } catch (err) {
      toast.error(err.message || "Failed to create account. Please try again.");
      setLoading(false);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-main)] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8 font-sans antialiased relative">
      
      {/* Top Floating Controls: Theme Toggle */}
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6 flex items-center gap-2 z-20">
        <button
          type="button"
          onClick={toggleTheme}
          className="p-2 sm:px-3 sm:py-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] bg-[var(--bg-surface)] border border-[var(--border-color)] transition-colors cursor-pointer shadow-xs flex items-center gap-2"
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-[var(--color-primary)]" />}
          <span className="text-xs font-bold hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>

      {/* Zero-Login Emergency SOS Quick Access Banner */}
      <div className="sm:mx-auto sm:w-full sm:max-w-md mb-6">
        <div className="p-3.5 bg-[#3A2028] text-white rounded-2xl shadow-md border border-[#A83D49] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-white/10 rounded-xl border border-[#A83D49]/50">
              <Siren className="w-5 h-5 text-[#F3C6CB]" />
            </div>
            <div>
              <div className="text-xs sm:text-[13px] font-black uppercase tracking-wider text-[#F3C6CB]">Medical Emergency?</div>
              <div className="text-xs sm:text-[13px] font-bold text-white">No Login / No Password Needed</div>
            </div>
          </div>
          <Link
            to="/sos"
            className="px-3.5 py-2 bg-white text-[#C94B55] hover:bg-[#FDF2F4] text-xs font-black rounded-xl shadow-xs uppercase tracking-wider transition-all transform hover:scale-105 active:scale-95 shrink-0 border border-[#A83D49]/30"
          >
            Open SOS Now ⚡
          </Link>
        </div>
      </div>

      {/* Brand Header */}
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center space-y-3">
        <Link to="/" className="inline-flex items-center gap-3 transition-transform hover:scale-105">
          <div className="w-11 h-11 rounded-2xl bg-[var(--color-primary)] text-white flex items-center justify-center font-bold shadow-md">
            <Activity className="w-6 h-6 text-[var(--color-accent)]" />
          </div>
          <span className="font-extrabold text-2xl text-[var(--text-main)] tracking-tight">
            MedGuardian<span className="text-[var(--color-primary)]"> AI</span>
          </span>
        </Link>
        <h2 className="text-2.5xl font-extrabold text-[var(--text-main)] tracking-tight">
          Create Your Patient Account
        </h2>
        <p className="text-xs font-medium text-[var(--text-muted)]">
          Get started with instant medical report OCR parsing & emergency protection
        </p>
      </div>

      {/* Card Form */}
      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] py-8 px-6 shadow-xl rounded-2xl sm:px-8 space-y-6">
          
          <form onSubmit={handleSignup} className="space-y-4">
            
            <div className="med-form-group">
              <label htmlFor="fullName" className="block text-xs font-bold text-[var(--text-main)] mb-1.5">Full Name</label>
              <div className="relative w-full">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[var(--text-subtle)] z-10">
                  <User className="w-4.5 h-4.5 text-[var(--color-primary)]" />
                </div>
                <input
                  id="fullName"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Alex Johnson"
                  className="med-input w-full block !pl-11"
                  required
                />
              </div>
            </div>

            <div className="med-form-group">
              <label htmlFor="email" className="block text-xs font-bold text-[var(--text-main)] mb-1.5">Email Address</label>
              <div className="relative w-full">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[var(--text-subtle)] z-10">
                  <Mail className="w-4.5 h-4.5 text-[var(--color-primary)]" />
                </div>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="patient@example.com"
                  className="med-input w-full block !pl-11"
                  required
                />
              </div>
            </div>

            <div className="med-form-group">
              <label htmlFor="password" className="block text-xs font-bold text-[var(--text-main)] mb-1.5">Password</label>
              <div className="relative w-full">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[var(--text-subtle)] z-10">
                  <Lock className="w-4.5 h-4.5 text-[var(--color-primary)]" />
                </div>
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 8 chars (e.g. SecureP@ss123)"
                  className="med-input w-full block !pl-11 !pr-10"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer z-10"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Password Requirement Live Checklist */}
              {password && (
                <div className="mt-2.5 p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-[11px] space-y-1.5">
                  <p className="font-bold text-[var(--text-main)] mb-1">Password Criteria:</p>
                  <div className="grid grid-cols-2 gap-x-2 gap-y-1 font-medium">
                    <span className={`flex items-center gap-1 ${hasUpper ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-[var(--text-muted)]'}`}>
                      {hasUpper ? <Check className="w-3 h-3 text-emerald-600" /> : <X className="w-3 h-3 text-rose-500" />}
                      1 Uppercase (A-Z)
                    </span>
                    <span className={`flex items-center gap-1 ${hasLower ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-[var(--text-muted)]'}`}>
                      {hasLower ? <Check className="w-3 h-3 text-emerald-600" /> : <X className="w-3 h-3 text-rose-500" />}
                      1 Lowercase (a-z)
                    </span>
                    <span className={`flex items-center gap-1 ${hasNumber ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-[var(--text-muted)]'}`}>
                      {hasNumber ? <Check className="w-3 h-3 text-emerald-600" /> : <X className="w-3 h-3 text-rose-500" />}
                      1 Number (0-9)
                    </span>
                    <span className={`flex items-center gap-1 ${hasSpecial ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-[var(--text-muted)]'}`}>
                      {hasSpecial ? <Check className="w-3 h-3 text-emerald-600" /> : <X className="w-3 h-3 text-rose-500" />}
                      1 Special (!@#$%)
                    </span>
                  </div>
                  <div className={`pt-1 border-t border-[var(--border-color)] flex items-center gap-1 ${hasLength ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-[var(--text-muted)]'}`}>
                    {hasLength ? <Check className="w-3 h-3 text-emerald-600" /> : <X className="w-3 h-3 text-rose-500" />}
                    At least 8 characters long
                  </div>
                </div>
              )}
            </div>

            <div className="med-form-group">
              <label htmlFor="confirmPassword" className="block text-xs font-bold text-[var(--text-main)] mb-1.5">Confirm Password</label>
              <div className="relative w-full">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[var(--text-subtle)] z-10">
                  <Lock className="w-4.5 h-4.5 text-[var(--color-primary)]" />
                </div>
                <input
                  id="confirmPassword"
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="med-input w-full block !pl-11"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 px-4 rounded-xl bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer mt-2"
            >
              {loading ? (
                <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Create Account & Setup Profile</span>
                  <ArrowRight className="w-4 h-4 text-white" />
                </>
              )}
            </button>
          </form>

          {isFirebaseConfigured && (
            <>
              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-[var(--border-color)]" />
                <span className="shrink mx-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">or</span>
                <div className="flex-grow border-t border-[var(--border-color)]" />
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  setLoading(true);
                  const res = await loginWithGoogle();
                  setLoading(false);
                  if (res && res.success) {
                    navigate(res.profileCompleted ? '/app/dashboard' : '/complete-profile');
                  }
                }}
                className="w-full py-3 px-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-main)] font-semibold text-sm flex items-center justify-center gap-2.5 transition-all cursor-pointer"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
                <span>Continue with Google</span>
              </button>
            </>
          )}

          <div className="text-center pt-3 border-t border-[var(--border-color)]">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Already have an account?{' '}
              <Link to="/login" className="font-bold text-[var(--color-primary)] hover:underline ml-1">
                Sign In
              </Link>
            </p>
          </div>

        </div>
      </div>

    </div>
  );
};
