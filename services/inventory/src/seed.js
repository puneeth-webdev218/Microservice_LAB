require('dotenv').config();
const mongoose = require('mongoose');
const Stock = require('./stock');
const { connectWithRetry } = require('./mongo');

const stock = [
  { itemId: '66c100000000000000000001', quantity: 24 },
  { itemId: '66c100000000000000000002', quantity: 32 },
  { itemId: '66c100000000000000000003', quantity: 18 },
  { itemId: '66c100000000000000000004', quantity: 40 }
];

async function seedInventory() {
  for (const entry of stock) {
    await Stock.updateOne({ itemId: entry.itemId }, { $setOnInsert: entry }, { upsert: true });
  }
  console.log(`Seeded inventory for ${stock.length} menu items.`);
}

if (require.main === module) {
  const uri = process.env.MONGO_URL || 'mongodb://localhost:27017/inventory_db';
  void connectWithRetry(uri, 'Inventory seed', seedInventory)
    .then((connected) => connected ? mongoose.disconnect() : undefined)
    .catch((error) => {
      console.error('Inventory seed failed:', error.message);
      process.exitCode = 1;
    });
}

module.exports = seedInventory;
