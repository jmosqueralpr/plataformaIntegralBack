const express = require('express');
const { authRequired } = require('../middlewares/validateToken.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');
const {
  connectAisFeed,
  disconnectAisFeed,
  getAisLiveSnapshot,
} = require('../utils/aisLiveFeed');

const router = express.Router();

const pageMiddleware = verifyPageAccess('aisLive');

router.get('/ais/live', authRequired, pageMiddleware, (req, res) => {
  res.json(getAisLiveSnapshot());
});

router.post('/ais/connect', authRequired, pageMiddleware, (req, res) => {
  const { host, port } = req.body || {};
  res.json(connectAisFeed(host, port));
});

router.post('/ais/disconnect', authRequired, pageMiddleware, (req, res) => {
  res.json(disconnectAisFeed());
});

module.exports = router;
