const mongoose = require('mongoose');

const familyMemberSchema = new mongoose.Schema(
  {
    owner_user_id: { type: mongoose.Schema.Types.Mixed, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    relation: { type: String, required: true, trim: true },
    age: { type: Number, default: null },
    gender: { type: String, default: 'Not Specified' },
    consent_confirmed: { type: Boolean, required: true, default: false }
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    bufferCommands: false
  }
);

module.exports = mongoose.model('FamilyMember', familyMemberSchema);
