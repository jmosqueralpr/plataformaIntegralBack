const fs = require('fs/promises');
const path = require('path');
const {
  getPhotoExtension,
  getPhotoOwnerDirectory,
  getStoredPhotoName,
  normalizePhotoName,
  resolveStoredPhotoPath
} = require('./photoStorageNames.js');

const TASK_PHOTOS_DIRECTORY = path.resolve(
  process.env.TASK_PHOTOS_DIR || path.join(__dirname, '../../uploads/task-photos')
);

function getStoredTaskPhotoPath(filename) {
  return resolveStoredPhotoPath(TASK_PHOTOS_DIRECTORY, filename);
}

function getTaskPhotoDirectoryName(task) {
  return getPhotoOwnerDirectory(task.title, task._id, 'tarea');
}

function getTaskPhotoFilename(task, sequence, mimeType) {
  const taskName = normalizePhotoName(task.title, 'tarea');
  return getStoredPhotoName(
    getTaskPhotoDirectoryName(task),
    `${taskName}${sequence}${getPhotoExtension(mimeType)}`
  );
}

async function ensureTaskPhotosDirectory() {
  await fs.mkdir(TASK_PHOTOS_DIRECTORY, { recursive: true });
}

async function ensureTaskPhotoDirectory(task) {
  const directory = path.join(TASK_PHOTOS_DIRECTORY, getTaskPhotoDirectoryName(task));
  await fs.mkdir(directory, { recursive: true });
  return directory;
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
  ensureTaskPhotoDirectory,
  getTaskPhotoDirectoryName,
  getTaskPhotoFilename,
  getStoredTaskPhotoPath,
  removeStoredTaskPhoto
};
