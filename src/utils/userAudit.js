const UserAuditLog = require('../models/userAuditLog.model.js');

const recordUserAudit = async (req, action, targetUser, details = {}) => {
  if (!req.user?.id || !req.user?.username) {
    throw new Error('No se pudo identificar al administrador para registrar la auditoría.');
  }

  return UserAuditLog.create({
    actorId: req.user.id,
    actorUsername: req.user.username,
    targetUserId: targetUser?._id || null,
    targetUsername: targetUser?.username || '',
    action,
    details
  });
};

module.exports = { recordUserAudit };
