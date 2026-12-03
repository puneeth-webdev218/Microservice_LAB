require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const MenuItem = require('./item');
const seedMenu = require('./seed');
const { connectWithRetry, stopMongoRetry } = require('./mongo');

const app = express();
app.use(express.json({ limit: '1mb' }));
let databaseInitialized = false;
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'menu' }));
app.get('/ready', (_req, res) => {
  const ready = databaseInitialized && mongoose.connection.readyState === 1;
  return res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'unavailable',
    service: 'menu',
    database: ready ? 'connected' : 'disconnected'
  });
});

app.get('/items', async (_req, res) => {
  try { return res.json(await MenuItem.find().sort({ category: 1, name: 1 })); }
  catch (error) { console.error('Menu list failed:', error.message); return res.status(500).json({ message: 'Could not load menu.' }); }
});
app.get('/items/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid menu item ID.' });
    const item = await MenuItem.findById(req.params.id);
    return item ? res.json(item) : res.status(404).json({ message: 'Food item not found.' });
  } catch (error) { console.error('Menu item retrieval failed:', error.message); return res.status(500).json({ message: 'Could not load food item.' }); }
});
app.post('/items', async (req, res) => {
  try {
    const { name, description, category, price, imageUrl, available } = req.body;
    if (typeof name !== 'string' || !name.trim() || !Number.isFinite(price) || price < 0) {
      return res.status(400).json({ message: 'A name and non-negative numeric price are required.' });
    }
    return res.status(201).json(await MenuItem.create({ name, description, category, price, imageUrl, available }));
  } catch (error) { console.error('Menu item creation failed:', error.message); return res.status(400).json({ message: 'Could not create food item.' }); }
});
app.patch('/items/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid menu item ID.' });
    if (req.body.price !== undefined && (!Number.isFinite(req.body.price) || req.body.price < 0)) return res.status(400).json({ message: 'Price must be a non-negative number.' });
    const item = await MenuItem.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    return item ? res.json(item) : res.status(404).json({ message: 'Food item not found.' });
  } catch (error) { console.error('Menu item update failed:', error.message); return res.status(400).json({ message: 'Could not update food item.' }); }
});
app.delete('/items/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid menu item ID.' });
    const item = await MenuItem.findByIdAndDelete(req.params.id);
    return item ? res.json({ message: 'Food item deleted.' }) : res.status(404).json({ message: 'Food item not found.' });
  } catch (error) { console.error('Menu item deletion failed:', error.message); return res.status(500).json({ message: 'Could not delete food item.' }); }
});
app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError) return res.status(400).json({ message: 'Invalid JSON body.' });
  console.error('Unhandled menu error:', error.message);
  return res.status(500).json({ message: 'Unexpected service error.' });
});

const port = Number(process.env.PORT || 3002);
const mongoUrl = process.env.MONGO_URL || 'mongodb://localhost:27017/menu_db';
const server = app.listen(port, () => console.log(`Menu service listening on ${port}`));

const mongoInitialization = connectWithRetry(mongoUrl, 'Menu service', async () => {
  await seedMenu();
  databaseInitialized = true;
}).catch((error) => console.error('Menu MongoDB initialization stopped:', error.message));

mongoose.connection.on('disconnected', () => {
  if (databaseInitialized) console.error('Menu MongoDB disconnected; waiting for Mongoose to reconnect.');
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
    console.error('Menu service shutdown failed:', error.message);
    process.exitCode = 1;
  }
}

process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
