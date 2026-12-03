require('dotenv').config();
const mongoose = require('mongoose');
const MenuItem = require('./item');
const { connectWithRetry } = require('./mongo');

const items = [
  { _id: '66c100000000000000000001', name: 'Garden crunch bowl', description: 'Greens, roasted chickpeas, cucumber and a bright lemon dressing.', category: 'Fresh bowls', price: 120, available: true },
  { _id: '66c100000000000000000002', name: 'Masala toastie', description: 'Golden toasted sourdough with spiced potato and house chutney.', category: 'Quick bites', price: 85, available: true },
  { _id: '66c100000000000000000003', name: 'Canteen comfort noodles', description: 'Warm wok-tossed noodles with seasonal vegetables.', category: 'Hot meals', price: 140, available: true },
  { _id: '66c100000000000000000004', name: 'Chai & cardamom bun', description: 'A soft, fragrant bun made for the afternoon break.', category: 'Bakery', price: 65, available: true }
];

async function seedMenu() {
  for (const item of items) {
    await MenuItem.updateOne({ _id: item._id }, { $setOnInsert: item }, { upsert: true });
  }
  console.log(`Seeded ${items.length} menu items.`);
}

if (require.main === module) {
  const uri = process.env.MONGO_URL || 'mongodb://localhost:27017/menu_db';
  void connectWithRetry(uri, 'Menu seed', seedMenu)
    .then((connected) => connected ? mongoose.disconnect() : undefined)
    .catch((error) => {
      console.error('Menu seed failed:', error.message);
      process.exitCode = 1;
    });
}

module.exports = seedMenu;
