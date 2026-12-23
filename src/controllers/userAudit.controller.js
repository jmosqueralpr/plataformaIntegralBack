const User = require('../models/user.model.js');
const UserAuditLog = require('../models/userAuditLog.model.js');

const normalizeRole = (role = 'user') => {
  const value = String(role || 'user').trim().toLowerCase().replace(/[_\s]+/g, '');
  if (value === 'superadmin') return 'superAdmin';
  return value;
};

const getAdminAuditLogs = async (req, res) => {
  try {
    const currentUser = await User.findById(req.user.id).select('role');
    if (!currentUser) return res.status(401).json({ message: 'Sesión inválida.' });

    const role = normalizeRole(currentUser.role);
    if (role !== 'admin' && role !== 'superAdmin') {
      return res.status(403).json({ message: 'No tienes permisos para consultar la auditoría.' });
    }

    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 50;
    const logs = await UserAuditLog.find({})
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return res.json({
      logs: logs.map((log) => ({
        id: log._id,
        actorUsername: log.actorUsername,
        targetUsername: log.targetUsername,
        action: log.action,
        details: log.details || {},
        createdAt: log.createdAt
      }))
    });
  } catch (error) {
    return res.status(500).json({ message: error.message || 'No se pudo cargar la auditoría.' });
  }
};

module.exports = { getAdminAuditLogs };
