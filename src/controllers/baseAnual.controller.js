const BaseAnual = require('../models/baseAnual.model.js');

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
    const registro = await BaseAnual.findByIdAndDelete(req.params.id);
    if (!registro) {
      return res.status(404).json({ message: 'Registro no encontrado' });
    }
    res.json(registro);
  } catch (error) {
    res.status(500).json({ message: 'Error eliminando registro anual' });
  }
};

module.exports = {
  getBaseAnualByBase,
  createBaseAnual,
  updateBaseAnual,
  deleteBaseAnual
};
