import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, Crown, ShieldCheck, ArrowRight, CreditCard } from 'lucide-react';
import toast from 'react-hot-toast';
import { useHealthData } from '../context/HealthDataContext';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';

export const UpgradePage = () => {
  const [searchParams] = useSearchParams();
  const { subscription, isPremium, API_BASE, getAuthHeaders } = useHealthData();
  const [payingPlan, setPayingPlan] = useState(null);
  const [statusNotice, setStatusNotice] = useState(null);

  useEffect(() => {
    const statusParam = searchParams.get('status');
    const sessionId = searchParams.get('session_id');

    if (statusParam === 'cancelled') {
      setStatusNotice({ type: 'cancelled', message: 'Checkout was cancelled. Your Free plan remains active.' });
      return;
    }

    if (statusParam === 'success' && sessionId) {
      fetch(`${API_BASE}/payments/status/${encodeURIComponent(sessionId)}`, {
        headers: getAuthHeaders()
      })
        .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
        .then(({ ok, d }) => {
          if (ok && d?.paymentStatus === 'paid') {
            setStatusNotice({
              type: 'success',
              message: 'Payment confirmed! Your Premium subscription is active.'
            });
            toast.success('Premium subscription is active!');
          } else {
            setStatusNotice({
              type: 'pending',
              message: 'Payment received — waiting for Stripe webhook confirmation. Please refresh in a moment.'
            });
          }
        })
        .catch(() => {});
    }
  }, [searchParams, API_BASE]);

  const handleCheckout = async (planType) => {
    setPayingPlan(planType);
    try {
      const res = await fetch(`${API_BASE}/payments/create-checkout-session`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ planType })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.url) {
        toast.error(data?.error || 'Could not start Stripe Checkout.');
        return;
      }
      window.location.href = data.url;
    } catch (err) {
      toast.error(err.message || 'Unable to start Stripe Checkout.');
    } finally {
      setPayingPlan(null);
    }
  };

  const freeFeatures = [
    'Medical report uploading & AI extraction',
    'Basic AI-generated report summaries',
    'Medical terminology explanations',
    'Basic health trends & dashboard',
    'Medicine scheduling & FCM push reminders',
    'Emergency SOS & Nodemailer contact alerts',
    `${subscription?.limits?.storageMb || 25} MB document cloud storage`
  ];

  const premiumFeatures = [
    'Advanced AI Health Insights across multiple reports',
    'Monthly parameter comparisons & pattern explanations',
    'Doctor discussion question generator',
    'Advanced Health Analytics & yearly progress reports',
    'Doctor-ready consolidated PDF report downloads',
    'Family Health Management (separate consented profiles)',
    'Cross-report AI Assistant Q&A',
    '500 MB extended cloud storage'
  ];

  return (
    <div className="space-y-8 pb-12 max-w-5xl mx-auto font-sans antialiased">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[var(--text-main)] tracking-tight">
            MedGuardian AI Plans
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-1">
            Essential healthcare, SOS alerts, and medication reminders are always free.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-main)]">
          <ShieldCheck className="w-4 h-4 text-[var(--color-primary)]" />
          <span>
            Current Plan: {isPremium ? 'Premium' : 'Free (₹0)'}
            {isPremium && subscription?.expiresAt
              ? ` (expires ${new Date(subscription.expiresAt).toLocaleDateString()})`
              : ''}
          </span>
        </div>
      </div>

      {statusNotice && (
        <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-main)]">
          {statusNotice.message}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Free Plan */}
        <Card className="p-6 flex flex-col justify-between border border-[var(--border-color)] bg-[var(--bg-surface)]">
          <div className="space-y-5">
            <div>
              <span className="inline-block px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wider bg-[#EEF7F1] text-[#3D6352] dark:bg-[#568570]/20 dark:text-[#6B9B85]">
                Essential Care
              </span>
              <h2 className="text-xl font-extrabold text-[var(--text-main)] mt-3">Free Plan</h2>
              <div className="text-3xl font-black text-[var(--text-main)] mt-1">
                ₹0 <span className="text-xs font-medium text-[var(--text-muted)]">/ forever</span>
              </div>
            </div>

            <ul className="space-y-2.5 text-xs text-[var(--text-main)]">
              {freeFeatures.map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[var(--color-primary)] shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="pt-6 mt-6 border-t border-[var(--border-color)]">
            <Link to="/app/dashboard">
              <Button variant="outline" className="w-full rounded-xl text-xs font-semibold cursor-pointer">
                {isPremium ? 'Included in Your Plan' : 'Current Active Plan'}
              </Button>
            </Link>
          </div>
        </Card>

        {/* Premium Plan */}
        <Card className="p-6 flex flex-col justify-between border-2 border-[var(--color-primary)] bg-[var(--bg-surface)]">
          <div className="space-y-5">
            <div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wider bg-[var(--color-primary)] text-white">
                <Crown className="w-3 h-3" /> Premium (Stripe Test Mode)
              </span>
              <h2 className="text-xl font-extrabold text-[var(--text-main)] mt-3">Premium Plan</h2>
              <div className="text-sm font-bold text-[var(--text-main)] mt-1">
                ₹99 / 30 days &nbsp;•&nbsp; ₹799 / 365 days
              </div>
            </div>

            <ul className="space-y-2.5 text-xs text-[var(--text-main)]">
              {premiumFeatures.map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[var(--color-primary)] shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="pt-6 mt-6 border-t border-[var(--border-color)] space-y-2.5">
            {isPremium && (
              <Link to="/app/premium">
                <Button variant="outline" className="w-full rounded-xl text-xs font-semibold cursor-pointer flex items-center justify-center gap-2 mb-2">
                  <span>Open Premium Insights</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </Link>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Button
                variant="primary"
                disabled={payingPlan !== null}
                onClick={() => handleCheckout('monthly')}
                className="w-full rounded-xl text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>{payingPlan === 'monthly' ? 'Redirecting...' : 'Monthly ₹99'}</span>
              </Button>
              <Button
                variant="primary"
                disabled={payingPlan !== null}
                onClick={() => handleCheckout('yearly')}
                className="w-full rounded-xl text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>{payingPlan === 'yearly' ? 'Redirecting...' : 'Yearly ₹799'}</span>
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
};
