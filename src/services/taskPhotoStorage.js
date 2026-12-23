const fs = require('fs/promises');
const path = require('path');

const TASK_PHOTOS_DIRECTORY = path.resolve(
  process.env.TASK_PHOTOS_DIR || path.join(__dirname, '../../uploads/task-photos')
);

function getStoredTaskPhotoPath(filename) {
  if (typeof filename !== 'string' || path.basename(filename) !== filename) {
    throw new Error('Nombre de archivo de foto de tarea no válido.');
  }

  return path.join(TASK_PHOTOS_DIRECTORY, filename);
}

async function ensureTaskPhotosDirectory() {
  await fs.mkdir(TASK_PHOTOS_DIRECTORY, { recursive: true });
}

async function removeStoredTaskPhoto(filename) {
  try {
    await fs.unlink(getStoredTaskPhotoPath(filename));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

module.exports = {
  TASK_PHOTOS_DIRECTORY,
  ensureTaskPhotosDirectory,
  getStoredTaskPhotoPath,
  removeStoredTaskPhoto
};
