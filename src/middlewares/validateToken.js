// src/middlewares/validateToken.js
const jwt = require("jsonwebtoken");
const { TOKEN_SECRET } = require("../config");
const User = require("../models/user.model.js");
const { getAccessDaysRemaining } = require("../utils/accessPeriod.js");

const authRequired = async (req, res, next) => {
    const { token } = req.cookies || {};

    if (!token) {
        return res.status(401).json({ message: "No token, authorization denied" });
    }

    let decoded;
    try {
        decoded = jwt.verify(token, TOKEN_SECRET);
    } catch (error) {
        return res.status(401).json({ message: "Invalid Token" });
    }

    try {
        const user = await User.findById(decoded.id).select("isActive mustChangePassword sessionVersion accessExpiresOn");
        if (!user) {
            return res.status(401).json({ message: "Usuario no encontrado." });
        }
        if ((decoded.sessionVersion || 0) !== (user.sessionVersion || 0)) {
            return res.status(401).json({ message: "La sesión expiró. Iniciá sesión nuevamente." });
        }
        if (user.isActive === false) {
            return res.status(403).json({ message: "Tu cuenta ha sido deshabilitada." });
        }

        const accessDaysRemaining = getAccessDaysRemaining(user.accessExpiresOn);
        if (accessDaysRemaining !== null && accessDaysRemaining < 0) {
            return res.status(403).json({
                message: "El período de acceso de tu cuenta venció. Contactá al administrador.",
                accessExpired: true
            });
        }

        const mustChangePassword = user.mustChangePassword === true;
        if (mustChangePassword && !(req.method === "PUT" && req.path === "/change-password")) {
            return res.status(403).json({
                message: "Debes cambiar tu contraseña temporal para continuar.",
                mustChangePassword: true
            });
        }

        req.user = { ...decoded, mustChangePassword, accessDaysRemaining };
        return next();
    } catch (error) {
        return next(error);
    }
};

module.exports = { authRequired };