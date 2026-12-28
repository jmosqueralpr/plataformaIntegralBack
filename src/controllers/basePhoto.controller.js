const fs = require('fs/promises');
const mongoose = require('mongoose');
const path = require('path');
const crypto = require('crypto');
const Base = require('../models/base.model.js');
const {
  ensureBasePhotoDirectory,
  getBasePhotoFilename,
  getStoredPhotoPath,
  removeStoredPhoto
} = require('../services/basePhotoStorage.js');
const { findBaseNameConflict } = require('../services/baseName.js');

const PHOTO_CATEGORIES = [
  'transmitter',
  'receiver',
  'transmitter_antenna',
  'receiver_antenna',
  'meteo',
  'base',
  'other'
];

const SINGLE_PHOTO_CATEGORIES = new Set(PHOTO_CATEGORIES.filter((category) => category !== 'other'));

function validateBaseId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.baseId)) {
    return res.status(400).json({ message: 'El identificador de la base no es válido.' });
  }

  return next();
}

function validatePhotoCategory(req, res, next) {
  if (!PHOTO_CATEGORIES.includes(req.params.category)) {
    return res.status(400).json({ message: 'La categoría de foto no es válida.' });
  }

  return next();
}

function toPhotoResponse(photo) {
  return {
    _id: String(photo._id),
    category: photo.category,
    originalName: photo.originalName,
    mimeType: photo.mimeType,
    size: photo.size,
    createdAt: photo.createdAt
  };
}

async function cleanupUploadedFiles(files) {
  for (const file of files || []) {
    try {
      await removeStoredPhoto(file.filename);
    } catch (error) {
      console.error(`No se pudo limpiar el archivo subido ${file.filename}:`, error.message);
    }
  }
}

async function getBasePhotos(req, res) {
  try {
    const base = await Base.findById(req.params.baseId).select('+photos');
    if (!base) return res.status(404).json({ message: 'Base no encontrada.' });

    return res.json((base.photos || []).map(toPhotoResponse));
  } catch (error) {
    console.error('Error al obtener fotos de la base:', error);
    return res.status(500).json({ message: 'No se pudieron obtener las fotos de la base.' });
  }
}

async function uploadBasePhotos(req, res) {
  const files = req.files || [];
  const category = req.params.category;

  if (!files.length) {
    return res.status(400).json({ message: 'Seleccioná al menos una foto.' });
  }

  if (SINGLE_PHOTO_CATEGORIES.has(category) && files.length !== 1) {
    await cleanupUploadedFiles(files);
    return res.status(400).json({ message: 'Esta categoría admite una sola foto.' });
  }

  const uploadedPaths = [];
  const backupPaths = [];

  try {
    const base = await Base.findById(req.params.baseId).select('+photos');
    if (!base) {
      await cleanupUploadedFiles(files);
      return res.status(404).json({ message: 'Base no encontrada.' });
    }
    if (await findBaseNameConflict(base.nombre_base, base._id)) {
      await cleanupUploadedFiles(files);
      return res.status(409).json({
        message: 'Hay otra base con un nombre equivalente. Cambiá el nombre antes de cargar fotos.'
      });
    }

    const replacedPhotos = [];
    if (SINGLE_PHOTO_CATEGORIES.has(category)) {
      for (let index = base.photos.length - 1; index >= 0; index -= 1) {
        if (base.photos[index].category === category) {
          replacedPhotos.push({ filename: base.photos[index].filename });
          base.photos.splice(index, 1);
        }
      }
    }

    await ensureBasePhotoDirectory(base);
    const newPhotos = [];
    let otherSequence = base.photos.filter((photo) => photo.category === 'other').length + 1;

    for (const file of files) {
      let filename;
      let destination;
      while (true) {
        filename = getBasePhotoFilename(base, category, otherSequence, file.mimetype);
        destination = getStoredPhotoPath(filename);
        try {
          await fs.access(destination);
          if (category === 'other') {
            otherSequence += 1;
            continue;
          }

          const replacedTarget = replacedPhotos.some((entry) => entry.filename === filename);
          if (!replacedTarget) {
            throw new Error(`El archivo destino ya existe: ${path.basename(filename)}`);
          }

          const backupPath = `${destination}.backup-${crypto.randomBytes(8).toString('hex')}`;
          await fs.rename(destination, backupPath);
          backupPaths.push({ destination, backupPath });
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }

        try {
          await fs.copyFile(file.path, destination, fs.constants.COPYFILE_EXCL);
          uploadedPaths.push(destination);
          break;
        } catch (error) {
          if (error.code === 'EEXIST' && category === 'other') {
            otherSequence += 1;
            continue;
          }
          throw error;
        }
      }

      newPhotos.push({
        category,
        filename,
        originalName: path.posix.basename(filename),
        mimeType: file.mimetype,
        size: file.size
      });
    }

    base.photos.push(...newPhotos);
    await base.save();

    const cleanupWarnings = [];
    const newFilenames = new Set(newPhotos.map((photo) => photo.filename));
    for (const entry of replacedPhotos) {
      if (newFilenames.has(entry.filename)) continue;
      try {
        await removeStoredPhoto(entry.filename);
      } catch (error) {
        console.error(`No se pudo eliminar la foto reemplazada ${entry.filename}:`, error.message);
        cleanupWarnings.push(entry.filename);
      }
    }

    for (const { backupPath } of backupPaths) {
      try {
        await fs.unlink(backupPath);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.error(`No se pudo eliminar la copia temporal ${backupPath}:`, error.message);
          cleanupWarnings.push(path.basename(backupPath));
        }
      }
    }

    await cleanupUploadedFiles(files);
    return res.status(201).json({
      photos: base.photos.map(toPhotoResponse),
      cleanupWarning: cleanupWarnings.length
        ? 'La foto se reemplazó, pero no se pudo limpiar un archivo anterior del disco.'
        : undefined
    });
  } catch (error) {
    for (const filename of uploadedPaths) {
      try {
        await removeStoredPhoto(filename);
      } catch (cleanupError) {
        console.error(`No se pudo limpiar la foto ${filename}:`, cleanupError.message);
      }
    }
    for (const { destination, backupPath } of backupPaths) {
      try {
        await fs.rename(backupPath, destination);
      } catch (restoreError) {
        if (restoreError.code !== 'ENOENT') {
          console.error(`No se pudo restaurar la foto reemplazada ${destination}:`, restoreError.message);
        }
      }
    }
    await cleanupUploadedFiles(files);
    console.error('Error al guardar fotos de la base:', error);
    return res.status(500).json({ message: 'No se pudieron guardar las fotos.' });
  }
}

async function getBasePhotoContent(req, res) {
  try {
    const base = await Base.findById(req.params.baseId).select('+photos');
    if (!base) return res.status(404).json({ message: 'Base no encontrada.' });

    const photo = base.photos.id(req.params.photoId);
    if (!photo) return res.status(404).json({ message: 'Foto no encontrada.' });

    const photoPath = getStoredPhotoPath(photo.filename);
    await fs.access(photoPath);

    res.set({
      'Cache-Control': 'private, max-age=3600',
      'Content-Type': photo.mimeType,
      'X-Content-Type-Options': 'nosniff'
    });

    return res.sendFile(photoPath, (error) => {
      if (error && !res.headersSent) {
        console.error('Error al servir una foto de base:', error);
        res.status(500).json({ message: 'No se pudo mostrar la foto.' });
      }
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return res.status(404).json({ message: 'El archivo de la foto no está disponible en el servidor.' });
    }

    console.error('Error al obtener foto de base:', error);
    return res.status(500).json({ message: 'No se pudo obtener la foto.' });
  }
}

async function deleteBasePhoto(req, res) {
  try {
    const base = await Base.findById(req.params.baseId).select('+photos');
    if (!base) return res.status(404).json({ message: 'Base no encontrada.' });

    const photo = base.photos.id(req.params.photoId);
    if (!photo) return res.status(404).json({ message: 'Foto no encontrada.' });

    const filename = photo.filename;
    base.photos.pull({ _id: req.params.photoId });
    await base.save();

    try {
      await removeStoredPhoto(filename);
    } catch (error) {
      console.error(`La foto fue quitada de la galería, pero no se pudo borrar ${filename}:`, error.message);
      return res.json({
        message: 'Foto eliminada correctamente.',
        cleanupWarning: 'La foto se quitó de la galería, pero quedó un archivo sin limpiar en el disco.'
      });
    }

    return res.json({ message: 'Foto eliminada correctamente.' });
  } catch (error) {
    console.error('Error al eliminar foto de base:', error);
    return res.status(500).json({ message: 'No se pudo eliminar la foto.' });
  }
}

module.exports = {
  validateBaseId,
  validatePhotoCategory,
  getBasePhotos,
  uploadBasePhotos,
  getBasePhotoContent,
  deleteBasePhoto
};
