const mongoose = require('mongoose');

module.exports = mongoose.model('MenuItem', new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, default: '', maxlength: 500 },
  category: { type: String, default: 'Snacks', trim: true },
  price: { type: Number, required: true, min: 0 },
  imageUrl: { type: String, default: '' },
  available: { type: Boolean, default: true }
}, { timestamps: true }));
