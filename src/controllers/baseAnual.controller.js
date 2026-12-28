const BaseAnual = require('../models/baseAnual.model.js');
const Base = require('../models/base.model.js');
const fs = require('fs/promises');
const {
  ensureBaseDataDirectory,
  getBaseDataDirectoryName,
  getBaseDataFilePath,
  getRemitoFilename,
  removeStoredBaseDataFile
} = require('../services/baseDataStorage.js');
const { findBaseNameConflict } = require('../services/baseName.js');

const REMITO_FIELDS = {
  entrega: 'remitos_entrega',
  recepcion: 'remitos_recepcion'
};

function normalizeAEnviar(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return [];
    return trimmed.split(/[\n;]+/).map(line => {
      const clean = line.trim();
      if (!clean) return null;
      return { nombre: clean, cantidad: 1, preparado: false };
    }).filter(Boolean);
  }
  return [];
}

// GET BY BASE
const getBaseAnualByBase = async (req, res) => {
  try {
    const registros = await BaseAnual.find({ base_id: req.params.baseId })
      .sort({ anio: -1 });

    res.json(registros);
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener historial anual' });
  }
};

// CREATE
const createBaseAnual = async (req, res) => {
  try {
    const body = {
      ...req.body,
      a_enviar: normalizeAEnviar(req.body.a_enviar)
    };
    if (Object.prototype.hasOwnProperty.call(req.body, 'elementos_entregados')) {
      body.elementos_entregados = normalizeAEnviar(req.body.elementos_entregados);
    }
    const nuevoRegistro = new BaseAnual(body);
    const saved = await nuevoRegistro.save();
    res.status(201).json(saved);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: 'Ya existe un registro para ese año en esta base'
      });
    }
    res.status(500).json({ message: 'Error creando registro anual' });
  }
};

// UPDATE
const updateBaseAnual = async (req, res) => {
  try {
    const body = { ...req.body };
    if (Object.prototype.hasOwnProperty.call(req.body, 'a_enviar')) {
      body.a_enviar = normalizeAEnviar(req.body.a_enviar);
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'elementos_entregados')) {
      body.elementos_entregados = normalizeAEnviar(req.body.elementos_entregados);
    }
    const registro = await BaseAnual.findByIdAndUpdate(
      req.params.id,
      body,
      { new: true, runValidators: true }
    );

    if (!registro) {
      return res.status(404).json({ message: 'Registro no encontrado' });
    }

    res.json(registro);
  } catch (error) {
    res.status(500).json({ message: 'Error actualizando registro anual' });
  }
};

// DELETE
const deleteBaseAnual = async (req, res) => {
  try {
    const registro = await BaseAnual.findById(req.params.id);
    if (!registro) {
      return res.status(404).json({ message: 'Registro no encontrado' });
    }

    await registro.deleteOne();

    const cleanupWarnings = [];
    for (const field of Object.values(REMITO_FIELDS)) {
      for (const remito of registro[field] || []) {
        try {
          await removeStoredBaseDataFile(remito.directory, remito.filename);
        } catch (error) {
          console.error(`No se pudo eliminar el remito ${remito.filename}:`, error.message);
          cleanupWarnings.push(remito.filename);
        }
      }
    }

    res.json({
      ...registro.toObject(),
      cleanupWarning: cleanupWarnings.length
        ? 'La campaña se eliminó, pero no se pudieron limpiar algunos archivos de remito.'
        : undefined
    });
  } catch (error) {
    res.status(500).json({ message: 'Error eliminando registro anual' });
  }
};

const uploadCampaignRemitos = async (req, res) => {
  const field = REMITO_FIELDS[req.params.type];
  const files = req.files || [];
  if (!field) return res.status(400).json({ message: 'El tipo de remito no es válido.' });
  if (!files.length) return res.status(400).json({ message: 'Seleccioná al menos un PDF.' });
  if (files.some((file) => !file.buffer.subarray(0, 5).equals(Buffer.from('%PDF-')))) {
    return res.status(415).json({ message: 'Uno o más archivos no contienen un PDF válido.' });
  }

  const savedPaths = [];
  const uploadedRemitos = [];
  let metadataSaved = false;
  try {
    const campaign = await BaseAnual.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaña no encontrada.' });

    const base = await Base.findById(campaign.base_id);
    if (!base) return res.status(404).json({ message: 'Base no encontrada.' });
    if (await findBaseNameConflict(base.nombre_base, base._id)) {
      return res.status(409).json({
        message: 'Hay otra base con un nombre equivalente. Cambiá el nombre antes de cargar remitos.'
      });
    }

    await ensureBaseDataDirectory(base);
    let sequence = 1;
    for (const file of files) {
      while (true) {
        const filename = getRemitoFilename(base, campaign.anio, req.params.type, sequence);
        const directory = getBaseDataDirectoryName(base);
        const destination = getBaseDataFilePath(directory, filename);
        try {
          await fs.writeFile(destination, file.buffer, { flag: 'wx' });
          savedPaths.push(destination);
          uploadedRemitos.push({
            directory,
            filename,
            originalName: filename,
            size: file.size
          });
          sequence += 1;
          break;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          sequence += 1;
        }
      }
    }

    const updateResult = await BaseAnual.updateOne(
      { _id: campaign._id },
      { $push: { [field]: { $each: uploadedRemitos } } }
    );
    if (!updateResult.matchedCount) {
      throw new Error('La campaña dejó de estar disponible durante la carga.');
    }
    metadataSaved = true;

    const updatedCampaign = await BaseAnual.findById(campaign._id);
    return res.status(201).json(updatedCampaign);
  } catch (error) {
    if (!metadataSaved) {
      for (const filename of savedPaths) {
        try {
          await fs.unlink(filename);
        } catch (cleanupError) {
          if (cleanupError.code !== 'ENOENT') {
            console.error(`No se pudo limpiar el remito subido ${filename}:`, cleanupError.message);
          }
        }
      }
    }
    console.error('Error al guardar remitos de campaña:', error);
    return res.status(500).json({ message: 'No se pudieron guardar los remitos.' });
  }
};

const getCampaignRemito = async (req, res) => {
  try {
    const field = REMITO_FIELDS[req.params.type];
    if (!field) return res.status(400).json({ message: 'El tipo de remito no es válido.' });

    const campaign = await BaseAnual.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaña no encontrada.' });
    const remito = campaign[field].id(req.params.remitoId);
    if (!remito) return res.status(404).json({ message: 'Remito no encontrado.' });

    const base = await Base.findById(campaign.base_id);
    if (!base) return res.status(404).json({ message: 'Base no encontrada.' });

    const filePath = getBaseDataFilePath(remito.directory, remito.filename);
    await fs.access(filePath);
    return res.download(filePath, remito.filename, (error) => {
      if (error && !res.headersSent) {
        console.error('Error al descargar remito de campaña:', error);
        res.status(500).json({ message: 'No se pudo descargar el remito.' });
      }
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return res.status(404).json({ message: 'El archivo del remito no está disponible en el servidor.' });
    }
    console.error('Error al obtener remito de campaña:', error);
    return res.status(500).json({ message: 'No se pudo obtener el remito.' });
  }
};

const deleteCampaignRemito = async (req, res) => {
  try {
    const field = REMITO_FIELDS[req.params.type];
    if (!field) return res.status(400).json({ message: 'El tipo de remito no es válido.' });

    const campaign = await BaseAnual.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaña no encontrada.' });

    const remito = campaign[field].id(req.params.remitoId);
    if (!remito) return res.status(404).json({ message: 'Remito no encontrado.' });

    const updatedCampaign = await BaseAnual.findByIdAndUpdate(
      campaign._id,
      { $pull: { [field]: { _id: remito._id } } },
      { new: true }
    );
    if (!updatedCampaign) {
      return res.status(404).json({ message: 'Campaña no encontrada.' });
    }

    try {
      await removeStoredBaseDataFile(remito.directory, remito.filename);
    } catch (error) {
      console.error(`El remito se quitó de la campaña, pero no se pudo borrar ${remito.filename}:`, error);
      return res.json({
        campaign: updatedCampaign,
        cleanupWarning: 'El remito se quitó de la campaña, pero el archivo no se pudo borrar del servidor.'
      });
    }

    return res.json({ campaign: updatedCampaign });
  } catch (error) {
    console.error('Error al eliminar remito de campaña:', error);
    return res.status(500).json({ message: 'No se pudo eliminar el remito.' });
  }
};

module.exports = {
  getBaseAnualByBase,
  createBaseAnual,
  updateBaseAnual,
  deleteBaseAnual,
  uploadCampaignRemitos,
  getCampaignRemito,
  deleteCampaignRemito
};
