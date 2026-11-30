const express = require('express');

const { authRequired } = require('../middlewares/validateToken.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');

const { createUserConfiguration, getUserConfiguration } = require ('../controllers/userConfiguration.controller.js');

//const { validateSchema } = require('../middlewares/validator.middleware.js'); //Funcion de validacion con schemas

//const { createTaskSchema } = require('../schemas/task.schema.js'); //schemas para validar

const router = express.Router();

// CRUD
// Obtener la configuración de usuario.
router.get('/userConfiguration', authRequired, verifyPageAccess('dashEnlaces'), getUserConfiguration);
// Crear una configuración
router.post('/userConfiguration', authRequired, verifyPageAccess('dashEnlaces'), createUserConfiguration);

module.exports = router;