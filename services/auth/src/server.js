require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const User = require('./user');
const { connectWithRetry, stopMongoRetry } = require('./mongo');

const app = express();
app.use(express.json({ limit: '1mb' }));
let databaseInitialized = false;

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'auth' }));
app.get('/ready', (_req, res) => {
  const ready = databaseInitialized && mongoose.connection.readyState === 1;
  return res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'unavailable',
    service: 'auth',
    database: ready ? 'connected' : 'disconnected'
  });
});

app.post('/register', async (req, res) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body.password;
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ message: 'Name, valid email, and password (at least 8 characters) are required.' });
    }
    if (await User.exists({ email })) return res.status(409).json({ message: 'An account with that email already exists.' });
    const user = await User.create({ name, email, passwordHash: await bcrypt.hash(password, 12), role: 'STUDENT' });
    return res.status(201).json({ id: user.id, name: user.name, email: user.email, role: user.role });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'An account with that email already exists.' });
    console.error('Registration failed:', error.message);
    return res.status(500).json({ message: 'Registration failed.' });
  }
});

app.post('/login', async (req, res) => {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const user = await User.findOne({ email });
    if (!user || !(await bcrypt.compare(req.body.password || '', user.passwordHash))) {
      return res.status(401).json({ message: 'Email or password is incorrect.' });
    }
    if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
    const token = require('jsonwebtoken').sign(
      { sub: user.id, name: user.name, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
    );
    return res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (error) {
    console.error('Login failed:', error.message);
    return res.status(500).json({ message: 'Login failed.' });
  }
});

app.get('/me/:userId', async (req, res) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.userId)) return res.status(400).json({ message: 'Invalid user ID.' });
    const user = await User.findById(req.params.userId).select('-passwordHash');
    return user ? res.json(user) : res.status(404).json({ message: 'User not found.' });
  } catch (error) {
    console.error('Profile retrieval failed:', error.message);
    return res.status(500).json({ message: 'Could not retrieve profile.' });
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError) return res.status(400).json({ message: 'Invalid JSON body.' });
  console.error('Unhandled auth error:', error.message);
  return res.status(500).json({ message: 'Unexpected service error.' });
});

const port = Number(process.env.PORT || 3001);
const mongoUrl = process.env.MONGO_URL || 'mongodb://localhost:27017/auth_db';
const server = app.listen(port, () => console.log(`Auth service listening on ${port}`));

const mongoInitialization = connectWithRetry(mongoUrl, 'Auth service', async () => {
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    const email = process.env.ADMIN_EMAIL.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 12);
    await User.updateOne({ email }, {
      $set: { name: process.env.ADMIN_NAME || 'Canteen Admin', passwordHash, role: 'ADMIN' },
      $setOnInsert: { email }
    }, { upsert: true });
    console.log(`Bootstrapped administrator account for ${email}.`);
  }
  databaseInitialized = true;
}).catch((error) => console.error('Auth MongoDB initialization stopped:', error.message));

mongoose.connection.on('disconnected', () => {
  if (databaseInitialized) console.error('Auth MongoDB disconnected; waiting for Mongoose to reconnect.');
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
    console.error('Auth service shutdown failed:', error.message);
    process.exitCode = 1;
  }
}

process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
