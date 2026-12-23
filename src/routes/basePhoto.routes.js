const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const path = require('path');
const { authRequired } = require('../middlewares/validateToken.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');
const { blockGuest } = require('../middlewares/guest.middleware.js');
const {
  BASE_PHOTOS_DIRECTORY,
  ensureBasePhotosDirectory,
  removeStoredPhoto
} = require('../services/basePhotoStorage.js');
const {
  validateBaseId,
  validatePhotoCategory,
  getBasePhotos,
  uploadBasePhotos,
  getBasePhotoContent,
  deleteBasePhoto
} = require('../controllers/basePhoto.controller.js');

const router = express.Router();
const allowedTypes = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => {
      ensureBasePhotosDirectory()
        .then(() => callback(null, BASE_PHOTOS_DIRECTORY))
        .catch(callback);
    },
    filename: (_req, file, callback) => {
      callback(null, `${crypto.randomBytes(16).toString('hex')}${allowedTypes[file.mimetype]}`);
    }
  }),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 10
  },
  fileFilter: (_req, file, callback) => {
    if (!allowedTypes[file.mimetype]) {
      return callback(new Error('Formato no admitido. Usá JPG, PNG o WebP.'));
    }
    return callback(null, true);
  }
});

const pageMiddleware = verifyPageAccess('dashboardBaseAIS');

function parsePhotoUploads(req, res, next) {
  upload.array('photos', 10)(req, res, async (error) => {
    if (!error) return next();

    for (const file of req.files || []) {
      try {
        await removeStoredPhoto(file.filename);
      } catch (cleanupError) {
        console.error(`No se pudo limpiar la foto subida ${file.filename}:`, cleanupError.message);
      }
    }

    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ message: 'Cada foto debe pesar 10 MB o menos.' });
    }
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ message: 'Podés subir hasta 10 fotos por vez.' });
    }
    if (error.message?.startsWith('Formato no admitido')) {
      return res.status(415).json({ message: error.message });
    }

    console.error('Error al procesar carga de fotos:', error);
    return res.status(400).json({ message: 'No se pudieron procesar las fotos seleccionadas.' });
  });
}

router.get('/base/:baseId/photos', authRequired, pageMiddleware, validateBaseId, getBasePhotos);
router.get('/base/:baseId/photos/:photoId/content', authRequired, pageMiddleware, validateBaseId, getBasePhotoContent);
router.post(
  '/base/:baseId/photos/:category',
  authRequired,
  pageMiddleware,
  blockGuest,
  validateBaseId,
  validatePhotoCategory,
  parsePhotoUploads,
  uploadBasePhotos
);
router.delete(
  '/base/:baseId/photos/:photoId',
  authRequired,
  pageMiddleware,
  blockGuest,
  validateBaseId,
  deleteBasePhoto
);

module.exports = router;
