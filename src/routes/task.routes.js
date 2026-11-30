const express = require('express');
const { authRequired } = require('../middlewares/validateToken.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');
const { getTasks, getTask, createTask, updateTask, deleteTask } = require ('../controllers/task.controller.js');
const { validateSchema } = require('../middlewares/validator.middleware.js'); //Funcion de validacion con schemas
const { blockGuest } = require('../middlewares/guest.middleware.js');
const { createTaskSchema } = require('../schemas/task.schema.js'); //schemas para validar

const router = express.Router();

const pageMiddleware = verifyPageAccess('taskManager');

//CRUD
//Obtener varias tareas.
router.get('/tasks', authRequired, pageMiddleware, getTasks);
//Obtener una tarea.
router.get('/task/:id', authRequired, pageMiddleware, getTask); // Voy a recibir params desde el front (id).
//Crear una tarea
router.post('/task', authRequired, pageMiddleware, blockGuest, validateSchema(createTaskSchema), createTask); //Aca validamos la autenticación y tambien el schema.
//Eliminar una tarea
router.delete('/task/:id', authRequired, pageMiddleware, blockGuest, deleteTask); // Voy a recibir params desde el front (id)
//Modificar una tarea parcial.
router.put('/task/:id', authRequired, pageMiddleware, blockGuest, updateTask); // Voy a recibir params desde el front (id)
// Modificar la tarea completa.
router.patch('/task/:id', authRequired, pageMiddleware, blockGuest, updateTask); // Voy a recibir params desde el front (id)

module.exports = router;