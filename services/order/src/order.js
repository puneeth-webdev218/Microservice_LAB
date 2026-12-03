const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  items: [{
    itemId: { type: String, required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 }
  }],
  total: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ['PLACED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'], default: 'PLACED' }
}, { timestamps: true });

module.exports = mongoose.model('Order', orderSchema);
