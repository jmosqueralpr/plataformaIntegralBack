const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getBaseDataDirectoryName,
  getCampaignCode,
  getRemitoFilename,
  getBaseDataFilePath
} = require('./baseDataStorage');

test('creates remito filenames with normalized base, campaign, and sequence', () => {
  const base = { nombre_base: 'Base Petrel' };

  assert.equal(getBaseDataDirectoryName(base), 'basepetrel');
  assert.equal(getCampaignCode(2025), '2526');
  assert.equal(getRemitoFilename(base, 2025, 'entrega', 1), 'basepetrel2526entrega1.pdf');
  assert.equal(getRemitoFilename(base, 2025, 'recepcion', 1), 'basepetrel2526recepcion1.pdf');
  assert.equal(getRemitoFilename({ nombre_base: 'Base Ártigas' }, 2026, 'entrega', 2), 'baseartigas2627entrega2.pdf');
  assert.throws(() => getRemitoFilename(base, 2025, 'otro', 1));
});

test('resolves remito paths inside the base data directory', () => {
  const filePath = getBaseDataFilePath(
    getBaseDataDirectoryName({ nombre_base: 'Base Petrel' }),
    'basepetrel2526entrega1.pdf'
  );

  assert.match(filePath, /uploads[\\/]base-data[\\/]basepetrel[\\/]basepetrel2526entrega1\.pdf$/);
  assert.throws(() => getBaseDataFilePath(
    'basepetrel',
    '..\\outside.pdf'
  ));
});
