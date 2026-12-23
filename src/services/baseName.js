const Base = require('../models/base.model.js');
const { normalizePhotoName } = require('./photoStorageNames.js');

function getBaseNameKey(name) {
  return normalizePhotoName(name, 'base');
}

async function findBaseNameConflict(name, excludedBaseId) {
  const nameKey = getBaseNameKey(name);
  const filter = excludedBaseId ? { _id: { $ne: excludedBaseId } } : {};
  const bases = await Base.find(filter).select('nombre_base').lean();

  return bases.some((base) => getBaseNameKey(base.nombre_base) === nameKey);
}

module.exports = {
  findBaseNameConflict,
  getBaseNameKey
};
