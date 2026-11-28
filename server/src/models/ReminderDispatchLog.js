const mongoose = require('mongoose');

const reminderDispatchLogSchema = new mongoose.Schema(
  {
    user_id: { type: mongoose.Schema.Types.Mixed, ref: 'User', required: true },
    medicine_id: { type: mongoose.Schema.Types.Mixed, ref: 'Medicine', required: true },
    occurrence_key: { type: String, required: true }, // e.g. "2026-11-29_08:00" in user's timezone
    sent_at: { type: Date, default: Date.now }
  },
  {
    timestamps: false,
    bufferCommands: false
  }
);

// Guarantees at most one push notification per user + medicine + scheduled occurrence
reminderDispatchLogSchema.index({ user_id: 1, medicine_id: 1, occurrence_key: 1 }, { unique: true });

module.exports = mongoose.model('ReminderDispatchLog', reminderDispatchLogSchema);
