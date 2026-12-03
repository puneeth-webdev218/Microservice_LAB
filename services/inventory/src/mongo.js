const mongoose = require('mongoose');

const connectionOptions = {
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 5000
};

let stopping = false;
let retryTimer = null;
let retryResolver = null;

function waitBeforeRetry(delayMs) {
  return new Promise((resolve) => {
    retryResolver = resolve;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      retryResolver = null;
      resolve();
    }, delayMs);
  });
}

function stopMongoRetry() {
  stopping = true;
  if (!retryTimer) return;
  clearTimeout(retryTimer);
  retryTimer = null;
  const resolve = retryResolver;
  retryResolver = null;
  if (resolve) resolve();
}

async function connectWithRetry(uri, service, initialize) {
  let attempt = 0;
  while (!stopping) {
    try {
      if (mongoose.connection.readyState !== 1) {
        await mongoose.connect(uri, connectionOptions);
      }
      await initialize();
      console.log(`${service} MongoDB connection ready.`);
      return true;
    } catch (error) {
      if (stopping) return false;
      const delayMs = Math.min(30000, 1000 * (2 ** Math.min(attempt, 5)));
      attempt += 1;
      console.error(`${service} MongoDB unavailable; retrying in ${delayMs}ms: ${error.message}`);
      await waitBeforeRetry(delayMs);
    }
  }
  return false;
}

module.exports = { connectWithRetry, stopMongoRetry };
