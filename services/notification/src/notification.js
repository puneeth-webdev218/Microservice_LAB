const mongoose = require('mongoose');

module.exports = mongoose.model('Notification', new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  orderId: { type: String, required: true },
  type: { type: String, required: true },
  message: { type: String, required: true },
  read: { type: Boolean, default: false }
}, { timestamps: true }));
