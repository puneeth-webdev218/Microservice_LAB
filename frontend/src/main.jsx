import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import axios from 'axios';
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import './styles.css';

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || '/api' });
const AuthContext = createContext(null);
const CartContext = createContext(null);
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('campus-token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

function useAuth() { return useContext(AuthContext); }
function useCart() { return useContext(CartContext); }
function Protected({ admin = false, children }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (admin && user.role !== 'ADMIN') return <Navigate to="/menu" replace />;
  return children;
}
function Notice({ error, success }) {
  const message = error || success;
  return message ? <div role="status" className={`notice ${error ? 'notice-error' : 'notice-success'}`}>{message}</div> : null;
}
function Header() {
  const { user, logout } = useAuth();
  const { count } = useCart();
  return <header className="topbar"><Link className="brand" to="/"><span className="brand-mark">ct</span><span>campus<span className="brand-light">table</span><small>GOOD FOOD. RIGHT ON TIME.</small></span></Link>
    <nav className="navigation">
      <Link to="/menu">Menu</Link>
      {user && <><Link to="/orders">My orders</Link><Link to="/notifications">Updates</Link>{user.role === 'ADMIN' && <Link to="/admin">Admin</Link>}</>}
    </nav>
    <div className="nav-actions">{user ? <><Link className="cart-link" to="/cart">Bag <b>{count}</b></Link><Link className="profile-link" to="/profile">{user.name.split(' ')[0]}</Link><button className="button button-quiet" onClick={logout}>Sign out</button></> :
      <><Link className="cart-link" to="/cart">Bag <b>{count}</b></Link><Link to="/login">Sign in</Link><Link className="button button-dark" to="/register">Join us</Link></>}</div>
  </header>;
}
function Shell({ children }) { return <><Header /><main>{children}</main><footer><span>Campus Table</span><span>Made for busy campus days.</span></footer></>; }
function Home() {
  return <Shell><section className="hero"><div className="hero-copy"><div className="eyebrow"><span className="pulse" /> YOUR CAMPUS, SERVED FRESH</div><h1>A better break<br />starts <em>at the table.</em></h1><p>Good food, no long lines. Find your next campus favourite and have it ready when you are.</p><div className="hero-actions"><Link className="button button-lime" to="/menu">Explore the menu <span>↗</span></Link><span className="hero-note">Freshly prepared, every day.</span></div></div><div className="hero-art"><div className="hero-sun" /><span className="art-spark spark-one">✳</span><span className="art-spark spark-two">✳</span><div className="food-plate"><span>🥗</span></div><div className="art-label"><span>THE LUNCH<br />BREAK EDIT</span><b>01 / 04</b></div></div></section>
    <section className="intro-row"><div><span className="eyebrow muted">A LITTLE LESS WAITING</span><h2>More lunch.<br />Less line.</h2></div><p>Order ahead between classes. Browse what’s cooking, place your order, and get back to the good stuff.</p><Link className="text-link" to="/menu">See what’s on <span>→</span></Link></section>
    <section className="feature-strip"><div><span>01</span><h3>Made fresh</h3><p>Campus favourites, prepared with care.</p></div><div><span>02</span><h3>Ready on your time</h3><p>Order ahead and skip the lunchtime rush.</p></div><div><span>03</span><h3>Know what’s next</h3><p>Follow every order right from your phone.</p></div></section>
  </Shell>;
}
function Menu() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { add } = useCart();
  useEffect(() => { api.get('/menu').then(({ data }) => setItems(data)).catch((e) => setError(e.response?.data?.message || 'Could not load the menu.')).finally(() => setLoading(false)); }, []);
  return <Shell><section className="page-heading"><div><span className="eyebrow muted">THE CANTEEN MENU</span><h1>Good things<br /><em>are cooking.</em></h1></div><p>Find a new favourite or stick with what you love. Every item is made fresh for your day.</p></section>
    <Notice error={error} />{loading ? <div className="loading">Fresh picks are on their way…</div> : items.length ? <div className="menu-grid">{items.map((item, index) => <article className="food-card" key={item._id}><Link to={`/menu/${item._id}`} className={`food-art food-art-${index % 4}`}><span>{['🥙', '🥗', '🍜', '🥪'][index % 4]}</span>{!item.available && <b className="unavailable">SOLD OUT</b>}<small>{item.category}</small></Link><div className="food-info"><div><Link to={`/menu/${item._id}`}><h3>{item.name}</h3></Link><p>{item.description || 'Freshly prepared at the campus canteen.'}</p></div><div className="food-buy"><strong>₹{Number(item.price).toFixed(2)}</strong><button disabled={!item.available} className="add-button" onClick={() => add(item)}>+</button></div></div></article>)}</div> : <div className="empty-state"><span>✳</span><h2>Nothing on the menu just yet.</h2><p>Please check back in a little while.</p></div>}
  </Shell>;
}
function FoodDetails() {
  const { id } = useParams();
  const [item, setItem] = useState(null);
  const [error, setError] = useState('');
  const { add } = useCart();
  useEffect(() => { api.get(`/menu/${id}`).then(({ data }) => setItem(data)).catch((e) => setError(e.response?.data?.message || 'Could not load food details.')); }, [id]);
  return <Shell><div className="detail-wrap"><Link className="text-link" to="/menu">← Back to menu</Link><Notice error={error} />{item && <div className="detail-card"><div className="detail-art">🥘</div><div><span className="eyebrow muted">{item.category}</span><h1>{item.name}</h1><p>{item.description || 'Freshly prepared at the campus canteen.'}</p><strong className="detail-price">₹{Number(item.price).toFixed(2)}</strong><p>{item.available ? 'Available today' : 'Currently sold out'}</p><button disabled={!item.available} className="button button-dark" onClick={() => add(item)}>Add to bag</button></div></div>}</div></Shell>;
}
function Cart() {
  const { items, change, remove, total } = useCart();
  const { user } = useAuth();
  return <Shell><section className="simple-page"><span className="eyebrow muted">YOUR ORDER</span><h1>Your bag.</h1>{items.length ? <div className="cart-layout"><div className="cart-items">{items.map(({ item, quantity }) => <div className="cart-row" key={item._id}><span className="mini-food">🍽️</span><div className="cart-desc"><b>{item.name}</b><small>₹{Number(item.price).toFixed(2)} each</small></div><div className="quantity"><button onClick={() => change(item._id, quantity - 1)} aria-label="Decrease quantity">−</button><span>{quantity}</span><button onClick={() => change(item._id, quantity + 1)} aria-label="Increase quantity">+</button></div><b>₹{(item.price * quantity).toFixed(2)}</b><button className="remove-button" onClick={() => remove(item._id)} aria-label={`Remove ${item.name}`}>×</button></div>)}</div><aside className="summary"><span>ORDER SUMMARY</span><div><span>Subtotal</span><b>₹{total.toFixed(2)}</b></div><div><span>Pickup</span><b>Free</b></div><hr /><div className="summary-total"><b>Total</b><b>₹{total.toFixed(2)}</b></div><Link className="button button-dark full-button" to={user ? '/checkout' : '/login'}>Continue to checkout <span>→</span></Link></aside></div> : <div className="empty-state"><span>◌</span><h2>Your bag is taking a break.</h2><p>Let’s find something tasty to bring it back.</p><Link className="button button-dark" to="/menu">Browse the menu</Link></div>}</section></Shell>;
}
function Checkout() {
  const { items, total, clear } = useCart();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  useEffect(() => { if (!items.length) navigate('/menu'); }, [items.length, navigate]);
  async function placeOrder() {
    setBusy(true); setError('');
    try { await api.post('/orders', { items: items.map(({ item, quantity }) => ({ itemId: item._id, quantity })) }); clear(); navigate('/orders'); }
    catch (e) { setError(e.response?.data?.message || 'Could not place your order. Please try again.'); }
    finally { setBusy(false); }
  }
  return <Shell><section className="simple-page checkout-page"><span className="eyebrow muted">ALMOST THERE</span><h1>One last thing.</h1><Notice error={error} /><div className="summary checkout-summary"><span>ORDER SUMMARY</span>{items.map(({ item, quantity }) => <div key={item._id}><span>{quantity} × {item.name}</span><b>₹{(item.price * quantity).toFixed(2)}</b></div>)}<hr /><div className="summary-total"><b>Total</b><b>₹{total.toFixed(2)}</b></div><p className="pickup-note">You’ll receive an update as soon as your order is accepted.</p><button disabled={busy || !items.length} className="button button-dark full-button" onClick={placeOrder}>{busy ? 'Placing order…' : 'Place my order'} <span>→</span></button></div></section></Shell>;
}
function AuthForm({ register = false }) {
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  async function submit(event) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      if (register) await api.post('/auth/register', form);
      const { data } = await api.post('/auth/login', { email: form.email, password: form.password });
      login(data); navigate('/menu');
    } catch (e) { setError(e.response?.data?.message || 'Could not sign in. Please try again.'); }
    finally { setBusy(false); }
  }
  return <Shell><section className="auth-page"><div className="auth-aside"><span className="eyebrow">YOUR TABLE IS WAITING</span><h2>Make room<br />for <em>something good.</em></h2><p>A good meal makes a good day. Let’s get yours started.</p><span className="auth-illustration">🥗</span></div><div className="auth-form-wrap"><span className="eyebrow muted">{register ? 'A FRESH START' : 'GOOD TO SEE YOU'}</span><h1>{register ? 'Join the table.' : 'Welcome back.'}</h1><p>{register ? 'Create your student account to order ahead.' : 'Sign in to pick up where you left off.'}</p><Notice error={error} /><form onSubmit={submit} className="form"><label>{register && <>Your name<input required minLength="2" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" /></>}</label>{register && <span className="form-spacer" />}<label>Email address<input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" /></label><label>Password<input required minLength="8" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete={register ? 'new-password' : 'current-password'} /></label><button disabled={busy} className="button button-dark full-button">{busy ? 'One moment…' : register ? 'Create my account' : 'Sign in'} <span>→</span></button></form><p className="switch-auth">{register ? 'Already part of the table?' : 'New around here?'} <Link to={register ? '/login' : '/register'}>{register ? 'Sign in' : 'Create an account'}</Link></p></div></section></Shell>;
}
function Orders() {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => { api.get('/orders').then(({ data }) => setOrders(data)).catch((e) => setError(e.response?.data?.message || 'Could not load your orders.')); }, [reload]);
  async function cancel(id) { try { await api.post(`/orders/${id}/cancel`); setReload(reload + 1); } catch (e) { setError(e.response?.data?.message || 'Could not cancel this order.'); } }
  return <Shell><section className="simple-page"><span className="eyebrow muted">{user.role === 'ADMIN' ? 'CANTEEN OVERVIEW' : 'YOUR TABLE, YOUR HISTORY'}</span><h1>{user.role === 'ADMIN' ? 'All orders.' : 'Your orders.'}</h1><Notice error={error} />{orders.length ? <div className="orders-list">{orders.map((order) => <article className="order-card" key={order._id}><div className="order-top"><div><span className="order-id">ORDER #{order._id.slice(-6).toUpperCase()}</span><small>{new Date(order.createdAt).toLocaleString()}</small></div><span className={`status status-${order.status.toLowerCase()}`}>{order.status}</span></div>{user.role === 'ADMIN' && <p className="order-owner">Student · {order.userId}</p>}<div className="order-lines">{order.items.map((line) => <span key={line.itemId}>{line.quantity} × {line.name}</span>)}</div><div className="order-bottom"><b>₹{Number(order.total).toFixed(2)}</b>{user.role === 'ADMIN' ? <select aria-label="Update order status" value={order.status} onChange={async (e) => { try { await api.patch(`/orders/${order._id}/status`, { status: e.target.value }); setReload(reload + 1); } catch (err) { setError(err.response?.data?.message || 'Status update failed.'); } }}><option>PLACED</option><option>PREPARING</option><option>READY</option><option>COMPLETED</option><option>CANCELLED</option></select> : order.status === 'PLACED' && <button className="text-link" onClick={() => cancel(order._id)}>Cancel order</button>}</div></article>)}</div> : !error && <div className="empty-state"><span>⌁</span><h2>No orders on the table.</h2><p>When you place one, you can follow it right here.</p><Link className="button button-dark" to="/menu">Explore the menu</Link></div>}</section></Shell>;
}
function Notifications() {
  const [notifications, setNotifications] = useState([]);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => { api.get('/notifications').then(({ data }) => setNotifications(data)).catch((e) => setError(e.response?.data?.message || 'Could not load notifications.')); }, [reload]);
  async function markRead(id) { try { await api.patch(`/notifications/${id}/read`); setReload(reload + 1); } catch (e) { setError(e.response?.data?.message || 'Could not update notification.'); } }
  return <Shell><section className="simple-page"><span className="eyebrow muted">THE LATEST</span><h1>Little updates.</h1><Notice error={error} />{notifications.length ? <div className="notifications">{notifications.map((note) => <article className={`notification ${note.read ? '' : 'unread'}`} key={note._id}><span className="notification-icon">{note.type === 'OrderPlaced' ? '✳' : '↗'}</span><div><p>{note.message}</p><small>{new Date(note.createdAt).toLocaleString()}</small></div>{!note.read && <button onClick={() => markRead(note._id)}>Mark read</button>}</article>)}</div> : !error && <div className="empty-state"><span>✳</span><h2>All caught up.</h2><p>Your order updates will find their way here.</p></div>}</section></Shell>;
}
function Profile() {
  const { user } = useAuth();
  return <Shell><section className="simple-page profile-page"><span className="eyebrow muted">YOUR CORNER OF CAMPUS</span><h1>Hey, {user.name.split(' ')[0]}.</h1><div className="profile-card"><div className="avatar">{user.name.charAt(0).toUpperCase()}</div><div><span className="eyebrow muted">ACCOUNT DETAILS</span><h2>{user.name}</h2><p>{user.email}</p><span className="status">{user.role}</span></div></div><Link className="text-link" to="/orders">See your order history →</Link></section></Shell>;
}
function Admin() {
  const [items, setItems] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [form, setForm] = useState({ name: '', description: '', category: 'Lunch', price: '' });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    Promise.all([api.get('/menu'), api.get('/inventory')]).then(([menu, stock]) => {
      setItems(menu.data);
      setInventory(stock.data);
    }).catch((e) => setError(e.response?.data?.message || 'Could not load canteen management data.'));
  }, [reload]);
  async function addItem(event) {
    event.preventDefault(); setError(''); setSuccess('');
    try {
      const { data } = await api.post('/menu', { ...form, price: Number(form.price) });
      await api.put(`/inventory/${data._id}`, { quantity: 0 });
      setForm({ name: '', description: '', category: 'Lunch', price: '' }); setSuccess('Menu item added. Set its stock before students order.'); setReload(reload + 1);
    } catch (e) { setError(e.response?.data?.message || 'Could not add menu item.'); }
  }
  async function updateStock(itemId, quantity) {
    setError(''); setSuccess('');
    try { await api.put(`/inventory/${itemId}`, { quantity: Number(quantity) }); setSuccess('Inventory updated.'); setReload(reload + 1); }
    catch (e) { setError(e.response?.data?.message || 'Could not update inventory.'); }
  }
  async function deleteItem(item) {
    if (!window.confirm(`Delete ${item.name} from the menu?`)) return;
    try { await api.delete(`/menu/${item._id}`); setReload(reload + 1); setSuccess('Menu item deleted.'); }
    catch (e) { setError(e.response?.data?.message || 'Could not delete menu item.'); }
  }
  async function toggleAvailability(item) {
    try { await api.patch(`/menu/${item._id}`, { available: !item.available }); setReload(reload + 1); }
    catch (e) { setError(e.response?.data?.message || 'Could not update availability.'); }
  }
  return <Shell><section className="simple-page admin-page"><span className="eyebrow muted">CANTEEN CONTROL</span><h1>Good morning,<br /><em>administrator.</em></h1><Notice error={error} success={success} /><div className="admin-tabs"><Link to="/orders">View incoming orders →</Link></div>
    <div className="admin-columns"><section className="admin-panel"><span className="eyebrow muted">MENU MANAGEMENT</span><h2>Add something good.</h2><form className="form admin-form" onSubmit={addItem}><label>Food name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label><label>Description<input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label><div className="form-pair"><label>Category<input required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></label><label>Price (₹)<input required type="number" min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label></div><button className="button button-dark">Add menu item <span>+</span></button></form></section>
    <section className="admin-panel"><span className="eyebrow muted">TODAY’S MENU</span><h2>Items & stock.</h2>{items.map((item) => { const stock = inventory.find((entry) => entry.itemId === item._id); return <div className="manage-row" key={item._id}><div><b>{item.name}</b><small>₹{Number(item.price).toFixed(2)} · {item.available ? 'Available' : 'Unavailable'}</small></div><label className="stock-input"><span>QTY</span><input aria-label={`Stock for ${item.name}`} type="number" min="0" defaultValue={stock?.quantity ?? 0} onBlur={(e) => { if (Number(e.target.value) !== (stock?.quantity ?? 0)) updateStock(item._id, e.target.value); }} /></label><button className="icon-action" title={item.available ? 'Mark unavailable' : 'Mark available'} onClick={() => toggleAvailability(item)}>{item.available ? '◉' : '○'}</button><button className="icon-action danger" title="Delete menu item" onClick={() => deleteItem(item)}>×</button></div>; })}{!items.length && <p className="muted-copy">Your menu items will appear here.</p>}</section></div></section></Shell>;
}
function App() {
  const [session, setSession] = useState(() => {
    try { return { token: localStorage.getItem('campus-token'), user: JSON.parse(localStorage.getItem('campus-user') || 'null') }; }
    catch { return { token: null, user: null }; }
  });
  const [cartItems, setCartItems] = useState(() => {
    try { return JSON.parse(localStorage.getItem('campus-cart') || '[]'); } catch { return []; }
  });
  useEffect(() => { localStorage.setItem('campus-cart', JSON.stringify(cartItems)); }, [cartItems]);
  const authValue = useMemo(() => ({
    user: session.user,
    login: (data) => { localStorage.setItem('campus-token', data.token); localStorage.setItem('campus-user', JSON.stringify(data.user)); setSession({ token: data.token, user: data.user }); },
    logout: () => { localStorage.removeItem('campus-token'); localStorage.removeItem('campus-user'); setSession({ token: null, user: null }); }
  }), [session]);
  const cartValue = useMemo(() => ({
    items: cartItems,
    count: cartItems.reduce((sum, line) => sum + line.quantity, 0),
    total: cartItems.reduce((sum, line) => sum + line.item.price * line.quantity, 0),
    add: (item) => setCartItems((current) => {
      const match = current.find((line) => line.item._id === item._id);
      return match ? current.map((line) => line.item._id === item._id ? { ...line, quantity: Math.min(50, line.quantity + 1) } : line) : [...current, { item, quantity: 1 }];
    }),
    change: (id, quantity) => setCartItems((current) => quantity < 1 ? current.filter((line) => line.item._id !== id) : current.map((line) => line.item._id === id ? { ...line, quantity: Math.min(50, quantity) } : line)),
    remove: (id) => setCartItems((current) => current.filter((line) => line.item._id !== id)),
    clear: () => setCartItems([])
  }), [cartItems]);
  return <AuthContext.Provider value={authValue}><CartContext.Provider value={cartValue}><Routes>
    <Route path="/" element={<Home />} /><Route path="/menu" element={<Menu />} /><Route path="/menu/:id" element={<FoodDetails />} />
    <Route path="/cart" element={<Cart />} /><Route path="/login" element={session.user ? <Navigate to="/menu" /> : <AuthForm />} />
    <Route path="/register" element={session.user ? <Navigate to="/menu" /> : <AuthForm register />} />
    <Route path="/checkout" element={<Protected><Checkout /></Protected>} />
    <Route path="/orders" element={<Protected><Orders /></Protected>} />
    <Route path="/notifications" element={<Protected><Notifications /></Protected>} />
    <Route path="/profile" element={<Protected><Profile /></Protected>} />
    <Route path="/admin" element={<Protected admin><Admin /></Protected>} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes></CartContext.Provider></AuthContext.Provider>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><BrowserRouter><App /></BrowserRouter></React.StrictMode>);
