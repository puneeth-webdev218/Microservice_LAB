const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const amqp = require('amqplib');
require('dotenv').config();

const api = process.env.API_URL || 'http://localhost:3000/api';
const password = `Campus-${randomBytes(12).toString('hex')}`;
const queue = process.env.RABBITMQ_QUEUE || 'order.events';
const brokerUrl = process.env.RABBITMQ_TEST_URL ||
  `amqp://${process.env.RABBITMQ_USER || 'guest'}:${process.env.RABBITMQ_PASSWORD || 'guest'}@localhost:5672`;

async function request(path, options = {}) {
  const response = await fetch(`${api}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json();
  return { response, data };
}

async function waitFor(check, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Timed out waiting for asynchronous RabbitMQ processing.');
}

async function publishConfirmed(channel, targetQueue, event) {
  await new Promise((resolve, reject) => {
    channel.sendToQueue(targetQueue, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      contentType: 'application/json',
      messageId: event.eventId
    }, (error) => error ? reject(error) : resolve());
  });
}

test('student order events are published, consumed once, retried and dead-lettered', { timeout: 120000 }, async () => {
  await waitFor(async () => {
    const health = await request('/health/rabbitmq');
    return health.data.order?.connected && health.data.notification?.connected ? health.data : null;
  });

  const anonymous = await request('/orders');
  assert.equal(anonymous.response.status, 401, 'orders require a JWT');

  const email = `student-${randomBytes(6).toString('hex')}@campus.test`;
  const registration = await request('/auth/register', {
    method: 'POST', body: JSON.stringify({ name: 'Campus Test Student', email, password })
  });
  assert.equal(registration.response.status, 201);

  const login = await request('/auth/login', {
    method: 'POST', body: JSON.stringify({ email, password })
  });
  assert.equal(login.response.status, 200);
  assert.ok(login.data.token);
  const auth = { authorization: `Bearer ${login.data.token}` };

  const menu = await request('/menu');
  assert.equal(menu.response.status, 200);
  assert.ok(menu.data.length > 0, 'sample menu data should be available');
  const item = menu.data.find((entry) => entry.available);
  assert.ok(item, 'at least one menu item should be available');

  const order = await request('/orders', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ items: [{ itemId: item._id, quantity: 1 }] })
  });
  assert.equal(order.response.status, 201);
  assert.equal(order.data.status, 'PLACED');
  assert.equal(order.data.items[0].price, item.price, 'server uses the current menu price');

  const history = await request('/orders', { headers: auth });
  assert.equal(history.response.status, 200);
  assert.ok(history.data.some((entry) => entry._id === order.data._id));

  const insufficient = await request('/orders', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ items: [{ itemId: item._id, quantity: 50 }] })
  });
  assert.equal(insufficient.response.status, 409, 'insufficient inventory must not confirm an order');

  let notifications = [];
  await waitFor(async () => {
    const result = await request('/notifications', { headers: auth });
    if (result.response.ok) notifications = result.data;
    return notifications.find((entry) => entry.orderId === order.data._id && entry.type === 'OrderPlaced');
  });
  const placedNotification = notifications.find((entry) => entry.orderId === order.data._id && entry.type === 'OrderPlaced');
  assert.ok(placedNotification, 'RabbitMQ consumer should persist an order notification');

  const beforeDuplicate = (await request('/health/rabbitmq')).data.notification.duplicateCount;
  const connection = await amqp.connect(brokerUrl);
  const channel = await connection.createConfirmChannel();
  try {
    const duplicate = {
      eventId: placedNotification.eventId,
      type: 'OrderPlaced',
      orderId: order.data._id,
      userId: login.data.user.id,
      status: order.data.status,
      total: order.data.total
    };
    await publishConfirmed(channel, queue, duplicate);
    await publishConfirmed(channel, queue, duplicate);
  } finally {
    await channel.close();
    await connection.close();
  }
  await waitFor(async () => {
    const health = await request('/health/rabbitmq');
    return health.data.notification.duplicateCount >= beforeDuplicate + 2;
  });
  const deduplicated = await request('/notifications', { headers: auth });
  assert.equal(deduplicated.data.filter((entry) => entry.eventId === placedNotification.eventId).length, 1,
    'redelivered event IDs must not create duplicate notifications');

  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (adminEmail && adminPassword && !adminPassword.startsWith('CHANGE_ME')) {
    const adminLogin = await request('/auth/login', {
      method: 'POST', body: JSON.stringify({ email: adminEmail, password: adminPassword })
    });
    assert.equal(adminLogin.response.status, 200);
    const statusUpdate = await request(`/orders/${order.data._id}/status`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${adminLogin.data.token}` },
      body: JSON.stringify({ status: 'PREPARING' })
    });
    assert.equal(statusUpdate.response.status, 200);
    await waitFor(async () => {
      const result = await request('/notifications', { headers: auth });
      return result.data.some((entry) => entry.orderId === order.data._id && entry.type === 'OrderStatusUpdated');
    });
  }

  const beforeDeadLetter = (await request('/health/rabbitmq')).data.notification.deadLetteredCount;
  const poisonId = `invalid-${randomUUID()}`;
  const poisonConnection = await amqp.connect(brokerUrl);
  const poisonChannel = await poisonConnection.createConfirmChannel();
  try {
    await publishConfirmed(poisonChannel, queue, {
      eventId: poisonId, type: 'OrderPlaced', orderId: order.data._id
    });
  } finally {
    await poisonChannel.close();
    await poisonConnection.close();
  }
  await waitFor(async () => {
    const health = await request('/health/rabbitmq');
    return health.data.notification.deadLetteredCount > beforeDeadLetter;
  }, 45000);

  const deadConnection = await amqp.connect(brokerUrl);
  const deadChannel = await deadConnection.createChannel();
  try {
    const deadLetter = await deadChannel.get(`${queue}.dead-letter`, { noAck: true });
    assert.ok(deadLetter, 'poison message should be parked in the durable dead-letter queue');
    assert.equal(JSON.parse(deadLetter.content.toString()).eventId, poisonId);
    assert.ok(deadLetter.properties.headers['x-failure-reason']);
  } finally {
    await deadChannel.close();
    await deadConnection.close();
  }
});
