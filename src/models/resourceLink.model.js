const mongoose = require('mongoose');

const RESOURCE_LINK_ICONS = [
    'cloud',
    'download',
    'shoppingCart',
    'lock',
    'headphones',
    'globe',
    'wifi',
    'fileText',
    'folder',
    'settings',
    'tool',
    'database',
    'truck',
    'shield',
    'monitor',
    'mapPin'
];

const resourceLinkDestinationSchema = new mongoose.Schema({
    label: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 240, default: '' },
    url: { type: String, required: true, trim: true, maxlength: 500 }
}, { _id: false });

const resourceLinkSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, required: true, trim: true, maxlength: 240 },
    category: { type: String, required: true, trim: true, maxlength: 40 },
    to: { type: String, trim: true, maxlength: 500, default: '' },
    external: { type: Boolean, required: true, default: false },
    pageKey: { type: String, default: null },
    destinations: { type: [resourceLinkDestinationSchema], default: [] },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    icon: { type: String, required: true, enum: RESOURCE_LINK_ICONS },
    sortOrder: { type: Number, required: true, min: 0, default: 0 },
    active: { type: Boolean, required: true, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

resourceLinkSchema.index({ sortOrder: 1, title: 1 });

module.exports = mongoose.model('ResourceLink', resourceLinkSchema);
