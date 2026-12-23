
const crypto = require('crypto');
const User = require('../models/user.model.js');
const Expiration = require('../models/expiration.model.js');
const bcrypt = require('bcryptjs');
const createAccessToken = require('../libs/jwt.js');
const { isValidAccessExpiryDate, getAccessDaysRemaining } = require('../utils/accessPeriod.js');
const { PAGE_ACCESS_KEYS, PAGE_ACCESS_PROFILES } = require('../utils/pageAccess.js');
const { recordUserAudit } = require('../utils/userAudit.js');

const DEFAULT_USER_PREFERENCES = {
    taskReminders: true,
    dashboardTips: false
};

const normalizeUserPreferences = (preferences) => ({
    taskReminders: preferences?.taskReminders !== false,
    dashboardTips: preferences?.dashboardTips === true
});

const getPageAccessValue = (entry) => (
    entry && typeof entry === 'object' ? entry.access !== false : entry !== false
);

const recordAdminAction = async (req, action, targetUser, details = {}) => {
    try {
        await recordUserAudit(req, action, targetUser, details);
        return null;
    } catch (error) {
        console.error(`No se pudo registrar la auditoría (${action}): ${error.message}`);
        return 'La acción se completó, pero no se pudo registrar en el historial de auditoría.';
    }
};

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

const ensureAdminAccess = async (req, res) => {
    const currentUser = await User.findById(req.user.id).select('role');
    if (!currentUser) {
        res.status(404).json({ message: 'Usuario no encontrado.' });
        return false;
    }

    const currentRole = normalizeRole(currentUser.role);
    if (currentRole !== 'admin' && currentRole !== 'superAdmin') {
        res.status(403).json({ message: 'No tienes permisos para administrar usuarios.' });
        return false;
    }

    return true;
};

const ensureSuperAdminAccess = async (req, res) => {
    const currentUser = await User.findById(req.user.id).select('role');
    if (!currentUser) {
        res.status(404).json({ message: 'Usuario no encontrado.' });
        return false;
    }

    const currentRole = normalizeRole(currentUser.role);
    if (currentRole !== 'superAdmin') {
        res.status(403).json({ message: 'Solo un super administrador puede realizar esta acción.' });
        return false;
    }

    return true;
};

const canEditUser = async (currentUserId, targetUserId, currentRole) => {
    // El superAdmin no se puede editar a sí mismo desde acá (se maneja en el front)
    if (currentUserId.toString() === targetUserId.toString()) {
        return false;
    }

    const targetUser = await User.findById(targetUserId).select('role isActive');
    if (!targetUser) {
        return false;
    }

    const targetRole = normalizeRole(targetUser.role);

    // Nadie puede deshabilitar o editar al superAdmin
    if (targetRole === 'superAdmin') {
        return false;
    }

    // El admin no puede editar a otro admin ni al superAdmin
    if (currentRole === 'admin' && targetRole === 'admin') {
        return false;
    }

    return true;
};

//REGISTER

const register = async (req, res) => { //Le agrege a la funcion async porque necesito el await para guardar en mongoDB. Ademas lo que es asincrono lo guardo en un try/catch.

    const { email, password, username, phone, telegramChatId } = req.body; //Extraigo los datos que necesito del body.
    const passwordHash = await bcrypt.hash(password, 10); //Encripto la contraseña y la guardo en la variabla hash

    try {
        const newUser = new User({
            username,
            email,
            password: passwordHash, //Guardo la contraseña como hash.
            role: 'user',
            phone,
            telegramChatId,
        })
    
        const userSaved = await newUser.save(); //Este save va a guardar el usuario en mongoDB. Ademas se guarda en userSaved para tener los datos del id y de la fecha de creación.


        const token = await createAccessToken.createAccessToken({
            id: userSaved._id,
            username: userSaved.username,
            role: userSaved.role,
            sessionVersion: userSaved.sessionVersion
        });

        res.cookie('token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            path: "/",
            maxAge: 3600000
        });     //Genero la cookie token.
        res.json({                      //Devuelvo los datos de usuario al front.
            id: userSaved._id,
            username: userSaved.username,
            email: userSaved.email,
            role: userSaved.role,
            createdAt: userSaved.createdAt,
            updatedAt: userSaved.updatedAt
        }); 

    } catch (error) {
        
        res.status(500).json( { messaje: error.messaje } );
        
    }
    
};

/* 
Para probarlo hacer un POST a:
http://localhost:3000/api/register

con el json correspondiente:
{
  "username":"invitados6",
  "email":"invitados6@gmail.com",
  "password":"invitados6"
}

*/

//LOGIN

const login = async (req, res) => { //Le agrege a la funcion async porque necesito el await para guardar en mongoDB. Ademas lo que es asincrono lo guardo en un try/catch.

    const { username, email, password } = req.body; //Extraigo los datos que necesito del body.

    try {

        // const userFound = await User.findOne({ email }); //Busco en la base de datos un usuario que coincida.
        const userFound = await User.findOne({
            $or: [{ email }, { username }] // Se usa $or para buscar por email o username
          });

        if (!userFound) return res.status(400).json({ message: "User nor found" }); //Si no encuentra usuario termino acá.
        
        const isMatch = await bcrypt.compare(password, userFound.password); //Comparo el password
        
        if (!isMatch) return res.status(400).json({ message: "Invalid credentials" });

        if (!userFound.isActive) {
            return res.status(403).json({ message: "Tu cuenta ha sido deshabilitada. Contactá al administrador." });
        }

        const accessDaysRemaining = getAccessDaysRemaining(userFound.accessExpiresOn);
        if (accessDaysRemaining !== null && accessDaysRemaining < 0) {
            return res.status(403).json({
                message: 'El período de acceso de tu cuenta venció. Contactá al administrador.',
                accessExpired: true
            });
        }
 
        const token = await createAccessToken.createAccessToken({
            id: userFound._id,
            username: userFound.username,
            role: userFound.role,
            sessionVersion: userFound.sessionVersion
        });

        /* res.cookie('token', token);     //Genero la cookie token. */
        /* Esto es una correccion porque no andaba bien el logout, no borraba la cookie: */
        res.cookie('token', token, {
            httpOnly: true,      // Evita que el frontend acceda a la cookie por JavaScript
            secure: process.env.NODE_ENV === "production", // Solo en HTTPS en producción
            sameSite: "lax",     // Permite cookies en navegaciones de nivel superior (cross-site)
            path: "/",           // Se aplica a toda la app
            maxAge: 3600000      // Expira en 1 hora (opcional, depende de tu implementación)
        });

        /* --- Resumen de vencimientos para notificar al iniciar sesión (umbral 10 días) --- */
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tenDaysLater = new Date(today);
        tenDaysLater.setDate(tenDaysLater.getDate() + 10);

        const userExpirations = await Expiration.find({
            assignedTo: userFound.username
        });

        const vencidos = [];
        const proximos = [];

        userExpirations.forEach((exp) => {
            if (!exp.expirationDate) return;
            const expDate = new Date(exp.expirationDate);
            expDate.setHours(0, 0, 0, 0);
            if (expDate < today) {
                vencidos.push(exp);
            } else if (expDate <= tenDaysLater) {
                proximos.push(exp);
            }
        });

        vencidos.sort((a, b) => new Date(a.expirationDate) - new Date(b.expirationDate));
        proximos.sort((a, b) => new Date(a.expirationDate) - new Date(b.expirationDate));

        // Vencimiento más urgente: el vencido más antiguo, si no, el próximo más cercano
        const proximoMasUrgente = vencidos.length > 0 ? vencidos[0] : (proximos.length > 0 ? proximos[0] : null);

        const expirationSummary = {
            vencidos: vencidos.slice(0, 5),
            proximos: proximos.slice(0, 5),
            proximoMasUrgente
        };

        res.json({                      //Devuelvo los datos de usuario al front.
            id: userFound._id,
            username: userFound.username,
            email: userFound.email,
            role: userFound.role,
            mustChangePassword: userFound.mustChangePassword === true,
            accessExpiresOn: userFound.accessExpiresOn || null,
            accessDaysRemaining,
            preferences: normalizeUserPreferences(userFound.preferences),
            createdAt: userFound.createdAt,
            updatedAt: userFound.updatedAt,
            expirationSummary
        }); 

    } catch (error) {
        
        res.status(500).json({ message: error.message || 'No se pudo iniciar sesión.' });
        
    }
    
};

/* 
Para probarlo hacer un POST a:
http://localhost:3000/api/login

con el json del usuario correspondiente:
{
  "email":"invitados6@gmail.com",
  "password":"invitados6"
}


*/

//CHANGEMAIL

const changeEmail = async (req, res) => {
    const { newEmail } = req.body;

    try {
        // 1️⃣ Buscar el usuario en la base de datos
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: "User not found" });

        // 2️⃣ Verificar si el nuevo email es diferente al actual
        if (user.email === newEmail) {
            return res.status(400).json({ message: "New email must be different from the current email" });
        }

        // 3️⃣ Actualizar el email en la base de datos
        user.email = newEmail;
        const userUpdated = await user.save();

        // 4️⃣ Responder con los datos actualizados
        res.json({
            message: "Email updated successfully",
            id: userUpdated._id,
            username: userUpdated.username,
            email: userUpdated.email,
            createdAt: userUpdated.createdAt,
            updatedAt: userUpdated.updatedAt
        });

    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};


//CHANGEPASSWORD

const changePassword = async (req, res) => {

    const { oldPassword, newPassword } = req.body;

    try {
        // 1️⃣ Buscar el usuario en la base de datos
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: "User not found" });

        // 2️⃣ Verificar que la contraseña actual es correcta
        const isMatch = await bcrypt.compare(oldPassword, user.password);
        if (!isMatch) return res.status(400).json({ message: "Incorrect current password" });

        // 3️⃣ Hashear la nueva contraseña
        const hashedPassword = await bcrypt.hash(newPassword, 10);

        // 4️⃣ Guardar la nueva contraseña en la base de datos
        user.password = hashedPassword;
        user.mustChangePassword = false;
        user.sessionVersion = (user.sessionVersion || 0) + 1;
        const savedUser = await user.save();
        const token = await createAccessToken.createAccessToken({
            id: savedUser._id,
            username: savedUser.username,
            role: savedUser.role,
            sessionVersion: savedUser.sessionVersion
        });
        res.cookie('token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            path: '/',
            maxAge: 3600000
        });
        res.json({
            message: "Password updated successfully",
            id: savedUser._id,
            username: savedUser.username,
            email: savedUser.email,
            mustChangePassword: false,
            createdAt: savedUser.createdAt,
            updatedAt: savedUser.updatedAt
        })

    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/* Para probar hacer un POST a:

http://localhost:3000/api/change-password

con el json correspondiente, por ejemplo:
{
  "oldPassword":"invitados6",
  "newPassword":"invitados6"
}

*/

//PROFILE

const profile = async (req, res) => { 
    
    const userFound = await User.findById(req.user.id); //la id la guarde en req en el middleware.

    if ( !userFound ) return res.status(400).json({ message: "User not found." });

    return res.json({ //Respondo los datos del usuario.
        id: userFound._id,
        username: userFound.username,
        email: userFound.email,
        role: normalizeRole(userFound.role),
        isActive: userFound.isActive,
        preferences: normalizeUserPreferences(userFound.preferences),
        pageAccess: userFound.pageAccess ? Object.fromEntries(userFound.pageAccess) : {},
        avatar: userFound.avatar || '',
        createdAt: userFound.createdAt,
        updatedAt: userFound.updatedAt
    })

}

const getUserPreferences = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('preferences');
        if (!user) return res.status(404).json({ message: 'Usuario no encontrado.' });
        return res.json({ preferences: normalizeUserPreferences(user.preferences) });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudieron cargar las preferencias.' });
    }
};

const updateUserPreferences = async (req, res) => {
    const updates = {};
    for (const key of Object.keys(DEFAULT_USER_PREFERENCES)) {
        if (typeof req.body?.[key] === 'boolean') updates[key] = req.body[key];
    }
    if (Object.keys(updates).length === 0) {
        return res.status(400).json({ message: 'Indicá al menos una preferencia válida.' });
    }

    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'Usuario no encontrado.' });
        user.preferences = {
            ...normalizeUserPreferences(user.preferences),
            ...updates
        };
        await user.save();
        return res.json({ preferences: normalizeUserPreferences(user.preferences) });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudieron guardar las preferencias.' });
    }
};

const updateProfileAvatar = async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ message: 'Usuario no encontrado.' });
        }

        const { avatar } = req.body || {};
        const nextAvatar = typeof avatar === 'string' ? avatar.trim() : '';

        user.avatar = nextAvatar;
        await user.save();

        return res.json({
            message: nextAvatar ? 'Avatar actualizado correctamente.' : 'Avatar eliminado correctamente.',
            avatar: user.avatar || ''
        });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudo actualizar el avatar.' });
    }
};

/* Para probar hacer un GET a:

http://localhost:3000/api/profile

*/

/* findUsers */

const findUsers = async (req, res) => {
    try {
        const users = await User.find({}, 'username email role phone');
        const usernames = users.map(user => ({
            id: user._id,
            username: user.username,
            email: user.email,
            role: normalizeRole(user.role),
            phone: user.phone || ''
        }));
        res.json(usernames);
    } catch (error) {
        console.log(error);
        res.status(500).json({ message: 'No se pudieron obtener los usuarios.' });
    }
};

const getAdminUsers = async (req, res) => {
    const isAdmin = await ensureAdminAccess(req, res);
    if (!isAdmin) return;

    try {
        const users = await User.find({}).select('-password').sort({ createdAt: -1 });
        return res.json(users.map((user) => ({
            id: user._id,
            username: user.username,
            email: user.email,
            role: normalizeRole(user.role),
            phone: user.phone || '',
            isActive: user.isActive !== false,
            mustChangePassword: user.mustChangePassword === true,
            accessExpiresOn: user.accessExpiresOn || null,
            accessDaysRemaining: getAccessDaysRemaining(user.accessExpiresOn),
            pageAccess: user.pageAccess ? Object.fromEntries(user.pageAccess) : {},
            createdAt: user.createdAt,
            updatedAt: user.updatedAt
        })));
    } catch (error) {
        return res.status(500).json({ message: error.message || 'Error al obtener usuarios.' });
    }
};

const createAdminUser = async (req, res) => {
    const isAdmin = await ensureAdminAccess(req, res);
    if (!isAdmin) return;

    const { username, email, role = 'user', phone = '', accessExpiresOn = null } = req.body;
    const requestedRole = normalizeRole(role);

    if (!username || !email) {
        return res.status(400).json({ message: 'Nombre y email son obligatorios.' });
    }
    if (accessExpiresOn !== null && accessExpiresOn !== '' && !isValidAccessExpiryDate(accessExpiresOn)) {
        return res.status(400).json({ message: 'La fecha de vencimiento del acceso no es válida.' });
    }
    if (requestedRole === 'superAdmin' && !await ensureSuperAdminAccess(req, res)) {
        return;
    }

    try {
        const existingUser = await User.findOne({
            $or: [{ email: email.trim() }, { username: username.trim() }]
        });

        if (existingUser) {
            return res.status(409).json({ message: 'Ya existe un usuario con ese email o nombre de usuario.' });
        }

        const temporaryPassword = crypto.randomBytes(18).toString('hex');
        const newUser = new User({
            username: username.trim(),
            email: email.trim(),
            password: await bcrypt.hash(temporaryPassword, 10),
            role: requestedRole,
            mustChangePassword: true,
            accessExpiresOn: accessExpiresOn || null,
            phone: phone?.trim?.() || ''
        });

        const savedUser = await newUser.save();
        const auditWarning = await recordAdminAction(req, 'user_created', savedUser, {
            role: normalizeRole(savedUser.role),
            accessExpiresOn: savedUser.accessExpiresOn || null
        });
        return res.status(201).json({
            id: savedUser._id,
            username: savedUser.username,
            email: savedUser.email,
            role: normalizeRole(savedUser.role),
            phone: savedUser.phone || '',
            isActive: savedUser.isActive !== false,
            mustChangePassword: true,
            accessExpiresOn: savedUser.accessExpiresOn || null,
            accessDaysRemaining: getAccessDaysRemaining(savedUser.accessExpiresOn),
            auditWarning,
            temporaryPassword,
            pageAccess: savedUser.pageAccess ? Object.fromEntries(savedUser.pageAccess) : {},
            createdAt: savedUser.createdAt,
            updatedAt: savedUser.updatedAt
        });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudo crear el usuario.' });
    }
};

const updateAdminUser = async (req, res) => {
    const isAdmin = await ensureAdminAccess(req, res);
    if (!isAdmin) return;

    try {
        const userToUpdate = await User.findById(req.params.id);
        if (!userToUpdate) {
            return res.status(404).json({ message: 'Usuario no encontrado.' });
        }

        const currentUser = await User.findById(req.user.id).select('role');
        const currentRole = normalizeRole(currentUser.role);
        const targetRole = normalizeRole(userToUpdate.role);

        if (!await canEditUser(req.user.id, req.params.id, currentRole)) {
            if (targetRole === 'superAdmin') {
                return res.status(403).json({ message: 'No se puede editar al super administrador.' });
            }
            if (currentRole === 'admin' && targetRole === 'admin') {
                return res.status(403).json({ message: 'No puedes editar a otro administrador.' });
            }
            if (req.user.id.toString() === req.params.id) {
                return res.status(403).json({ message: 'No puedes editar tu propio usuario desde aquí.' });
            }
            return res.status(403).json({ message: 'No tienes permisos para editar este usuario.' });
        }

        const { username, email, password, role, phone, accessExpiresOn } = req.body;
        const hasAccessExpiry = Object.prototype.hasOwnProperty.call(req.body, 'accessExpiresOn');
        const requestedRole = role ? normalizeRole(role) : targetRole;
        if (requestedRole === 'superAdmin' && currentRole !== 'superAdmin') {
            return res.status(403).json({ message: 'Solo un super administrador puede asignar ese rol.' });
        }
        if (password !== undefined) {
            return res.status(400).json({ message: 'Usá la opción de restablecimiento para generar una contraseña temporal.' });
        }
        if (hasAccessExpiry && accessExpiresOn !== null && accessExpiresOn !== '' &&
            !isValidAccessExpiryDate(accessExpiresOn)) {
            return res.status(400).json({ message: 'La fecha de vencimiento del acceso no es válida.' });
        }

        const changedFields = [];
        const previousAccessExpiry = userToUpdate.accessExpiresOn || null;
        if (username && username.trim() !== userToUpdate.username) changedFields.push('username');
        if (email && email.trim() !== userToUpdate.email) changedFields.push('email');
        if (phone !== undefined && (phone?.trim?.() || '') !== (userToUpdate.phone || '')) changedFields.push('phone');
        if (role && requestedRole !== targetRole) changedFields.push('role');
        if (hasAccessExpiry && (accessExpiresOn || null) !== (userToUpdate.accessExpiresOn || null)) {
            changedFields.push('accessExpiresOn');
        }

        if (username) userToUpdate.username = username.trim();
        if (email) userToUpdate.email = email.trim();
        if (phone !== undefined) userToUpdate.phone = phone?.trim?.() || '';
        if (role) userToUpdate.role = requestedRole;
        if (hasAccessExpiry) userToUpdate.accessExpiresOn = accessExpiresOn || null;
        const savedUser = await userToUpdate.save();
        const auditDetails = { changedFields };
        if (changedFields.includes('role')) {
            auditDetails.roleChange = { from: targetRole, to: requestedRole };
        }
        if (changedFields.includes('accessExpiresOn')) {
            auditDetails.accessExpiryChange = {
                from: previousAccessExpiry,
                to: savedUser.accessExpiresOn || null
            };
        }
        const auditWarning = changedFields.length
            ? await recordAdminAction(req, 'user_updated', savedUser, auditDetails)
            : null;
        return res.json({
            id: savedUser._id,
            username: savedUser.username,
            email: savedUser.email,
            role: normalizeRole(savedUser.role),
            phone: savedUser.phone || '',
            isActive: savedUser.isActive !== false,
            mustChangePassword: savedUser.mustChangePassword === true,
            accessExpiresOn: savedUser.accessExpiresOn || null,
            accessDaysRemaining: getAccessDaysRemaining(savedUser.accessExpiresOn),
            auditWarning,
            pageAccess: savedUser.pageAccess ? Object.fromEntries(savedUser.pageAccess) : {},
            createdAt: savedUser.createdAt,
            updatedAt: savedUser.updatedAt
        });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudo actualizar el usuario.' });
    }
};

const resetAdminUserPassword = async (req, res) => {
    const isAdmin = await ensureAdminAccess(req, res);
    if (!isAdmin) return;

    try {
        const [targetUser, currentUser] = await Promise.all([
            User.findById(req.params.id),
            User.findById(req.user.id).select('role')
        ]);
        if (!targetUser) {
            return res.status(404).json({ message: 'Usuario no encontrado.' });
        }
        if (!currentUser) {
            return res.status(401).json({ message: 'Sesión inválida.' });
        }

        const currentRole = normalizeRole(currentUser.role);
        if (!await canEditUser(req.user.id, req.params.id, currentRole)) {
            return res.status(403).json({ message: 'No tienes permisos para restablecer la contraseña de este usuario.' });
        }

        const temporaryPassword = crypto.randomBytes(18).toString('hex');
        targetUser.password = await bcrypt.hash(temporaryPassword, 10);
        targetUser.mustChangePassword = true;
        targetUser.sessionVersion = (targetUser.sessionVersion || 0) + 1;
        await targetUser.save();
        const auditWarning = await recordAdminAction(req, 'user_password_reset', targetUser, {
            mustChangePassword: true
        });

        return res.json({
            message: 'Se generó una contraseña temporal. El usuario deberá cambiarla al ingresar.',
            user: { id: targetUser._id, username: targetUser.username },
            auditWarning,
            temporaryPassword
        });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudo restablecer la contraseña.' });
    }
};

const deleteAdminUser = async (req, res) => {
    const isAdmin = await ensureAdminAccess(req, res);
    if (!isAdmin) return;

    try {
        const targetUser = await User.findById(req.params.id);
        if (!targetUser) {
            return res.status(404).json({ message: 'Usuario no encontrado.' });
        }

        const currentUser = await User.findById(req.user.id).select('role');
        if (!currentUser) {
            return res.status(401).json({ message: 'Sesión inválida.' });
        }
        const currentRole = normalizeRole(currentUser.role);
        const targetRole = normalizeRole(targetUser.role);

        if (currentRole !== 'superAdmin') {
            return res.status(403).json({ message: 'Solo un super administrador puede borrar usuarios definitivamente. Desactivá la cuenta para revocar el acceso.' });
        }

        if (!await canEditUser(req.user.id, req.params.id, currentRole)) {
            if (targetRole === 'superAdmin') {
                return res.status(403).json({ message: 'No se puede eliminar al super administrador.' });
            }
            if (currentRole === 'admin' && targetRole === 'admin') {
                return res.status(403).json({ message: 'No puedes eliminar a otro administrador.' });
            }
            if (req.user.id.toString() === req.params.id) {
                return res.status(403).json({ message: 'No puedes eliminar tu propio usuario.' });
            }
            return res.status(403).json({ message: 'No tienes permisos para eliminar este usuario.' });
        }

        await User.findByIdAndDelete(req.params.id);
        const auditWarning = await recordAdminAction(req, 'user_deleted', targetUser, {
            role: targetRole
        });
        return res.json({ message: 'Usuario eliminado correctamente.', auditWarning });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudo eliminar el usuario.' });
    }
};

const toggleUserAccess = async (req, res) => {
    const isAdmin = await ensureAdminAccess(req, res);
    if (!isAdmin) return;

    const { id } = req.params;
    const { isActive } = req.body;
    if (isActive !== undefined && typeof isActive !== 'boolean') {
        return res.status(400).json({ message: 'El estado de acceso debe ser booleano.' });
    }

    try {
        const targetUser = await User.findById(id);
        if (!targetUser) {
            return res.status(404).json({ message: 'Usuario no encontrado.' });
        }

        const currentUser = await User.findById(req.user.id).select('role');
        const currentRole = normalizeRole(currentUser.role);
        const targetRole = normalizeRole(targetUser.role);

        if (targetRole === 'superAdmin') {
            return res.status(403).json({ message: 'No se puede deshabilitar al super administrador.' });
        }

        if (currentRole === 'admin' && targetRole === 'admin') {
            return res.status(403).json({ message: 'No puedes modificar a otro administrador.' });
        }

        if (req.user.id.toString() === id) {
            return res.status(403).json({ message: 'No puedes deshabilitar tu propia cuenta.' });
        }

        const previousIsActive = targetUser.isActive !== false;
        targetUser.isActive = isActive !== undefined ? isActive : !previousIsActive;
        await targetUser.save();
        const auditWarning = previousIsActive !== targetUser.isActive
            ? await recordAdminAction(req, 'user_access_changed', targetUser, {
                from: previousIsActive,
                to: targetUser.isActive
            })
            : null;

        return res.json({
            message: `Usuario ${targetUser.isActive ? 'habilitado' : 'deshabilitado'} correctamente.`,
            user: {
                id: targetUser._id,
                username: targetUser.username,
                email: targetUser.email,
                role: normalizeRole(targetUser.role),
                isActive: targetUser.isActive
            },
            auditWarning
        });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudo cambiar el acceso del usuario.' });
    }
};

const togglePageAccess = async (req, res) => {
    const isAdmin = await ensureAdminAccess(req, res);
    if (!isAdmin) return;

    const { id, page } = req.params;
    const { access } = req.body;

    try {
        if (!PAGE_ACCESS_KEYS.includes(page)) {
            return res.status(400).json({ message: 'La página indicada no existe.' });
        }
        if (typeof access !== 'boolean') {
            return res.status(400).json({ message: 'El permiso de acceso debe ser booleano.' });
        }

        const targetUser = await User.findById(id);
        if (!targetUser) {
            return res.status(404).json({ message: 'Usuario no encontrado.' });
        }

        const currentUser = await User.findById(req.user.id).select('role');
        const currentRole = normalizeRole(currentUser.role);
        const targetRole = normalizeRole(targetUser.role);

        if (targetRole === 'superAdmin') {
            return res.status(403).json({ message: 'No se puede modificar el acceso del super administrador.' });
        }

        if (currentRole === 'admin' && targetRole === 'admin') {
            return res.status(403).json({ message: 'No puedes modificar a otro administrador.' });
        }

        if (req.user.id.toString() === id) {
            return res.status(403).json({ message: 'No puedes modificar tu propio acceso de página.' });
        }

        if (!targetUser.pageAccess) {
            targetUser.pageAccess = new Map();
        }

        const currentAccess = targetUser.pageAccess.get(page);
        const currentAccessValue = getPageAccessValue(currentAccess);
        const newAccessObj = { access, order: currentAccess?.order || 0 };
        targetUser.pageAccess.set(page, newAccessObj);
        targetUser.markModified('pageAccess');
        await targetUser.save();

        const updatedAccess = targetUser.pageAccess.get(page);
        const auditWarning = currentAccessValue !== access
            ? await recordAdminAction(req, 'user_page_access_changed', targetUser, {
                page,
                from: currentAccessValue,
                to: access
            })
            : null;

        return res.json({
            message: `Acceso a ${page} ${updatedAccess.access ? 'habilitado' : 'deshabilitado'} correctamente.`,
            user: {
                id: targetUser._id,
                username: targetUser.username,
                pageAccess: Object.fromEntries(targetUser.pageAccess)
            },
            auditWarning
        });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudo cambiar el acceso de la página.' });
    }
};

const applyPageAccessProfile = async (req, res) => {
    const isAdmin = await ensureAdminAccess(req, res);
    if (!isAdmin) return;

    const { id } = req.params;
    const { profile } = req.body;
    const enabledPages = PAGE_ACCESS_PROFILES[profile];
    if (!enabledPages) {
        return res.status(400).json({ message: 'El perfil de permisos indicado no existe.' });
    }

    try {
        const [targetUser, currentUser] = await Promise.all([
            User.findById(id),
            User.findById(req.user.id).select('role')
        ]);
        if (!targetUser) return res.status(404).json({ message: 'Usuario no encontrado.' });
        if (!currentUser) return res.status(401).json({ message: 'Sesión inválida.' });

        const currentRole = normalizeRole(currentUser.role);
        if (!await canEditUser(req.user.id, id, currentRole)) {
            return res.status(403).json({ message: 'No tienes permisos para modificar los accesos de este usuario.' });
        }

        const enabledPageSet = new Set(enabledPages);
        const existingPageAccess = targetUser.pageAccess || new Map();
        const changedPages = PAGE_ACCESS_KEYS.filter((pageKey) => (
            getPageAccessValue(existingPageAccess.get(pageKey)) !== enabledPageSet.has(pageKey)
        ));
        targetUser.pageAccess = new Map(PAGE_ACCESS_KEYS.map((pageKey) => {
            const existing = existingPageAccess.get(pageKey);
            return [pageKey, {
                access: enabledPageSet.has(pageKey),
                order: existing?.order || 0
            }];
        }));
        targetUser.markModified('pageAccess');
        await targetUser.save();
        const auditWarning = changedPages.length
            ? await recordAdminAction(req, 'user_page_access_profile_changed', targetUser, {
                profile,
                changedPages
            })
            : null;

        return res.json({
            message: 'Perfil de permisos aplicado correctamente.',
            user: {
                id: targetUser._id,
                username: targetUser.username,
                pageAccess: Object.fromEntries(targetUser.pageAccess)
            },
            auditWarning
        });
    } catch (error) {
        return res.status(500).json({ message: error.message || 'No se pudo aplicar el perfil de permisos.' });
    }
};

//LOGOUT

const logout = async (req, res) => {
    res.cookie("token", "", { //Estoy anulando la cookie token para hacer el logout.
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        expires: new Date(0),
    });
    return res.status(200).json({ message: "Logout" });
};



//Exportando las funciones en CommonJS

module.exports = {
    register,
    login,
    changeEmail,
    changePassword,
    logout,
    profile,
    getUserPreferences,
    updateUserPreferences,
    updateProfileAvatar,
    findUsers,
    getAdminUsers,
    createAdminUser,
    updateAdminUser,
    resetAdminUserPassword,
    deleteAdminUser,
    toggleUserAccess,
    togglePageAccess,
    applyPageAccessProfile
}