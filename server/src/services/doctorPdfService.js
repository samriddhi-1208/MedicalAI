/**
 * MedGuardian AI — Doctor-Ready Consolidated PDF Report Generator
 */

const PDFDocument = require('pdfkit');

const generateDoctorReportPdf = ({ user, reports = [], values = [], medicines = [] }) => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50, size: 'A4' });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      // Header
      doc.fontSize(20).fillColor('#2C4A3E').text('MedGuardian AI — Consolidated Health Summary', { align: 'left' });
      doc.moveDown(0.3);
      doc.fontSize(10).fillColor('#64748B').text(`Generated: ${new Date().toLocaleString()}`);
      doc.moveDown(1);

      // Patient Information
      doc.fontSize(13).fillColor('#0F172A').text('Patient Information', { underline: true });
      doc.moveDown(0.3);
      doc.fontSize(10).fillColor('#334155');
      doc.text(`Name: ${user?.full_name || user?.name || 'Patient'}`);
      doc.text(`Email: ${user?.email || 'N/A'}`);
      if (user?.blood_group) doc.text(`Blood Group: ${user.blood_group}`);
      if (user?.primary_physician) doc.text(`Primary Physician: ${user.primary_physician}`);
      doc.moveDown(1);

      // Reports Summary
      doc.fontSize(13).fillColor('#0F172A').text(`Uploaded Medical Reports (${reports.length})`, { underline: true });
      doc.moveDown(0.3);
      doc.fontSize(10).fillColor('#334155');
      if (reports.length === 0) {
        doc.text('No medical reports uploaded yet.');
      } else {
        reports.slice(0, 10).forEach((r, idx) => {
          doc.text(`${idx + 1}. ${r.title || r.file_name || 'Medical Report'} (${new Date(r.created_at || Date.now()).toLocaleDateString()})`);
        });
      }
      doc.moveDown(1);

      // Key Biomarkers
      doc.fontSize(13).fillColor('#0F172A').text(`Recorded Biomarkers (${values.length})`, { underline: true });
      doc.moveDown(0.3);
      doc.fontSize(10).fillColor('#334155');
      if (values.length === 0) {
        doc.text('No biomarker values recorded.');
      } else {
        values.slice(0, 20).forEach((v) => {
          doc.text(`• ${v.parameter_name || v.name}: ${v.value} ${v.unit || ''} [${v.status || 'Normal'}]`);
        });
      }
      doc.moveDown(1);

      // Active Medications
      doc.fontSize(13).fillColor('#0F172A').text(`Active Medications (${medicines.length})`, { underline: true });
      doc.moveDown(0.3);
      doc.fontSize(10).fillColor('#334155');
      if (medicines.length === 0) {
        doc.text('No active medications scheduled.');
      } else {
        medicines.slice(0, 15).forEach((m) => {
          doc.text(`• ${m.name} — ${m.dose || m.dosage || '1 dose'} (${m.frequency || 'Once daily'} at ${m.scheduled_time || '08:00 AM'})`);
        });
      }

      doc.moveDown(1.5);
      doc.fontSize(8).fillColor('#64748B').text(
        'Disclaimer: This consolidated report is generated from patient-uploaded records for discussion with a qualified physician. It does not constitute a medical diagnosis.'
      );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
};

module.exports = { generateDoctorReportPdf };
