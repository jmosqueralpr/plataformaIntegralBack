const User = require('../models/user.model.js');

const normalizeRole = (role = 'user') => {
    const value = String(role || 'user').trim();
    if (!value) return 'user';

    const sanitized = value.toLowerCase().replace(/[_\s]+/g, '');
    const roleMap = {
        superadmin: 'superAdmin',
        admin: 'admin',
        manager: 'manager',
        coordinator: 'coordinator',
        technician: 'technician',
        user: 'user',
        guest: 'guest'
    };

    return roleMap[sanitized] || 'user';
};

const verifyPageAccess = (pageKey) => {
    return async (req, res, next) => {
        try {
            const user = await User.findById(req.user.id).select('role isActive pageAccess');
            if (!user) {
                return res.status(404).json({ message: 'Usuario no encontrado.' });
            }

            const userRole = normalizeRole(user.role);

            if (userRole === 'superAdmin') {
                return next();
            }

            if (user.isActive === false) {
                return res.status(403).json({ message: 'Tu cuenta ha sido deshabilitada. Contactá al administrador.' });
            }

            if (!user.pageAccess) {
                return next();
            }

            const pageAccess = user.pageAccess.get(pageKey);
            const hasAccess = pageAccess ? pageAccess.access : true;

            if (!hasAccess) {
                return res.status(403).json({ message: `No tenés permisos para acceder a ${pageKey}.` });
            }

            next();
        } catch (error) {
            return res.status(500).json({ message: error.message || 'Error al verificar permisos de página.' });
        }
    };
};

module.exports = { verifyPageAccess };