/* Model de los datos fijos de las bases de AIS */

const mongoose = require('mongoose');

const basePhotoSchema = new mongoose.Schema({
  category: {
    type: String,
    enum: ['transmitter', 'receiver', 'transmitter_antenna', 'receiver_antenna', 'meteo', 'base', 'other'],
    required: true
  },
  filename: {
    type: String,
    required: true
  },
  originalName: {
    type: String,
    required: true
  },
  mimeType: {
    type: String,
    enum: ['image/jpeg', 'image/png', 'image/webp'],
    required: true
  },
  size: {
    type: Number,
    required: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

const baseSchema = new mongoose.Schema({
  nombre_base: {
    type: String,
    required: true,
    trim: true
  },
  nombre_base_key: {
    type: String,
    select: false
  },
  tipo_base: {
    type: String,
    required: true,
    trim: true
  },
  descripcion_base: {
    type: String
  },
  photos: {
    type: [basePhotoSchema],
    default: [],
    select: false
  },

  nombre_comunicante: {
    type: String
  },
  tel_comunicante: {
    type: String
  },

  descripcion_ais_rx: {
    type: String
  },
  descripcion_ais_tx: {
    type: String
  },
  informacion_general_actualizada_en: {
    type: Date
  }
}, {
  timestamps: true,
  toJSON: {
    transform(_document, result) {
      delete result.nombre_base_key;
      return result;
    }
  }
});

baseSchema.index(
  { nombre_base_key: 1 },
  {
    unique: true,
    partialFilterExpression: { nombre_base_key: { $type: 'string' } }
  }
);

module.exports = mongoose.model('Base', baseSchema);
