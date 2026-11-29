/**
 * MedGuardian AI — Premium AI Services
 *
 * 1. Advanced AI Health Insights (cross-report comparison, monthly patterns, doctor questions)
 * 2. Advanced AI Assistant (Q&A grounded in the user's uploaded reports)
 *
 * Never diagnoses diseases or replaces professional medical advice.
 */

const DISCLAIMER =
  'Informational summary only — not a medical diagnosis. Please review these patterns and questions with a qualified healthcare professional.';

const buildCrossReportInsights = (reports = [], values = []) => {
  const safeReports = Array.isArray(reports) ? reports : [];
  const safeValues = Array.isArray(values) ? values : [];

  // Group numeric biomarker values by parameter name across time
  const byParam = new Map();
  for (const v of safeValues) {
    const name = v.parameter_name || v.parameterName || v.name;
    const num = parseFloat(v.value);
    if (!name || isNaN(num)) continue;
    if (!byParam.has(name)) byParam.set(name, []);
    byParam.get(name).push({
      value: num,
      unit: v.unit || '',
      status: v.status || 'Normal',
      date: v.recorded_at || v.created_at || new Date()
    });
  }

  const comparisons = [];
  const doctorQuestions = [];

  for (const [param, entries] of byParam.entries()) {
    entries.sort((a, b) => new Date(a.date) - new Date(b.date));
    const first = entries[0];
    const latest = entries[entries.length - 1];
    const delta = Number((latest.value - first.value).toFixed(2));
    const trend = entries.length < 2 ? 'single-reading' : delta > 0 ? 'increased' : delta < 0 ? 'decreased' : 'stable';

    comparisons.push({
      parameter: param,
      readingsCount: entries.length,
      firstValue: first.value,
      latestValue: latest.value,
      unit: latest.unit,
      delta,
      trend,
      latestStatus: latest.status
    });

    if (latest.status && latest.status !== 'Normal') {
      doctorQuestions.push(
        `My ${param} is currently ${latest.value} ${latest.unit} (${latest.status}). What lifestyle or follow-up steps do you recommend?`
      );
    } else if (Math.abs(delta) > 0 && entries.length >= 2) {
      doctorQuestions.push(
        `My ${param} ${trend} from ${first.value} to ${latest.value} ${latest.unit} across ${entries.length} readings. Is this change within an expected range for me?`
      );
    }
  }

  if (doctorQuestions.length === 0) {
    doctorQuestions.push(
      'Are there any preventive screening tests I should schedule before my next routine checkup?'
    );
  }

  return {
    reportsAnalyzed: safeReports.length,
    parametersCompared: comparisons.length,
    comparisons,
    doctorQuestions: doctorQuestions.slice(0, 6),
    disclaimer: DISCLAIMER
  };
};

const answerReportQuestion = (question, reports = [], values = []) => {
  const q = String(question || '').trim().toLowerCase();
  if (!q) {
    return {
      answer: 'Please enter a question about your uploaded reports or medical terms.',
      matchedParameters: [],
      disclaimer: DISCLAIMER
    };
  }

  const matches = (values || []).filter((v) => {
    const name = String(v.parameter_name || v.parameterName || v.name || '').toLowerCase();
    return name && (q.includes(name) || name.split(/[\s()]+/).some((tok) => tok.length > 2 && q.includes(tok)));
  });

  if (matches.length > 0) {
    const lines = matches.slice(0, 5).map(
      (m) => `• ${m.parameter_name || m.name}: ${m.value} ${m.unit || ''} (${m.status || 'Recorded'})`
    );
    return {
      answer: `Based on your uploaded reports, here are the relevant recorded values:\n${lines.join('\n')}`,
      matchedParameters: matches.slice(0, 5).map((m) => m.parameter_name || m.name),
      disclaimer: DISCLAIMER
    };
  }

  const reportCount = (reports || []).length;
  return {
    answer: reportCount > 0
      ? `I reviewed your ${reportCount} uploaded report(s), but didn't find a specific parameter matching "${question}". Try asking about a specific lab marker (e.g. Hemoglobin, Glucose, ALT, Cholesterol) present in your reports.`
      : 'You have no uploaded reports yet. Upload a lab report first so I can answer questions using your report context.',
    matchedParameters: [],
    disclaimer: DISCLAIMER
  };
};

module.exports = { buildCrossReportInsights, answerReportQuestion, DISCLAIMER };
