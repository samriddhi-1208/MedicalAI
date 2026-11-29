import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Crown, Lock, FileDown, Sparkles, Users, BarChart3, Send, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useHealthData } from '../context/HealthDataContext';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';

export const PremiumInsightsPage = () => {
  const { isPremium, API_BASE, getAuthHeaders } = useHealthData();
  const [insights, setInsights] = useState(null);
  const [family, setFamily] = useState([]);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [memberForm, setMemberForm] = useState({ name: '', relation: '', consentConfirmed: false });

  useEffect(() => {
    if (!isPremium) return;
    setLoadingInsights(true);
    Promise.all([
      fetch(`${API_BASE}/premium/insights`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
      fetch(`${API_BASE}/premium/family`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null)
    ]).then(([insData, famData]) => {
      if (insData && !insData.error) setInsights(insData);
      if (famData && Array.isArray(famData.members)) setFamily(famData.members);
    }).finally(() => setLoadingInsights(false));
  }, [isPremium, API_BASE]);

  if (!isPremium) {
    return (
      <div className="max-w-3xl mx-auto py-10 space-y-6 font-sans antialiased">
        <Card className="p-8 text-center space-y-4 border border-[var(--border-color)] bg-[var(--bg-surface)]">
          <div className="w-12 h-12 rounded-2xl bg-[#EEF7F1] dark:bg-[#568570]/20 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6 text-[var(--color-primary)]" />
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wider bg-[var(--color-primary)] text-white">
            <Crown className="w-3 h-3" /> Premium Feature
          </span>
          <h1 className="text-xl font-extrabold text-[var(--text-main)]">
            Unlock Advanced AI Insights, Doctor-Ready PDFs & Family Profiles
          </h1>
          <p className="text-xs text-[var(--text-muted)] max-w-lg mx-auto leading-relaxed">
            Your Free plan includes all essential healthcare features (report uploads, basic summaries, medicine reminders, FCM push alerts, and Emergency SOS). Upgrade to Premium for cross-report AI comparisons, consolidated doctor PDFs, and family health management.
          </p>
          <div className="pt-2">
            <Link to="/app/upgrade">
              <Button variant="primary" className="rounded-xl text-xs font-semibold cursor-pointer">
                Compare Free vs Premium Plans
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      const res = await fetch(`${API_BASE}/premium/doctor-report`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (!res.ok) throw new Error('Could not generate PDF');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'MedGuardian_Doctor_Report.pdf';
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Doctor-ready PDF downloaded.');
    } catch (err) {
      toast.error(err.message || 'Failed to download PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleAskAssistant = async (e) => {
    e.preventDefault();
    if (!question.trim()) return;
    const res = await fetch(`${API_BASE}/premium/assistant`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ question })
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data) setAnswer(data);
    else toast.error(data?.error || 'Assistant request failed.');
  };

  const handleAddFamily = async (e) => {
    e.preventDefault();
    const res = await fetch(`${API_BASE}/premium/family`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(memberForm)
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.member) {
      setFamily((prev) => [data.member, ...prev]);
      setMemberForm({ name: '', relation: '', consentConfirmed: false });
      toast.success('Family profile added.');
    } else {
      toast.error(data?.error || 'Could not add family profile.');
    }
  };

  const handleDeleteFamily = async (id) => {
    const res = await fetch(`${API_BASE}/premium/family/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (res.ok) {
      setFamily((prev) => prev.filter((m) => String(m._id) !== String(id)));
      toast.success('Family profile removed.');
    }
  };

  return (
    <div className="space-y-6 pb-12 max-w-5xl mx-auto font-sans antialiased">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[var(--text-main)] flex items-center gap-2">
            <Crown className="w-5 h-5 text-[var(--color-primary)]" />
            <span>Premium Health Intelligence</span>
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Cross-report AI insights, doctor-ready PDFs, and family health management.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          disabled={downloadingPdf}
          onClick={handleDownloadPdf}
          className="rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer"
        >
          <FileDown className="w-4 h-4" />
          <span>{downloadingPdf ? 'Generating PDF...' : 'Download Doctor-Ready PDF'}</span>
        </Button>
      </div>

      {/* Cross-Report AI Insights */}
      <Card className="p-5 space-y-4 border border-[var(--border-color)] bg-[var(--bg-surface)]">
        <h2 className="text-sm font-extrabold text-[var(--text-main)] flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[var(--color-primary)]" />
          <span>Multi-Report Parameter Comparisons</span>
        </h2>
        {loadingInsights ? (
          <p className="text-xs text-[var(--text-muted)]">Analyzing uploaded reports...</p>
        ) : insights?.comparisons?.length ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {insights.comparisons.map((c) => (
              <div key={c.parameter} className="p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-xs">
                <div className="font-bold text-[var(--text-main)]">{c.parameter}</div>
                <div className="text-[var(--text-muted)] mt-1">
                  {c.firstValue} → {c.latestValue} {c.unit} ({c.trend}, {c.readingsCount} reading(s))
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">Upload multiple reports to compare parameters over time.</p>
        )}
        {insights?.doctorQuestions?.length > 0 && (
          <div className="pt-2 border-t border-[var(--border-color)]">
            <div className="text-xs font-bold text-[var(--text-main)] mb-1.5">Questions to Discuss With Your Doctor</div>
            <ul className="list-disc pl-5 space-y-1 text-xs text-[var(--text-muted)]">
              {insights.doctorQuestions.map((q, idx) => <li key={idx}>{q}</li>)}
            </ul>
          </div>
        )}
      </Card>

      {/* Advanced AI Assistant */}
      <Card className="p-5 space-y-3 border border-[var(--border-color)] bg-[var(--bg-surface)]">
        <h2 className="text-sm font-extrabold text-[var(--text-main)] flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[var(--color-primary)]" />
          <span>Cross-Report AI Assistant</span>
        </h2>
        <form onSubmit={handleAskAssistant} className="flex gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about your uploaded reports (e.g. What is my ALT or Hemoglobin?)"
            className="med-input flex-1 text-xs"
          />
          <Button type="submit" variant="primary" size="sm" className="rounded-xl text-xs cursor-pointer flex items-center gap-1">
            <Send className="w-3.5 h-3.5" /> Ask
          </Button>
        </form>
        {answer && (
          <div className="p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-xs space-y-1.5">
            <p className="whitespace-pre-line text-[var(--text-main)]">{answer.answer}</p>
            <p className="text-[11px] text-[var(--text-muted)]">{answer.disclaimer}</p>
          </div>
        )}
      </Card>

      {/* Family Health Management */}
      <Card className="p-5 space-y-4 border border-[var(--border-color)] bg-[var(--bg-surface)]">
        <h2 className="text-sm font-extrabold text-[var(--text-main)] flex items-center gap-2">
          <Users className="w-4 h-4 text-[var(--color-primary)]" />
          <span>Family Health Profiles</span>
        </h2>
        <form onSubmit={handleAddFamily} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
          <input
            type="text"
            required
            value={memberForm.name}
            onChange={(e) => setMemberForm({ ...memberForm, name: e.target.value })}
            placeholder="Family member name"
            className="med-input text-xs"
          />
          <input
            type="text"
            required
            value={memberForm.relation}
            onChange={(e) => setMemberForm({ ...memberForm, relation: e.target.value })}
            placeholder="Relation (e.g. Mother)"
            className="med-input text-xs"
          />
          <Button type="submit" variant="primary" size="sm" className="rounded-xl text-xs cursor-pointer">
            Add Family Profile
          </Button>
          <label className="sm:col-span-3 flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <input
              type="checkbox"
              checked={memberForm.consentConfirmed}
              onChange={(e) => setMemberForm({ ...memberForm, consentConfirmed: e.target.checked })}
            />
            <span>I confirm I have authorization and consent to manage this family member&apos;s health records.</span>
          </label>
        </form>
        {family.length > 0 && (
          <div className="space-y-2">
            {family.map((m) => (
              <div key={m._id} className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-xs">
                <span><strong>{m.name}</strong> ({m.relation})</span>
                <button type="button" onClick={() => handleDeleteFamily(m._id)} className="text-rose-500 hover:text-rose-600 cursor-pointer">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
