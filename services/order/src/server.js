require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const axios = require('axios');
const crypto = require('node:crypto');
const Order = require('./order');
const OutboxEvent = require('./outbox');
const { startPublisher, stopPublisher, getHealth: getRabbitHealth } = require('./events');
const { connectWithRetry, stopMongoRetry } = require('./mongo');

const app = express();
app.use(express.json({ limit: '1mb' }));
let databaseInitialized = false;
const http = axios.create({ timeout: Number(process.env.SERVICE_TIMEOUT_MS || 3000) });
const inventoryUrl = process.env.INVENTORY_URL || 'http://localhost:3003';
const menuUrl = process.env.MENU_URL || 'http://localhost:3002';
const statuses = ['PLACED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'];

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'order', rabbitmq: getRabbitHealth() }));
app.get('/ready', (_req, res) => {
  const ready = databaseInitialized && mongoose.connection.readyState === 1;
  return res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'unavailable',
    service: 'order',
    database: ready ? 'connected' : 'disconnected'
  });
});
app.get('/health/rabbitmq', (_req, res) => {
  const rabbitmq = getRabbitHealth();
  return res.status(rabbitmq.connected ? 200 : 503).json({
    status: rabbitmq.connected ? 'ok' : 'unavailable',
    service: 'order',
    rabbitmq
  });
});
app.post('/orders', async (req, res) => {
  const { userId, items } = req.body;
  if (typeof userId !== 'string' || !userId || !Array.isArray(items) || items.length < 1 || items.length > 30) {
    return res.status(400).json({ message: 'A user ID and between 1 and 30 order items are required.' });
  }
  const quantities = new Map();
  for (const line of items) {
    if (!line || typeof line.itemId !== 'string' || !line.itemId || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 50) {
      return res.status(400).json({ message: 'Each item must have an ID and a quantity between 1 and 50.' });
    }
    quantities.set(line.itemId, (quantities.get(line.itemId) || 0) + line.quantity);
  }
  let orderItems;
  try {
    orderItems = await Promise.all(Array.from(quantities, async ([itemId, quantity]) => {
      const { data: item } = await http.get(`${menuUrl}/items/${encodeURIComponent(itemId)}`);
      if (!item.available) throw Object.assign(new Error(`${item.name} is not available.`), { status: 409 });
      return { itemId, name: item.name, price: item.price, quantity };
    }));
  } catch (error) {
    const status = error.status || (error.response ? error.response.status : 503);
    return res.status(status === 404 ? 400 : status).json({ message: error.message || 'Menu service is unavailable.' });
  }

  const reserved = [];
  try {
    for (const item of orderItems) {
      await http.post(`${inventoryUrl}/internal/reserve`, { itemId: item.itemId, quantity: item.quantity }, {
        headers: { 'x-internal-token': process.env.INTERNAL_SERVICE_TOKEN || '' }
      });
      reserved.push(item);
    }
  } catch (error) {
    await Promise.all(reserved.map((item) => http.post(`${inventoryUrl}/internal/restore`, {
      itemId: item.itemId, quantity: item.quantity
    }, { headers: { 'x-internal-token': process.env.INTERNAL_SERVICE_TOKEN || '' } }).catch((restoreError) => {
      console.error(`Stock compensation failed for ${item.itemId}:`, restoreError.message);
    })));
    const status = error.response ? error.response.status : 503;
    return res.status(status === 401 ? 503 : status).json({
      message: error.response && error.response.data ? error.response.data.message : 'Inventory service is unavailable.'
    });
  }

  try {
    const order = await Order.create({
      userId, items: orderItems,
      total: Math.round(orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0) * 100) / 100
    });
    await OutboxEvent.create({
      eventId: crypto.randomUUID(), type: 'OrderPlaced',
      payload: { orderId: order.id, userId, status: order.status, total: order.total }
    });
    return res.status(201).json(order);
  } catch (error) {
    await Promise.all(reserved.map((item) => http.post(`${inventoryUrl}/internal/restore`, {
      itemId: item.itemId, quantity: item.quantity
    }, { headers: { 'x-internal-token': process.env.INTERNAL_SERVICE_TOKEN || '' } }).catch((restoreError) => {
      console.error(`Stock compensation failed for ${item.itemId}:`, restoreError.message);
    })));
    console.error('Order creation failed:', error.message);
    return res.status(500).json({ message: 'Could not save order.' });
  }
});
app.get('/orders', async (req, res) => {
  try {
    const filter = req.query.all === 'true' ? {} : { userId: String(req.query.userId || '') };
    return res.json(await Order.find(filter).sort({ createdAt: -1 }).limit(100));
  } catch (error) { console.error('Order list failed:', error.message); return res.status(500).json({ message: 'Could not load orders.' }); }
});
app.get('/orders/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid order ID.' });
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: 'Order not found.' });
    if (req.query.userId && order.userId !== req.query.userId && req.query.all !== 'true') return res.status(403).json({ message: 'Access denied.' });
    return res.json(order);
  } catch (error) { console.error('Order retrieval failed:', error.message); return res.status(500).json({ message: 'Could not load order.' }); }
});
app.patch('/orders/:id/status', async (req, res) => {
  const { status } = req.body;
  if (!statuses.includes(status)) return res.status(400).json({ message: 'Invalid order status.' });
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid order ID.' });
    const order = await Order.findByIdAndUpdate(req.params.id, { status }, { new: true, runValidators: true });
    if (!order) return res.status(404).json({ message: 'Order not found.' });
    await OutboxEvent.create({
      eventId: crypto.randomUUID(), type: 'OrderStatusUpdated',
      payload: { orderId: order.id, userId: order.userId, status: order.status }
    });
    return res.json(order);
  } catch (error) { console.error('Order status update failed:', error.message); return res.status(500).json({ message: 'Could not update order status.' }); }
});
app.post('/orders/:id/cancel', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid order ID.' });
    const order = await Order.findOne({ _id: req.params.id, userId: req.body.userId, status: 'PLACED' });
    if (!order) return res.status(409).json({ message: 'Only your newly placed orders can be cancelled.' });
    for (const item of order.items) {
      await http.post(`${inventoryUrl}/internal/restore`, { itemId: item.itemId, quantity: item.quantity }, {
        headers: { 'x-internal-token': process.env.INTERNAL_SERVICE_TOKEN || '' }
      });
    }
    order.status = 'CANCELLED';
    await order.save();
    await OutboxEvent.create({
      eventId: crypto.randomUUID(), type: 'OrderStatusUpdated',
      payload: { orderId: order.id, userId: order.userId, status: order.status }
    });
    return res.json(order);
  } catch (error) {
    console.error('Order cancellation failed:', error.message);
    return res.status(error.response ? error.response.status : 503).json({ message: error.message || 'Could not cancel order.' });
  }
});
app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError) return res.status(400).json({ message: 'Invalid JSON body.' });
  console.error('Unhandled order error:', error.message);
  return res.status(500).json({ message: 'Unexpected service error.' });
});

const port = Number(process.env.PORT || 3004);
const mongoUrl = process.env.MONGO_URL || 'mongodb://localhost:27017/order_db';
const server = app.listen(port, () => console.log(`Order service listening on ${port}`));

const mongoInitialization = connectWithRetry(mongoUrl, 'Order service', async () => {
  await Promise.all([Order.init(), OutboxEvent.init()]);
  databaseInitialized = true;
  startPublisher();
}).catch((error) => console.error('Order MongoDB initialization stopped:', error.message));

mongoose.connection.on('disconnected', () => {
  if (databaseInitialized) console.error('Order MongoDB disconnected; waiting for Mongoose to reconnect.');
});

async function shutdown() {
  stopMongoRetry();
  await mongoInitialization;
  await stopPublisher();
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  await mongoose.disconnect();
}

function handleShutdown() {
  void shutdown().catch((error) => {
    console.error('Order service shutdown failed:', error.message);
    process.exit(1);
  });
}

process.on('SIGTERM', handleShutdown);
process.on('SIGINT', handleShutdown);
