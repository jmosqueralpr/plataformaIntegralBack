const path = require('path');

const MIME_EXTENSIONS = {
  'image/jpeg': '.jpeg',
  'image/png': '.png',
  'image/webp': '.webp'
};

function normalizePhotoName(value, fallback) {
  const normalized = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 100);

  return normalized || fallback;
}

function getPhotoExtension(mimeType) {
  const extension = MIME_EXTENSIONS[mimeType];
  if (!extension) throw new Error('Tipo de imagen no admitido.');
  return extension;
}

function resolveStoredPhotoPath(directory, filename) {
  if (typeof filename !== 'string' || !filename.trim()) {
    throw new Error('Nombre de archivo de foto no válido.');
  }

  const segments = filename.split(/[\\/]+/);
  if (segments.some((segment) => (
    !segment
    || segment === '.'
    || segment === '..'
    || /[<>:"|?*\0]/.test(segment)
  ))) {
    throw new Error('Ruta de archivo de foto no válida.');
  }

  const resolvedPath = path.resolve(directory, ...segments);
  const relativePath = path.relative(directory, resolvedPath);
  if (!relativePath || relativePath.startsWith(`..${path.sep}`) || relativePath === '..' || path.isAbsolute(relativePath)) {
    throw new Error('Ruta de archivo de foto no válida.');
  }

  return resolvedPath;
}

function getPhotoOwnerDirectory(name, id, fallback) {
  const ownerId = String(id || '');
  if (!/^[a-f\d]{24}$/i.test(ownerId)) {
    throw new Error('Identificador de almacenamiento de fotos no válido.');
  }

  return `${normalizePhotoName(name, fallback)}-${ownerId}`;
}

function getStoredPhotoName(directoryName, filename) {
  return path.posix.join(directoryName, filename);
}

module.exports = {
  getPhotoExtension,
  getPhotoOwnerDirectory,
  getStoredPhotoName,
  normalizePhotoName,
  resolveStoredPhotoPath
};
