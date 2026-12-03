const mongoose = require('mongoose');

module.exports = mongoose.model('Stock', new mongoose.Schema({
  itemId: { type: String, required: true, unique: true },
  quantity: { type: Number, required: true, min: 0, default: 0 }
}, { timestamps: true }));
