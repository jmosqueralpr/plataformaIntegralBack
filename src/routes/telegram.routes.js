const express = require('express');
const { authRequired } = require('../middlewares/validateToken.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');
const { adminRequired } = require('../middlewares/admin.middleware.js');
const { blockGuest } = require('../middlewares/guest.middleware.js');
const {
  telegramURLResponse,
  createTelegramLinkCode,
  getTelegramMessageRecipients,
  sendTestNotifications
} = require('../controllers/telegram.controller.js');

const router = express.Router();

const telegramMessagesMiddleware = verifyPageAccess('telegramMessages');
const asistenteTelegramMiddleware = verifyPageAccess('asistenteTelegram');

router.post('/telegram/link-code', authRequired, blockGuest, createTelegramLinkCode);
router.post('/notifications/test', authRequired, blockGuest, sendTestNotifications);
router.get('/telegram/message-recipients', authRequired, adminRequired, getTelegramMessageRecipients);
router.post('/send-telegram-message', authRequired, adminRequired, telegramURLResponse);

module.exports = router;