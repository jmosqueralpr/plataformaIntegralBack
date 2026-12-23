const Base = require('../models/base.model.js');
const BaseAnual = require('../models/baseAnual.model.js');
const { removeStoredPhoto } = require('../services/basePhotoStorage.js');
const { normalizePhotoName } = require('../services/photoStorageNames.js');
const { findBaseNameConflict } = require('../services/baseName.js');

function isDuplicateBaseNameError(error) {
  return error.code === 11000 && error.keyPattern?.nombre_base_key;
}

const duplicateBaseNameMessage = 'Ya existe una base con ese nombre o con un nombre equivalente.';

// GET ALL BASES
const getBases = async (req, res) => {
  try {
    const bases = await Base.find();
    res.json(bases);
  } catch (error) {
    console.error('Error al obtener bases:', error);
    res.status(500).json({ message: 'Error al obtener bases' });
  }
};

// GET ONE BASE
const getBase = async (req, res) => {
  try {
    const base = await Base.findById(req.params.id);
    if (!base) {
      return res.status(404).json({ message: 'Base no encontrada' });
    }
    res.json(base);
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener la base' });
  }
};

// CREATE BASE
const createBase = async (req, res) => {
  try {
    const nombreBase = String(req.body.nombre_base || '').trim();
    const nombreBaseKey = normalizePhotoName(nombreBase, '');
    if (!nombreBaseKey) {
      return res.status(400).json({ message: 'El nombre de la base debe incluir letras o números.' });
    }
    if (await findBaseNameConflict(nombreBase, null)) {
      return res.status(409).json({ message: duplicateBaseNameMessage });
    }

    // 1️⃣ Crear la base
    const newBase = new Base({
      ...req.body,
      nombre_base: nombreBase,
      nombre_base_key: nombreBaseKey,
      informacion_general_actualizada_en: new Date()
    });
    const savedBase = await newBase.save();

    // 2️⃣ Crear campaña inicial (año actual)
    const currentYear = new Date().getFullYear();

    const initialCampaign = new BaseAnual({
      base_id: savedBase._id,
      anio: currentYear
    });

    await initialCampaign.save();

    // 3️⃣ Responder con la base creada
    res.status(201).json(savedBase);

  } catch (error) {
    if (isDuplicateBaseNameError(error)) {
      return res.status(409).json({ message: duplicateBaseNameMessage });
    }
    console.error('Error creando base:', error);
    res.status(500).json({ message: 'Error creando base' });
  }
};


// UPDATE BASE
const updateBase = async (req, res) => {
  try {
    const currentBase = await Base.findById(req.params.id).select('+nombre_base_key');
    if (!currentBase) {
      return res.status(404).json({ message: 'Base no encontrada' });
    }

    const updates = { ...req.body };
    delete updates.nombre_base_key;

    if (updates.nombre_base !== undefined) {
      if (typeof updates.nombre_base !== 'string') {
        return res.status(400).json({ message: 'El nombre de la base debe ser texto.' });
      }

      const nombreBase = updates.nombre_base.trim();
      const nombreBaseKey = normalizePhotoName(nombreBase, '');
      if (!nombreBaseKey) {
        return res.status(400).json({ message: 'El nombre de la base debe incluir letras o números.' });
      }
      if (await findBaseNameConflict(nombreBase, req.params.id)) {
        return res.status(409).json({ message: duplicateBaseNameMessage });
      }

      updates.nombre_base = nombreBase;
      updates.nombre_base_key = nombreBaseKey;
    } else if (currentBase.nombre_base_key) {
      updates.nombre_base_key = currentBase.nombre_base_key;
    }

    const base = await Base.findByIdAndUpdate(req.params.id, {
      ...updates,
      informacion_general_actualizada_en: new Date()
    }, {
      new: true,
      runValidators: true
    });

    if (!base) {
      return res.status(404).json({ message: 'Base no encontrada' });
    }

    res.json(base);
  } catch (error) {
    if (isDuplicateBaseNameError(error)) {
      return res.status(409).json({ message: duplicateBaseNameMessage });
    }
    console.error('Error actualizando base:', error);
    res.status(500).json({ message: 'Error actualizando base' });
  }
};

// DELETE BASE
const deleteBase = async (req, res) => {
  try {
    const base = await Base.findById(req.params.id).select('+photos');
    if (!base) {
      return res.status(404).json({ message: 'Base no encontrada' });
    }

    await Base.findByIdAndDelete(req.params.id);
    for (const photo of base.photos || []) {
      try {
        await removeStoredPhoto(photo.filename);
      } catch (error) {
        console.error(`No se pudo limpiar la foto ${photo.filename} al eliminar la base:`, error.message);
      }
    }

    res.json(base);
  } catch (error) {
    console.error('Error eliminando base:', error);
    res.status(500).json({ message: 'Error eliminando base' });
  }
};

module.exports = {
  getBases,
  getBase,
  createBase,
  updateBase,
  deleteBase
};
