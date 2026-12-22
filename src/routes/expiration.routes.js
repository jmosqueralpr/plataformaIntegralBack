const express = require('express');
const { authRequired } = require('../middlewares/validateToken.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');
const { blockGuest } = require('../middlewares/guest.middleware.js');
const {
  getExpirations,
  getExpiration,
  createExpiration,
  updateExpiration,
  deleteExpiration,
  getExpirationSummary,
  getNotificationPreferences,
  updateNotificationPreferences,
  sendTestExpirationEmail
} = require('../controllers/expiration.controller.js');

const { validateSchema } = require('../middlewares/validator.middleware.js');
const { createExpirationSchema } = require('../schemas/expiration.schema.js');

const router = express.Router();

const pageMiddleware = verifyPageAccess('expirationTracker');

router.get('/expirations', authRequired, pageMiddleware, getExpirations);
router.get('/expirations/resumen', authRequired, pageMiddleware, getExpirationSummary);
router.get('/expiration/:id', authRequired, pageMiddleware, getExpiration);
router.post('/expiration', authRequired, pageMiddleware, blockGuest, validateSchema(createExpirationSchema), createExpiration);
router.delete('/expiration/:id', authRequired, pageMiddleware, blockGuest, deleteExpiration);
router.put('/expiration/:id', authRequired, pageMiddleware, blockGuest, updateExpiration);
router.patch('/expiration/:id', authRequired, pageMiddleware, blockGuest, updateExpiration);

// Preferencias de notificación
router.get('/users/me/notification-preferences', authRequired, getNotificationPreferences);
router.put('/users/me/notification-preferences', authRequired, updateNotificationPreferences);

// Prueba de notificación por correo (toma cualquier vencimiento)
router.post('/notifications/test-email', authRequired, blockGuest, sendTestExpirationEmail);

module.exports = router;
