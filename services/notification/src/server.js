require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const Notification = require('./notification');
const { startConsumer, stopConsumer, getHealth: getRabbitHealth } = require('./consumer');
const { connectWithRetry, stopMongoRetry } = require('./mongo');

const app = express();
app.use(express.json({ limit: '1mb' }));
let databaseInitialized = false;
app.get('/health', (_req, res) => res.json({
  status: 'ok', service: 'notification', rabbitmq: getRabbitHealth()
}));
app.get('/ready', (_req, res) => {
  const ready = databaseInitialized && mongoose.connection.readyState === 1;
  return res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'unavailable',
    service: 'notification',
    database: ready ? 'connected' : 'disconnected'
  });
});
app.get('/health/rabbitmq', (_req, res) => {
  const rabbitmq = getRabbitHealth();
  return res.status(rabbitmq.connected ? 200 : 503).json({
    status: rabbitmq.connected ? 'ok' : 'unavailable',
    service: 'notification',
    rabbitmq
  });
});
app.get('/notifications', async (req, res) => {
  if (typeof req.query.userId !== 'string' || !req.query.userId) return res.status(400).json({ message: 'User ID is required.' });
  try { return res.json(await Notification.find({ userId: req.query.userId }).sort({ createdAt: -1 }).limit(100)); }
  catch (error) { console.error('Notification list failed:', error.message); return res.status(500).json({ message: 'Could not load notifications.' }); }
});
app.patch('/notifications/:id/read', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid notification ID.' });
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.body.userId }, { read: true }, { new: true }
    );
    return notification ? res.json(notification) : res.status(404).json({ message: 'Notification not found.' });
  } catch (error) { console.error('Notification update failed:', error.message); return res.status(500).json({ message: 'Could not update notification.' }); }
});
app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError) return res.status(400).json({ message: 'Invalid JSON body.' });
  console.error('Unhandled notification error:', error.message);
  return res.status(500).json({ message: 'Unexpected service error.' });
});

const port = Number(process.env.PORT || 3005);
const mongoUrl = process.env.MONGO_URL || 'mongodb://localhost:27017/notification_db';
const server = app.listen(port, () => console.log(`Notification service listening on ${port}`));

const mongoInitialization = connectWithRetry(mongoUrl, 'Notification service', async () => {
  await Notification.init();
  databaseInitialized = true;
  startConsumer();
}).catch((error) => console.error('Notification MongoDB initialization stopped:', error.message));

mongoose.connection.on('disconnected', () => {
  if (databaseInitialized) console.error('Notification MongoDB disconnected; waiting for Mongoose to reconnect.');
});

async function shutdown() {
  stopMongoRetry();
  await mongoInitialization;
  await stopConsumer();
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  await mongoose.disconnect();
}

function handleShutdown() {
  void shutdown().catch((error) => {
    console.error('Notification service shutdown failed:', error.message);
    process.exit(1);
  });
}

process.on('SIGTERM', handleShutdown);
process.on('SIGINT', handleShutdown);
