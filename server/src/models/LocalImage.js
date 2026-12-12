const mongoose = require('mongoose');

// Development/test only: store validated raster bytes, not executable files.
const schema = new mongoose.Schema({
  name: { type: String, required: true, unique: true, match: /^[a-f0-9]{36}\.(?:jpg|png|webp|gif)$/ },
  mimeType: { type: String, required: true, enum: ['image/jpeg','image/png','image/webp','image/gif'] },
  bytes: { type: Buffer, required: true, validate: value => value.length > 0 && value.length <= 5 * 1024 * 1024 },
}, { timestamps: true });
module.exports = mongoose.model('LocalImage', schema);
