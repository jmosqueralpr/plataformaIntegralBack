const fs = require('fs/promises');
const path = require('path');

const BASE_PHOTOS_DIRECTORY = path.resolve(
  process.env.BASE_PHOTOS_DIR || path.join(__dirname, '../../uploads/base-photos')
);

function getStoredPhotoPath(filename) {
  if (typeof filename !== 'string' || path.basename(filename) !== filename) {
    throw new Error('Nombre de archivo de foto no válido.');
  }

  return path.join(BASE_PHOTOS_DIRECTORY, filename);
}

async function ensureBasePhotosDirectory() {
  await fs.mkdir(BASE_PHOTOS_DIRECTORY, { recursive: true });
}

async function removeStoredPhoto(filename) {
  try {
    await fs.unlink(getStoredPhotoPath(filename));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

module.exports = {
  BASE_PHOTOS_DIRECTORY,
  ensureBasePhotosDirectory,
  getStoredPhotoPath,
  removeStoredPhoto
};
