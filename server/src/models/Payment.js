const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema(
  {
    user_id: { type: mongoose.Schema.Types.Mixed, ref: 'User', required: true, index: true },
    session_id: { type: String, required: true, unique: true, index: true },
    payment_intent_id: { type: String, sparse: true, unique: true, default: undefined },
    plan_type: { type: String, enum: ['monthly', 'yearly'], required: true },
    duration_days: { type: Number, required: true },
    amount_paise: { type: Number, required: true },
    currency: { type: String, default: 'inr' },
    status: {
      type: String,
      enum: ['created', 'paid', 'failed', 'expired'],
      default: 'created',
      index: true
    },
    processed_event_ids: { type: [String], default: [] },
    failure_reason: { type: String, default: '' }
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    bufferCommands: false
  }
);

module.exports = mongoose.model('Payment', paymentSchema);
