const fs = require('fs/promises');
const path = require('path');
const {
  getStoredPhotoName,
  normalizePhotoName,
  resolveStoredPhotoPath
} = require('./photoStorageNames.js');

const BASE_DATA_DIRECTORY = path.resolve(
  process.env.BASE_DATA_DIR || path.join(__dirname, '../../uploads/base-data')
);

function getBaseDataDirectoryName(base) {
  return normalizePhotoName(base.nombre_base, 'base');
}

function getCampaignCode(year) {
  const startYear = Number(year);
  if (!Number.isInteger(startYear) || startYear < 1900) {
    throw new Error('Año de campaña no válido.');
  }

  return `${String(startYear).slice(-2)}${String((startYear + 1) % 100).padStart(2, '0')}`;
}

function getRemitoFilename(base, year, type, sequence) {
  if (!['entrega', 'recepcion'].includes(type)) {
    throw new Error('Tipo de remito no válido.');
  }
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error('Número de remito no válido.');
  }

  return `${getBaseDataDirectoryName(base)}${getCampaignCode(year)}${type}${sequence}.pdf`;
}

function getBaseDataFilePath(directoryName, filename) {
  if (typeof directoryName !== 'string' || !/^[a-z0-9]+$/i.test(directoryName)) {
    throw new Error('Nombre de carpeta de remitos no válido.');
  }

  return resolveStoredPhotoPath(
    BASE_DATA_DIRECTORY,
    getStoredPhotoName(directoryName, filename)
  );
}

async function ensureBaseDataDirectory(base) {
  const directory = path.join(BASE_DATA_DIRECTORY, getBaseDataDirectoryName(base));
  await fs.mkdir(directory, { recursive: true });
  return directory;
}

async function removeStoredBaseDataFile(directoryName, filename) {
  try {
    await fs.unlink(getBaseDataFilePath(directoryName, filename));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

module.exports = {
  BASE_DATA_DIRECTORY,
  ensureBaseDataDirectory,
  getBaseDataDirectoryName,
  getBaseDataFilePath,
  getCampaignCode,
  getRemitoFilename,
  removeStoredBaseDataFile
};
