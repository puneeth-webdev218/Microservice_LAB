require('dotenv').config();
const express = require('express');
const axios = require('axios');
const jwt = require('jsonwebtoken');

const app = express();
app.use(express.json({ limit: '1mb' }));
const services = {
  auth: process.env.AUTH_SERVICE_URL || 'http://localhost:3001',
  menu: process.env.MENU_SERVICE_URL || 'http://localhost:3002',
  inventory: process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003',
  order: process.env.ORDER_SERVICE_URL || 'http://localhost:3004',
  notification: process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:3005'
};
const http = axios.create({ timeout: Number(process.env.SERVICE_TIMEOUT_MS || 5000) });
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'gateway' }));

function authenticate(req, res, next) {
  const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || !process.env.JWT_SECRET) return res.status(401).json({ message: 'Authentication required.' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    return next();
  } catch (_error) {
    return res.status(401).json({ message: 'Invalid or expired token.' });
  }
}
function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== 'ADMIN') return res.status(403).json({ message: 'Administrator access required.' });
  return next();
}
async function forward(req, res, service, path, body) {
  try {
    const response = await http.request({
      method: req.method,
      url: `${services[service]}${path}`,
      data: body === undefined ? req.body : body,
      headers: { 'content-type': 'application/json' }
    });
    return res.status(response.status).send(response.data);
  } catch (error) {
    if (error.response) return res.status(error.response.status).send(error.response.data);
    console.error(`${service} service unavailable:`, error.message);
    return res.status(503).json({ message: `${service} service is unavailable. Please try again shortly.` });
  }
}
function queryString(query) {
  const params = new URLSearchParams(query);
  const value = params.toString();
  return value ? `?${value}` : '';
}

app.post('/api/auth/register', (req, res) => forward(req, res, 'auth', '/register'));
app.post('/api/auth/login', (req, res) => forward(req, res, 'auth', '/login'));
app.get('/api/auth/me', authenticate, (req, res) => forward(req, res, 'auth', `/me/${encodeURIComponent(req.user.sub)}`));

app.get('/api/health/rabbitmq', async (_req, res) => {
  const checkService = async (service) => {
    try {
      const { data } = await http.get(`${services[service]}/health/rabbitmq`);
      const rabbitmq = data.rabbitmq || {};
      return {
        connected: Boolean(rabbitmq.connected),
        queue: rabbitmq.queue,
        lastConnectedAt: rabbitmq.lastConnectedAt,
        publishedCount: rabbitmq.publishedCount,
        publishErrorCount: rabbitmq.publishErrorCount,
        processedCount: rabbitmq.processedCount,
        duplicateCount: rabbitmq.duplicateCount,
        retriedCount: rabbitmq.retriedCount,
        deadLetteredCount: rabbitmq.deadLetteredCount
      };
    } catch (_error) {
      return { connected: false, unavailable: true };
    }
  };
  const [order, notification] = await Promise.all([
    checkService('order'), checkService('notification')
  ]);
  return res.json({ order, notification });
});

app.get('/api/menu', (req, res) => forward(req, res, 'menu', `/items${queryString(req.query)}`));
app.get('/api/menu/:id', (req, res) => forward(req, res, 'menu', `/items/${encodeURIComponent(req.params.id)}`));
app.post('/api/menu', authenticate, adminOnly, (req, res) => forward(req, res, 'menu', '/items'));
app.patch('/api/menu/:id', authenticate, adminOnly, (req, res) => forward(req, res, 'menu', `/items/${encodeURIComponent(req.params.id)}`));
app.delete('/api/menu/:id', authenticate, adminOnly, (req, res) => forward(req, res, 'menu', `/items/${encodeURIComponent(req.params.id)}`));

app.get('/api/inventory', authenticate, adminOnly, (req, res) => forward(req, res, 'inventory', '/items'));
app.put('/api/inventory/:itemId', authenticate, adminOnly, (req, res) =>
  forward(req, res, 'inventory', `/items/${encodeURIComponent(req.params.itemId)}`));

app.post('/api/orders', authenticate, (req, res) =>
  forward(req, res, 'order', '/orders', { ...req.body, userId: req.user.sub }));
app.get('/api/orders', authenticate, (req, res) => {
  const query = req.user.role === 'ADMIN'
    ? { all: 'true' } : { userId: req.user.sub };
  return forward(req, res, 'order', `/orders${queryString(query)}`);
});
app.get('/api/orders/:id', authenticate, (req, res) => {
  const query = req.user.role === 'ADMIN' ? { all: 'true' } : { userId: req.user.sub };
  return forward(req, res, 'order', `/orders/${encodeURIComponent(req.params.id)}${queryString(query)}`);
});
app.patch('/api/orders/:id/status', authenticate, adminOnly, (req, res) =>
  forward(req, res, 'order', `/orders/${encodeURIComponent(req.params.id)}/status`));
app.post('/api/orders/:id/cancel', authenticate, (req, res) =>
  forward(req, res, 'order', `/orders/${encodeURIComponent(req.params.id)}/cancel`, { userId: req.user.sub }));

app.get('/api/notifications', authenticate, (req, res) =>
  forward(req, res, 'notification', `/notifications${queryString({ userId: req.user.sub })}`));
app.patch('/api/notifications/:id/read', authenticate, (req, res) =>
  forward(req, res, 'notification', `/notifications/${encodeURIComponent(req.params.id)}/read`, { userId: req.user.sub }));

app.use((req, res) => res.status(404).json({ message: `No API route for ${req.method} ${req.path}.` }));
app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError) return res.status(400).json({ message: 'Invalid JSON body.' });
  console.error('Unhandled gateway error:', error.message);
  return res.status(500).json({ message: 'Unexpected gateway error.' });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`API Gateway listening on ${port}`));
