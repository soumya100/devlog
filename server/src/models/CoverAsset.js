const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  url: { type: String, required: true, unique: true },
  cloud: { type: String, required: true },
  publicId: { type: String, required: true },
  cleanupAfter: { type: Date, default: null, index: true },
}, { timestamps: true });

module.exports = mongoose.model('CoverAsset', schema);
