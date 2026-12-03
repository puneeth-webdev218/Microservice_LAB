const mongoose = require('mongoose');

const outboxSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  type: { type: String, required: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  sentAt: { type: Date, default: null },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now }
}, { timestamps: true });

outboxSchema.index({ sentAt: 1, createdAt: 1, nextAttemptAt: 1 });

module.exports = mongoose.model('OutboxEvent', outboxSchema);
