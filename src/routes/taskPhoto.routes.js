const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { authRequired } = require('../middlewares/validateToken.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');
const { blockGuest } = require('../middlewares/guest.middleware.js');
const {
  TASK_PHOTOS_DIRECTORY,
  ensureTaskPhotosDirectory,
  removeStoredTaskPhoto
} = require('../services/taskPhotoStorage.js');
const {
  validateTaskId,
  validateTaskPhotoId,
  getTaskPhotos,
  uploadTaskPhotos,
  getTaskPhotoContent,
  deleteTaskPhoto
} = require('../controllers/taskPhoto.controller.js');

const router = express.Router();
const allowedTypes = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => {
      ensureTaskPhotosDirectory()
        .then(() => callback(null, TASK_PHOTOS_DIRECTORY))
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

const pageMiddleware = verifyPageAccess('taskManager');

async function removePartialUploads(files) {
  for (const file of files || []) {
    try {
      await removeStoredTaskPhoto(file.filename);
    } catch (error) {
      console.error(`No se pudo limpiar la imagen subida ${file.filename}:`, error.message);
    }
  }
}

function parseTaskPhotoUploads(req, res, next) {
  upload.array('photos', 10)(req, res, async (error) => {
    if (!error) return next();

    await removePartialUploads(req.files);

    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ message: 'Cada imagen debe pesar 10 MB o menos.' });
    }
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ message: 'Podés subir hasta 10 imágenes por vez.' });
    }
    if (error.message?.startsWith('Formato no admitido')) {
      return res.status(415).json({ message: error.message });
    }

    console.error('Error al procesar carga de imágenes de tarea:', error);
    return res.status(400).json({ message: 'No se pudieron procesar las imágenes seleccionadas.' });
  });
}

router.get('/task/:taskId/photos', authRequired, pageMiddleware, validateTaskId, getTaskPhotos);
router.get(
  '/task/:taskId/photos/:photoId/content',
  authRequired,
  pageMiddleware,
  validateTaskId,
  validateTaskPhotoId,
  getTaskPhotoContent
);
router.post(
  '/task/:taskId/photos',
  authRequired,
  pageMiddleware,
  blockGuest,
  validateTaskId,
  parseTaskPhotoUploads,
  uploadTaskPhotos
);
router.delete(
  '/task/:taskId/photos/:photoId',
  authRequired,
  pageMiddleware,
  blockGuest,
  validateTaskId,
  validateTaskPhotoId,
  deleteTaskPhoto
);

module.exports = router;
