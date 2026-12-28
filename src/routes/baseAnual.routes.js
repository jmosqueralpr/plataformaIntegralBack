const express = require('express');
const multer = require('multer');
const mongoose = require('mongoose');
const { authRequired } = require('../middlewares/validateToken.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');
const { blockGuest } = require('../middlewares/guest.middleware.js');
const { validateSchema } = require('../middlewares/validator.middleware.js');
const { createBaseAnualSchema, updateBaseAnualSchema } = require('../schemas/baseAnual.schema.js');

const {
  getBaseAnualByBase,
  createBaseAnual,
  updateBaseAnual,
  deleteBaseAnual,
  uploadCampaignRemitos,
  getCampaignRemito,
  deleteCampaignRemito
} = require('../controllers/baseAnual.controller.js');

const router = express.Router();

const pageMiddleware = verifyPageAccess('dashboardBaseAIS');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 10
  },
  fileFilter: (_req, file, callback) => {
    if (file.mimetype !== 'application/pdf') {
      return callback(new Error('Solo se permiten archivos PDF.'));
    }
    return callback(null, true);
  }
});

function validateCampaignId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'El identificador de campaña no es válido.' });
  }
  return next();
}

function validateRemitoType(req, res, next) {
  if (!['entrega', 'recepcion'].includes(req.params.type)) {
    return res.status(400).json({ message: 'El tipo de remito no es válido.' });
  }
  return next();
}

function validateRemitoId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.remitoId)) {
    return res.status(400).json({ message: 'El identificador del remito no es válido.' });
  }
  return next();
}

function parseRemitoUploads(req, res, next) {
  upload.array('remitos', 10)(req, res, (error) => {
    if (!error) return next();

    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ message: 'Cada remito debe pesar 25 MB o menos.' });
    }
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ message: 'Podés subir hasta 10 remitos por vez.' });
    }
    if (error.message === 'Solo se permiten archivos PDF.') {
      return res.status(415).json({ message: error.message });
    }

    console.error('Error al procesar remitos de campaña:', error);
    return res.status(400).json({ message: 'No se pudieron procesar los archivos seleccionados.' });
  });
}

router.get('/base-anual/:baseId', authRequired, pageMiddleware, getBaseAnualByBase);
router.post('/base-anual', authRequired, pageMiddleware, blockGuest, validateSchema(createBaseAnualSchema), createBaseAnual);
router.put('/base-anual/:id', authRequired, pageMiddleware, blockGuest, validateSchema(updateBaseAnualSchema), updateBaseAnual);
router.patch('/base-anual/:id', authRequired, pageMiddleware, blockGuest, validateSchema(updateBaseAnualSchema), updateBaseAnual);
router.post(
  '/base-anual/:id/remitos/:type',
  authRequired,
  pageMiddleware,
  blockGuest,
  validateCampaignId,
  validateRemitoType,
  parseRemitoUploads,
  uploadCampaignRemitos
);
router.get(
  '/base-anual/:id/remitos/:type/:remitoId',
  authRequired,
  pageMiddleware,
  validateCampaignId,
  validateRemitoType,
  validateRemitoId,
  getCampaignRemito
);
router.delete(
  '/base-anual/:id/remitos/:type/:remitoId',
  authRequired,
  pageMiddleware,
  blockGuest,
  validateCampaignId,
  validateRemitoType,
  validateRemitoId,
  deleteCampaignRemito
);
router.delete('/base-anual/:id', authRequired, pageMiddleware, blockGuest, deleteBaseAnual);

module.exports = router;


/* Prueba de la base de datos

Primero hay que loguearse:

Crear un registro anual:

post a localhost:3000/api/base-anual

Para la base de prueba creada: ID_DE_LA_BASE === 69666fa2cb7124f0a0733166

{
  "base_id": "69666fa2cb7124f0a0733166",
  "anio": 2025,
  "elementos_entregados": "- Antena VHF\n- Cable coaxial",
  "tareas_a_realizar": "- Ajustar potencia TX\n- Revisar conectores",
  "elementos_proxima_campania": "- Fuente 12V\n- Repuesto GPS",
  "tareas_proxima_campania": "- Cambio de antena secundaria",
  "nombre_contacto": "Carlos Gómez",
  "tel_contacto": "+54 9 11 3333-2222"
}

Obtener todos los registros:

get a localhost:3000/api/base-anual/ID_DE_LA_BASE

*/