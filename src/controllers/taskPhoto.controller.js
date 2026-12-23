const fs = require('fs/promises');
const mongoose = require('mongoose');
const path = require('path');
const Task = require('../models/task.model.js');
const {
  getStoredTaskPhotoPath,
  removeStoredTaskPhoto
} = require('../services/taskPhotoStorage.js');

function validateTaskId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.taskId)) {
    return res.status(400).json({ message: 'El identificador de la tarea no es válido.' });
  }

  return next();
}

function validateTaskPhotoId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.photoId)) {
    return res.status(400).json({ message: 'El identificador de la imagen no es válido.' });
  }

  return next();
}

function toPhotoResponse(photo) {
  return {
    _id: String(photo._id),
    originalName: photo.originalName,
    mimeType: photo.mimeType,
    size: photo.size,
    createdAt: photo.createdAt
  };
}

async function cleanupUploadedFiles(files) {
  for (const file of files || []) {
    try {
      await removeStoredTaskPhoto(file.filename);
    } catch (error) {
      console.error(`No se pudo limpiar la imagen subida ${file.filename}:`, error.message);
    }
  }
}

async function getTaskPhotos(req, res) {
  try {
    const task = await Task.findById(req.params.taskId).select('+photos');
    if (!task) return res.status(404).json({ message: 'Tarea no encontrada.' });

    return res.json((task.photos || []).map(toPhotoResponse));
  } catch (error) {
    console.error('Error al obtener imágenes de la tarea:', error);
    return res.status(500).json({ message: 'No se pudieron obtener las imágenes de la tarea.' });
  }
}

async function uploadTaskPhotos(req, res) {
  const files = req.files || [];
  if (!files.length) {
    return res.status(400).json({ message: 'Seleccioná al menos una imagen.' });
  }

  try {
    const task = await Task.findById(req.params.taskId).select('+photos');
    if (!task) {
      await cleanupUploadedFiles(files);
      return res.status(404).json({ message: 'Tarea no encontrada.' });
    }

    files.forEach((file) => {
      task.photos.push({
        filename: file.filename,
        originalName: path.basename(file.originalname).slice(0, 200),
        mimeType: file.mimetype,
        size: file.size
      });
    });

    await task.save();
    return res.status(201).json({ photos: task.photos.map(toPhotoResponse) });
  } catch (error) {
    await cleanupUploadedFiles(files);
    console.error('Error al guardar imágenes de la tarea:', error);
    return res.status(500).json({ message: 'No se pudieron guardar las imágenes de la tarea.' });
  }
}

async function getTaskPhotoContent(req, res) {
  try {
    const task = await Task.findById(req.params.taskId).select('+photos');
    if (!task) return res.status(404).json({ message: 'Tarea no encontrada.' });

    const photo = task.photos.id(req.params.photoId);
    if (!photo) return res.status(404).json({ message: 'Imagen no encontrada.' });

    const photoPath = getStoredTaskPhotoPath(photo.filename);
    await fs.access(photoPath);

    res.set({
      'Cache-Control': 'private, max-age=3600',
      'Content-Type': photo.mimeType,
      'X-Content-Type-Options': 'nosniff'
    });

    return res.sendFile(photoPath, (error) => {
      if (error && !res.headersSent) {
        console.error('Error al servir una imagen de tarea:', error);
        res.status(500).json({ message: 'No se pudo mostrar la imagen.' });
      }
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return res.status(404).json({ message: 'El archivo de la imagen no está disponible en el servidor.' });
    }

    console.error('Error al obtener imagen de tarea:', error);
    return res.status(500).json({ message: 'No se pudo obtener la imagen.' });
  }
}

async function deleteTaskPhoto(req, res) {
  try {
    const task = await Task.findById(req.params.taskId).select('+photos');
    if (!task) return res.status(404).json({ message: 'Tarea no encontrada.' });

    const photo = task.photos.id(req.params.photoId);
    if (!photo) return res.status(404).json({ message: 'Imagen no encontrada.' });

    const filename = photo.filename;
    task.photos.pull({ _id: req.params.photoId });
    await task.save();

    try {
      await removeStoredTaskPhoto(filename);
    } catch (error) {
      console.error(`La imagen fue quitada de la galería, pero no se pudo borrar ${filename}:`, error.message);
      return res.json({
        photos: task.photos.map(toPhotoResponse),
        cleanupWarning: 'La imagen se quitó de la galería, pero quedó un archivo sin limpiar en el disco.'
      });
    }

    return res.json({ photos: task.photos.map(toPhotoResponse) });
  } catch (error) {
    console.error('Error al eliminar imagen de tarea:', error);
    return res.status(500).json({ message: 'No se pudo eliminar la imagen.' });
  }
}

module.exports = {
  validateTaskId,
  validateTaskPhotoId,
  getTaskPhotos,
  uploadTaskPhotos,
  getTaskPhotoContent,
  deleteTaskPhoto,
  cleanupUploadedFiles,
  toPhotoResponse
};
