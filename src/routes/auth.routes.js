const express = require('express');
const {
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
} = require('../controllers/auth.controller.js');
const { authRequired } = require('../middlewares/validateToken.js');
const { getAdminAuditLogs } = require('../controllers/userAudit.controller.js');
const router = express.Router(); //Con este router puedo crear las peticines.
const { validateSchema } = require('../middlewares/validator.middleware.js'); //Funcion de validacion con schemas
const { registerSchema, loginSchema, changeEmailSchema, changePasswordSchema } = require('../schemas/auth.schema.js'); //schemas para validar


//NOTA: SI YO ENVÍO CUALQUIER PETICION, SE ENVÍA EL HEADER CON EL TOKEN, SI ES QUE ME LOGUIE ANTES.

router.post('/register', validateSchema(registerSchema), register ); //Primero valida el registro contra el schema.

router.post('/login', validateSchema(loginSchema), login ); //Valido el login contre el schema.

router.put('/change-email', authRequired, validateSchema(changeEmailSchema), changeEmail); //Cambio de password

router.put('/change-password', authRequired, validateSchema(changePasswordSchema), changePassword); //Cambio de password

router.post('/logout', logout );

router.get('/profile', authRequired, profile ); //Primero paso por el middleware validateToken.
router.get('/profile/preferences', authRequired, getUserPreferences);
router.put('/profile/preferences', authRequired, updateUserPreferences);
router.put('/profile/avatar', authRequired, updateProfileAvatar);

router.get('/find-users', authRequired, findUsers);

router.get('/admin/users', authRequired, getAdminUsers);
router.get('/admin/audit-logs', authRequired, getAdminAuditLogs);
router.post('/admin/users', authRequired, createAdminUser);
router.put('/admin/users/:id', authRequired, updateAdminUser);
router.post('/admin/users/:id/reset-password', authRequired, resetAdminUserPassword);
router.delete('/admin/users/:id', authRequired, deleteAdminUser);
router.patch('/admin/users/:id/access', authRequired, toggleUserAccess);
router.patch('/admin/users/:id/page-access-profile', authRequired, applyPageAccessProfile);
router.patch('/admin/users/:id/page-access/:page', authRequired, togglePageAccess);

module.exports = router;