const amqp = require('amqplib');
const Notification = require('./notification');

const queue = process.env.RABBITMQ_QUEUE || 'order.events';
const deadExchange = `${queue}.dead`;
const retryQueue = `${queue}.retry`;
const failedQueue = `${queue}.dead-letter`;
const retryDelay = Number(process.env.RABBITMQ_RETRY_DELAY_MS || 5000);
const reconnectInterval = Number(process.env.RABBITMQ_RECONNECT_INTERVAL_MS || 3000);
const maxRetries = Number(process.env.RABBITMQ_MAX_RETRIES || 3);
let connection;
let channel;
let connecting = false;
let connected = false;
let stopped = false;
let reconnectTimer;
let lastError = null;
let lastConnectedAt = null;
let lastMessageAt = null;
let processedCount = 0;
let duplicateCount = 0;
let retriedCount = 0;
let deadLetteredCount = 0;

async function assertTopology(target) {
  await target.assertExchange(deadExchange, 'direct', { durable: true });
  await target.assertQueue(retryQueue, {
    durable: true,
    messageTtl: retryDelay,
    deadLetterExchange: '',
    deadLetterRoutingKey: queue
  });
  await target.bindQueue(retryQueue, deadExchange, 'retry');
  await target.assertQueue(failedQueue, { durable: true });
  await target.bindQueue(failedQueue, deadExchange, 'failed');
  await target.assertQueue(queue, {
    durable: true,
    deadLetterExchange: deadExchange,
    deadLetterRoutingKey: 'retry'
  });
}

function retryCount(message) {
  const deaths = message.properties.headers && message.properties.headers['x-death'];
  if (!Array.isArray(deaths)) return 0;
  const retryDeath = deaths.find((death) => death.queue === retryQueue && death.reason === 'expired');
  return retryDeath ? Number(retryDeath.count) || 0 : 0;
}

async function sendToDeadLetter(message, error) {
  await new Promise((resolve, reject) => {
    channel.sendToQueue(failedQueue, message.content, {
      persistent: true,
      contentType: message.properties.contentType || 'application/json',
      messageId: message.properties.messageId,
      correlationId: message.properties.correlationId,
      headers: {
        ...(message.properties.headers || {}),
        'x-failure-reason': error.message.slice(0, 500)
      }
    }, (publishError) => publishError ? reject(publishError) : resolve());
  });
  channel.ack(message);
}

async function handleMessage(message) {
  try {
    const event = JSON.parse(message.content.toString());
    if (!event.eventId || !event.userId || !event.orderId ||
        !['OrderPlaced', 'OrderStatusUpdated'].includes(event.type) ||
        (event.type === 'OrderStatusUpdated' && typeof event.status !== 'string')) {
      throw new Error('Invalid order event payload');
    }
    const messageText = event.type === 'OrderPlaced'
      ? `Your order #${event.orderId.slice(-6)} has been placed.`
      : `Your order #${event.orderId.slice(-6)} is now ${event.status.toLowerCase()}.`;
    const result = await Notification.updateOne({ eventId: event.eventId }, {
      $setOnInsert: {
        eventId: event.eventId,
        userId: event.userId,
        orderId: event.orderId,
        type: event.type,
        message: messageText
      }
    }, { upsert: true });
    channel.ack(message);
    lastMessageAt = new Date();
    if (result.upsertedCount) processedCount += 1;
    else duplicateCount += 1;
  } catch (error) {
    if (error.code === 11000) {
      channel.ack(message);
      lastMessageAt = new Date();
      duplicateCount += 1;
      return;
    }
    const attempts = retryCount(message);
    if (attempts >= maxRetries) {
      try {
        await sendToDeadLetter(message, error);
        deadLetteredCount += 1;
        lastMessageAt = new Date();
        console.error(`Order event moved to "${failedQueue}" after ${attempts} retries:`, error.message);
      } catch (publishError) {
        console.error('Could not publish event to dead-letter queue; it will be retried:', publishError.message);
        channel.nack(message, false, false);
      }
      return;
    }
    retriedCount += 1;
    console.error(`Order event failed; retry ${attempts + 1}/${maxRetries} scheduled:`, error.message);
    channel.nack(message, false, false);
  }
}

function scheduleReconnect() {
  if (stopped || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void startConsumer();
  }, reconnectInterval);
  reconnectTimer.unref();
}

async function startConsumer() {
  if (connecting || stopped || !process.env.RABBITMQ_URL) return;
  connecting = true;
  let nextConnection;
  try {
    nextConnection = await amqp.connect(process.env.RABBITMQ_URL);
    nextConnection.on('close', () => {
      if (connection === nextConnection) {
        connection = null;
        channel = null;
        connected = false;
        lastError = 'RabbitMQ connection closed.';
        scheduleReconnect();
      }
    });
    nextConnection.on('error', (error) => {
      lastError = error.message;
      console.error('RabbitMQ consumer connection error:', error.message);
    });
    const nextChannel = await nextConnection.createConfirmChannel();
    nextChannel.on('error', (error) => {
      lastError = error.message;
      console.error('RabbitMQ consumer channel error:', error.message);
    });
    nextChannel.on('close', () => {
      if (channel === nextChannel) {
        channel = null;
        connected = false;
        lastError = 'RabbitMQ consumer channel closed.';
        if (connection === nextConnection) {
          connection = null;
          void nextConnection.close().catch(() => {});
        }
        scheduleReconnect();
      }
    });
    await assertTopology(nextChannel);
    await nextChannel.prefetch(10);
    await nextChannel.consume(queue, async (message) => {
      if (message) await handleMessage(message);
    }, { noAck: false });
    connection = nextConnection;
    channel = nextChannel;
    connected = true;
    lastError = null;
    lastConnectedAt = new Date();
    console.log(`Notification consumer connected to RabbitMQ queue "${queue}".`);
  } catch (error) {
    lastError = error.message;
    console.error('RabbitMQ consumer unavailable; retrying:', error.message);
    if (nextConnection) await nextConnection.close().catch(() => {});
    scheduleReconnect();
  } finally {
    connecting = false;
  }
}

function getHealth() {
  return {
    connected,
    queue,
    lastError,
    lastConnectedAt,
    lastMessageAt,
    maxRetries,
    processedCount,
    duplicateCount,
    retriedCount,
    deadLetteredCount
  };
}

function stopConsumer() {
  stopped = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  connected = false;
  return Promise.all([
    channel ? channel.close().catch(() => {}) : Promise.resolve(),
    connection ? connection.close().catch(() => {}) : Promise.resolve()
  ]);
}

module.exports = { startConsumer, stopConsumer, getHealth };
