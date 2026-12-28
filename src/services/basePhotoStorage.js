const fs = require('fs/promises');
const path = require('path');
const {
  getPhotoExtension,
  getStoredPhotoName,
  normalizePhotoName,
  resolveStoredPhotoPath
} = require('./photoStorageNames.js');

const BASE_PHOTOS_DIRECTORY = path.resolve(
  process.env.BASE_PHOTOS_DIR || path.join(__dirname, '../../uploads/base-photos')
);

function getStoredPhotoPath(filename) {
  return resolveStoredPhotoPath(BASE_PHOTOS_DIRECTORY, filename);
}

function getBasePhotoDirectoryName(base) {
  return normalizePhotoName(base.nombre_base, 'base');
}

function getBasePhotoFilename(base, category, sequence, mimeType) {
  const categoryName = {
    transmitter: 'transmisor',
    receiver: 'receptor',
    transmitter_antenna: 'antena-transmisor',
    receiver_antenna: 'antena-receptor',
    meteo: 'meteo',
    base: 'base',
    other: 'varias'
  }[category];
  if (!categoryName) throw new Error('Categoría de foto no válida.');

  const baseName = normalizePhotoName(base.nombre_base, 'base');
  const suffix = category === 'other' ? String(sequence) : '';
  const extension = getPhotoExtension(mimeType);

  return getStoredPhotoName(
    getBasePhotoDirectoryName(base),
    `${categoryName}-${baseName}${suffix}${extension}`
  );
}

async function ensureBasePhotosDirectory() {
  await fs.mkdir(BASE_PHOTOS_DIRECTORY, { recursive: true });
}

async function ensureBasePhotoDirectory(base) {
  const directory = path.join(BASE_PHOTOS_DIRECTORY, getBasePhotoDirectoryName(base));
  await fs.mkdir(directory, { recursive: true });
  return directory;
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
  ensureBasePhotoDirectory,
  getBasePhotoDirectoryName,
  getBasePhotoFilename,
  getStoredPhotoPath,
  removeStoredPhoto
};
