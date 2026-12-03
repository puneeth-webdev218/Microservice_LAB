const amqp = require('amqplib');
const OutboxEvent = require('./outbox');

const queue = process.env.RABBITMQ_QUEUE || 'order.events';
const deadExchange = `${queue}.dead`;
const retryQueue = `${queue}.retry`;
const failedQueue = `${queue}.dead-letter`;
const retryDelay = Number(process.env.RABBITMQ_RETRY_DELAY_MS || 5000);
const reconnectInterval = Number(process.env.RABBITMQ_RECONNECT_INTERVAL_MS || 3000);
const retryInterval = Number(process.env.OUTBOX_INTERVAL_MS || 3000);
const confirmTimeout = Number(process.env.RABBITMQ_CONFIRM_TIMEOUT_MS || 10000);
let connection;
let channel;
let connecting = false;
let flushing = false;
let connected = false;
let lastError = null;
let lastConnectedAt = null;
let publishedCount = 0;
let publishErrorCount = 0;
let timer;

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

async function connect() {
  if (channel || connecting || !process.env.RABBITMQ_URL) return;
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
      }
    });
    nextConnection.on('error', (error) => {
      lastError = error.message;
      console.error('RabbitMQ publisher connection error:', error.message);
    });
    const nextChannel = await nextConnection.createConfirmChannel();
    nextChannel.on('error', (error) => {
      lastError = error.message;
      console.error('RabbitMQ publisher channel error:', error.message);
    });
    nextChannel.on('close', () => {
      if (channel === nextChannel) {
        channel = null;
        connected = false;
        lastError = 'RabbitMQ publisher channel closed.';
      }
    });
    await assertTopology(nextChannel);
    connection = nextConnection;
    channel = nextChannel;
    connected = true;
    lastError = null;
    lastConnectedAt = new Date();
    console.log(`Order event publisher connected to RabbitMQ queue "${queue}".`);
  } catch (error) {
    lastError = error.message;
    console.error('RabbitMQ publisher unavailable; outbox will retry:', error.message);
    if (nextConnection) await nextConnection.close().catch(() => {});
  } finally {
    connecting = false;
  }
}

async function publish(event) {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('RabbitMQ publish confirmation timed out.')), confirmTimeout);
    try {
      channel.sendToQueue(
        queue,
        Buffer.from(JSON.stringify({ eventId: event.eventId, type: event.type, ...event.payload })),
        { persistent: true, contentType: 'application/json', messageId: event.eventId },
        (error) => {
          clearTimeout(timeout);
          if (error) reject(error);
          else resolve();
        }
      );
    } catch (error) {
      clearTimeout(timeout);
      reject(error);
    }
  });
}

async function flush() {
  if (!connected || !channel || flushing) return;
  flushing = true;
  try {
    const events = await OutboxEvent.find({
      sentAt: null, nextAttemptAt: { $lte: new Date() }
    }).sort({ createdAt: 1 }).limit(25);
    for (const event of events) {
      try {
        await publish(event);
        await OutboxEvent.updateOne({ _id: event._id, sentAt: null }, { $set: { sentAt: new Date() } });
        publishedCount += 1;
        lastError = null;
      } catch (error) {
        lastError = error.message;
        publishErrorCount += 1;
        console.error('Could not confirm order event publish; it remains in the outbox:', error.message);
        const attempts = event.attempts + 1;
        await OutboxEvent.updateOne({ _id: event._id, sentAt: null }, {
          $set: {
            attempts,
            nextAttemptAt: new Date(Date.now() + Math.min(60000, 1000 * (2 ** Math.min(attempts, 6))))
          }
        });
        connected = Boolean(channel);
        break;
      }
    }
  } catch (error) {
    console.error('Outbox processing failed:', error.message);
  } finally {
    flushing = false;
  }
}

function getHealth() {
  return {
    connected,
    queue,
    lastError: lastError || (!process.env.RABBITMQ_URL ? 'RABBITMQ_URL is not configured.' : null),
    lastConnectedAt,
    publishedCount,
    publishErrorCount
  };
}

function startPublisher() {
  if (timer) return;
  void connect().then(flush);
  timer = setInterval(async () => {
    await connect();
    await flush();
  }, retryInterval);
  timer.unref();
}

async function stopPublisher() {
  if (timer) clearInterval(timer);
  timer = null;
  connected = false;
  if (channel) await channel.close().catch(() => {});
  if (connection) await connection.close().catch(() => {});
  channel = null;
  connection = null;
}

module.exports = { startPublisher, stopPublisher, getHealth };
