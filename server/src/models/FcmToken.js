const mongoose = require('mongoose');

const fcmTokenSchema = new mongoose.Schema(
  {
    user_id: { type: mongoose.Schema.Types.Mixed, ref: 'User', required: true, index: true },
    token: { type: String, required: true, unique: true, trim: true },
    timezone: { type: String, default: 'UTC', trim: true },
    device_label: { type: String, default: 'Web Browser', trim: true },
    active: { type: Boolean, default: true, index: true },
    last_seen_at: { type: Date, default: Date.now }
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    bufferCommands: false
  }
);

module.exports = mongoose.model('FcmToken', fcmTokenSchema);
