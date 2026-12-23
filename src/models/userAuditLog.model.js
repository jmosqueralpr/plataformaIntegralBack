const mongoose = require('mongoose');

const userAuditLogSchema = new mongoose.Schema({
  actorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  actorUsername: {
    type: String,
    required: true,
    trim: true
  },
  targetUserId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  targetUsername: {
    type: String,
    default: ''
  },
  action: {
    type: String,
    enum: [
      'user_created',
      'user_updated',
      'user_password_reset',
      'user_deleted',
      'user_access_changed',
      'user_page_access_changed',
      'user_page_access_profile_changed'
    ],
    required: true
  },
  details: {
    type: mongoose.Schema.Types.Mixed,
    default: () => ({})
  }
}, {
  timestamps: true
});

userAuditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('UserAuditLog', userAuditLogSchema);
