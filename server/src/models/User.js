const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Firebase Authentication UID. Sparse+unique: legacy users have none until migrated/linked.
    firebase_uid: { type: String, unique: true, sparse: true, index: true, default: undefined },
    auth_provider: { type: String, default: 'password' },
    email_verified: { type: Boolean, default: false },
    // Legacy bcrypt hash. Not required: Firebase users authenticate with Firebase, not this field.
    password_hash: { type: String, default: '' },
    full_name: { type: String, required: true, default: '' },
    phone: { type: String, default: '' },
    date_of_birth: { type: String, default: '' },
    age: { type: Number, default: 0 },
    gender: { type: String, default: 'Female' },
    height: { type: String, default: '' },
    height_unit: { type: String, default: 'cm' },
    weight: { type: String, default: '' },
    weight_unit: { type: String, default: 'kg' },
    blood_group: { type: String, default: 'Not Known' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    country: { type: String, default: 'India' },
    occupation: { type: String, default: '' },
    primary_physician: { type: String, default: '' },
    profile_completed: { type: Boolean, default: false },
    otp_hash: { type: String, default: null },
    otp_expires_at: { type: Date, default: null },
    otp_attempts: { type: Number, default: 0 },
    otp_last_sent_at: { type: Date, default: null }
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
    bufferCommands: false
  }
);

userSchema.virtual('id').get(function () {
  return this._id ? (this._id.toHexString ? this._id.toHexString() : String(this._id)) : '';
});

module.exports = mongoose.model('User', userSchema);
