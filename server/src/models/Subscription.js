const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema(
  {
    user_id: { type: mongoose.Schema.Types.Mixed, ref: 'User', required: true, unique: true, index: true },
    plan: { type: String, enum: ['free', 'premium'], default: 'free' },
    status: { type: String, enum: ['active', 'expired', 'cancelled'], default: 'active' },
    started_at: { type: Date, default: Date.now },
    expires_at: { type: Date, default: null },
    storage_used_bytes: { type: Number, default: 0 },
    ai_requests_today: { type: Number, default: 0 },
    ai_window_date: { type: String, default: () => new Date().toISOString().split('T')[0] },
    ai_requests_month: { type: Number, default: 0 },
    ai_month_key: { type: String, default: () => new Date().toISOString().slice(0, 7) },
    ai_failed_requests: { type: Number, default: 0 }
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    bufferCommands: false
  }
);

module.exports = mongoose.model('Subscription', subscriptionSchema);
