require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const Stock = require('./stock');
const seedInventory = require('./seed');
const { connectWithRetry, stopMongoRetry } = require('./mongo');

const app = express();
app.use(express.json({ limit: '1mb' }));
let databaseInitialized = false;
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'inventory' }));
app.get('/ready', (_req, res) => {
  const ready = databaseInitialized && mongoose.connection.readyState === 1;
  return res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'unavailable',
    service: 'inventory',
    database: ready ? 'connected' : 'disconnected'
  });
});
function internalOnly(req, res, next) {
  if (!process.env.INTERNAL_SERVICE_TOKEN || req.get('x-internal-token') !== process.env.INTERNAL_SERVICE_TOKEN) {
    return res.status(401).json({ message: 'Internal service authentication required.' });
  }
  return next();
}
app.get('/items', async (_req, res) => {
  try { return res.json(await Stock.find().sort({ itemId: 1 })); }
  catch (error) { console.error('Stock list failed:', error.message); return res.status(500).json({ message: 'Could not load inventory.' }); }
});
app.put('/items/:itemId', async (req, res) => {
  const { quantity } = req.body;
  if (!Number.isInteger(quantity) || quantity < 0) return res.status(400).json({ message: 'Quantity must be a non-negative integer.' });
  try {
    return res.json(await Stock.findOneAndUpdate(
      { itemId: req.params.itemId }, { $set: { quantity } }, { upsert: true, new: true, runValidators: true }
    ));
  } catch (error) { console.error('Stock update failed:', error.message); return res.status(400).json({ message: 'Could not update stock.' }); }
});
app.post('/internal/reserve', internalOnly, async (req, res) => {
  const { itemId, quantity } = req.body;
  if (typeof itemId !== 'string' || !itemId || !Number.isInteger(quantity) || quantity < 1) {
    return res.status(400).json({ message: 'Item ID and positive integer quantity are required.' });
  }
  try {
    const stock = await Stock.findOneAndUpdate(
      { itemId, quantity: { $gte: quantity } }, { $inc: { quantity: -quantity } }, { new: true }
    );
    return stock ? res.json({ itemId, remaining: stock.quantity }) : res.status(409).json({ message: 'Insufficient stock.' });
  } catch (error) { console.error('Stock reservation failed:', error.message); return res.status(500).json({ message: 'Could not reserve stock.' }); }
});
app.post('/internal/restore', internalOnly, async (req, res) => {
  const { itemId, quantity } = req.body;
  if (typeof itemId !== 'string' || !Number.isInteger(quantity) || quantity < 1) return res.status(400).json({ message: 'Invalid stock restoration request.' });
  try {
    const stock = await Stock.findOneAndUpdate({ itemId }, { $inc: { quantity } }, { new: true });
    return stock ? res.json({ itemId, quantity: stock.quantity }) : res.status(404).json({ message: 'Inventory item not found.' });
  } catch (error) { console.error('Stock restoration failed:', error.message); return res.status(500).json({ message: 'Could not restore stock.' }); }
});
app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError) return res.status(400).json({ message: 'Invalid JSON body.' });
  console.error('Unhandled inventory error:', error.message);
  return res.status(500).json({ message: 'Unexpected service error.' });
});

const port = Number(process.env.PORT || 3003);
const mongoUrl = process.env.MONGO_URL || 'mongodb://localhost:27017/inventory_db';
const server = app.listen(port, () => console.log(`Inventory service listening on ${port}`));

const mongoInitialization = connectWithRetry(mongoUrl, 'Inventory service', async () => {
  await seedInventory();
  databaseInitialized = true;
}).catch((error) => console.error('Inventory MongoDB initialization stopped:', error.message));

mongoose.connection.on('disconnected', () => {
  if (databaseInitialized) console.error('Inventory MongoDB disconnected; waiting for Mongoose to reconnect.');
});

async function shutdown() {
  stopMongoRetry();
  try {
    await mongoInitialization;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    await mongoose.disconnect();
  } catch (error) {
    console.error('Inventory service shutdown failed:', error.message);
    process.exitCode = 1;
  }
}

process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
