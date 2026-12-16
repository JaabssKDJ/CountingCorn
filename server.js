require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const MONGO_URI = process.env.MONGO_URI || 'mongodb+srv://20240029666_db_user:CCDBProject1@cluster0.pp3hfky.mongodb.net/CCDB';

mongoose.connect(MONGO_URI)
  .then(() => {
    console.log('Connected to MongoDB (CCDB)');
    seedInitialData();
  })
  .catch(err => console.error('MongoDB Connection Error:', err));

const User = mongoose.model('User', new mongoose.Schema({
  name: { type: String, required: true },
  username: { type: String, unique: true, required: true },
  password: { type: String, required: true },
  contactNumber: { type: String, default: '' },
  role: { type: String, enum: ['Admin', 'Staff', 'Customer'], required: true }
}));

const CornType = mongoose.model('CornType', new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  unit: { type: String, default: 'kg' },
  currentPrice: { type: Number, required: true },
  img: { type: String, default: '🌽' },
  priceHistory: [{ previousPrice: Number, updatedPrice: Number, updatedAt: { type: Date, default: Date.now } }]
}));

const HarvestBatch = mongoose.model('HarvestBatch', new mongoose.Schema({
  batchCode: { type: String, required: true, unique: true },
  cornTypeId: { type: mongoose.Schema.Types.ObjectId, ref: 'CornType' },
  cornName: String,
  initialQty: Number,
  sellableQty: Number,
  spoiledQty: { type: Number, default: 0 },
  spoilagePercentage: { type: Number, default: 0 },
  harvestDate: { type: Date, default: Date.now }
}));

const SpoilageReason = mongoose.model('SpoilageReason', new mongoose.Schema({
  reason: { type: String, required: true, unique: true }
}));

const SpoilageLog = mongoose.model('SpoilageLog', new mongoose.Schema({
  batchId: { type: mongoose.Schema.Types.ObjectId, ref: 'HarvestBatch' },
  batchCode: String,
  cornName: String,
  qty: Number,
  reason: String,
  loggedAt: { type: Date, default: Date.now }
}));

const Order = mongoose.model('Order', new mongoose.Schema({
  orderId: String,
  receiptNumber: String,
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  customerName: String,
  contactNumber: { type: String, default: '' },
  driverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  driverName: { type: String, default: '' },
  items: [{ cornTypeId: String, name: String, qty: Number, price: Number, subtotal: Number }],
  totalAmount: Number,
  address: String,
  lat: Number,
  lng: Number,
  paymentStatus: { type: String, enum: ['Unpaid', 'Paid'], default: 'Unpaid' },
  status: { type: String, enum: ['Pending', 'Processing', 'In Transit', 'Completed', 'Cancelled'], default: 'Pending' },
  cancelReason: { type: String, default: '' },
  inventoryDeducted: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
}));

const salesReportSchema = new mongoose.Schema({
  periodType: { type: String, enum: ['Daily', 'Monthly'], required: true },
  periodKey: { type: String, required: true },
  totalOrders: { type: Number, default: 0 },
  completedOrders: { type: Number, default: 0 },
  cancelledOrders: { type: Number, default: 0 },
  totalKgSold: { type: Number, default: 0 },
  totalRevenue: { type: Number, default: 0 },
  generatedAt: { type: Date, default: Date.now }
});
salesReportSchema.index({ periodType: 1, periodKey: 1 }, { unique: true });
const SalesReport = mongoose.model('SalesReport', salesReportSchema);

const isValidId = id => Boolean(id && mongoose.Types.ObjectId.isValid(id));

function isValidDeliveryLocation(lat, lng) {
  const [nLat, nLng] = [Number(lat), Number(lng)];
  if (Number.isNaN(nLat) || Number.isNaN(nLng)) return false;
  if (nLat < 8.30 || nLat > 8.65 || nLng < 124.45 || nLng > 124.85) return false;
  return !(nLat > 8.505 && nLng > 124.56 && nLng < 124.73);
}

async function syncSalesReports() {
  const orders = await Order.find().lean();
  const buckets = { Daily: {}, Monthly: {} };

  for (const o of orders) {
    const dt = new Date(o.createdAt);
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    const orderKg = o.items.reduce((sum, i) => sum + (i.qty || 0), 0);

    for (const [type, key] of [['Daily', `${yyyy}-${mm}-${dd}`], ['Monthly', `${yyyy}-${mm}`]]) {
      const entry = (buckets[type][key] ||= { totalOrders: 0, completedOrders: 0, cancelledOrders: 0, totalKgSold: 0, totalRevenue: 0 });
      entry.totalOrders += 1;
      if (o.status === 'Completed') {
        entry.completedOrders += 1;
        entry.totalKgSold += orderKg;
        entry.totalRevenue += o.totalAmount;
      } else if (o.status === 'Cancelled') {
        entry.cancelledOrders += 1;
      }
    }
  }

  const ops = [];
  for (const periodType of ['Daily', 'Monthly']) {
    for (const [periodKey, stats] of Object.entries(buckets[periodType])) {
      ops.push({
        updateOne: {
          filter: { periodType, periodKey },
          update: { $set: { ...stats, generatedAt: new Date() } },
          upsert: true
        }
      });
    }
  }
  if (ops.length) await SalesReport.bulkWrite(ops);

  const [daily, monthly] = await Promise.all([
    SalesReport.find({ periodType: 'Daily' }).sort({ periodKey: -1 }).lean(),
    SalesReport.find({ periodType: 'Monthly' }).sort({ periodKey: -1 }).lean()
  ]);
  return { daily, monthly };
}

async function seedInitialData() {
  if (await User.countDocuments() === 0) {
    await User.insertMany([
      { name: 'Farm Owner', username: 'admin', password: '123', contactNumber: '09171234567', role: 'Admin' },
      { name: 'Warehouse & Delivery Staff', username: 'staff', password: '123', contactNumber: '09181234567', role: 'Staff' },
      { name: 'Kristina Abejay', username: 'customer', password: '123', contactNumber: '09191234567', role: 'Customer' }
    ]);
  }
  if (await CornType.countDocuments() === 0) {
    const [c1] = await CornType.insertMany([
      { name: 'Yellow Sweet Corn', currentPrice: 45, img: '🌽' },
      { name: 'White Glutinous Corn', currentPrice: 50, img: '🌾' }
    ]);
    await HarvestBatch.create({
      batchCode: 'BATCH-001',
      cornTypeId: c1._id,
      cornName: c1.name,
      initialQty: 500,
      sellableQty: 480,
      spoiledQty: 20,
      spoilagePercentage: 4.0
    });
  }
  if (await SpoilageReason.countDocuments() === 0) {
    await SpoilageReason.insertMany([
      { reason: 'Overripe / Mold' },
      { reason: 'Pest Damage' },
      { reason: 'Transport Damage' }
    ]);
  }
  await syncSalesReports();
}

async function createUserAccount({ name, username, password, contactNumber, role }) {
  if (!name?.trim() || !username?.trim() || !password || !contactNumber?.trim()) {
    throw { status: 400, message: 'All fields including contact number are required' };
  }
  if (await User.exists({ username: username.trim() })) {
    throw { status: 400, message: 'Username is already taken' };
  }
  return User.create({
    name: name.trim(),
    username: username.trim(),
    password,
    contactNumber: contactNumber.trim(),
    role
  });
}

app.post('/api/register', async (req, res) => {
  try {
    const user = await createUserAccount({ ...req.body, role: 'Customer' });
    res.json({ id: user._id, name: user.name, role: 'Customer', actualRole: 'Customer', contactNumber: user.contactNumber });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Could not create customer account' });
  }
});

app.post('/api/admin/users', async (req, res) => {
  try {
    if (req.body.creatorRole !== 'Admin') {
      return res.status(403).json({ error: 'Only Admin accounts can create Staff or Admin accounts' });
    }
    if (!['Admin', 'Staff'].includes(req.body.role)) {
      return res.status(400).json({ error: 'Invalid role selected' });
    }
    const user = await createUserAccount(req.body);
    res.json({ id: user._id, name: user.name, username: user.username, role: user.role, contactNumber: user.contactNumber });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Could not create internal account' });
  }
});

app.post('/api/login', async (req, res) => {
  const { username, password, role } = req.body;
  const user = await User.findOne({ username, password }).lean();
  if (!user) return res.status(401).json({ error: 'Invalid username or password' });

  const allowedLogins = { Admin: ['Admin', 'Staff'], Staff: ['Staff'], Customer: ['Customer'] };
  if (!allowedLogins[user.role]?.includes(role)) {
    return res.status(403).json({ error: `${user.role} accounts cannot log in as ${role}` });
  }

  res.json({ id: user._id, name: user.name, role, actualRole: user.role, contactNumber: user.contactNumber || '' });
});

app.get('/api/state', async (req, res) => {
  const { customerId, customerName } = req.query;
  const orderFilter = isValidId(customerId)
    ? { $or: [{ customerId }, ...(customerName ? [{ customerName }] : [])] }
    : customerName ? { customerName } : {};

  const [cornTypes, batches, reasons, spoilageLogs, orders, salesReports, internalUsers] = await Promise.all([
    CornType.find().lean(),
    HarvestBatch.find().sort({ harvestDate: -1 }).lean(),
    SpoilageReason.find().lean(),
    SpoilageLog.find().sort({ loggedAt: -1 }).lean(),
    Order.find(orderFilter).sort({ createdAt: -1 }).lean(),
    syncSalesReports(),
    User.find({ role: { $in: ['Admin', 'Staff'] } }).select('name username role contactNumber').lean()
  ]);

  const catalog = cornTypes.map(ct => ({
    ...ct,
    availableStock: batches.filter(b => b.cornName === ct.name).reduce((sum, b) => sum + b.sellableQty, 0)
  }));

  res.json({ catalog, batches, reasons, spoilageLogs, orders, salesReports, internalUsers });
});

app.get('/api/reports/sales', async (_, res) => res.json(await syncSalesReports()));

app.post('/api/corn-types', async (req, res) => {
  try {
    const { name, currentPrice, img } = req.body;
    res.json(await CornType.create({ name, currentPrice: Number(currentPrice), img: img || '🌽' }));
  } catch {
    res.status(400).json({ error: 'Corn type already exists or invalid data' });
  }
});

app.put('/api/corn-types/:id/price', async (req, res) => {
  const corn = await CornType.findById(req.params.id);
  if (!corn) return res.status(404).json({ error: 'Corn type not found' });

  const updatedPrice = Number(req.body.newPrice);
  corn.priceHistory.push({ previousPrice: corn.currentPrice, updatedPrice });
  corn.currentPrice = updatedPrice;
  res.json(await corn.save());
});

app.post('/api/batches', async (req, res) => {
  const [corn, count] = await Promise.all([
    CornType.findById(req.body.cornTypeId),
    HarvestBatch.countDocuments()
  ]);
  const initialQty = Number(req.body.initialQty);
  res.json(await HarvestBatch.create({
    batchCode: `BATCH-${String(count + 1).padStart(3, '0')}`,
    cornTypeId: corn._id,
    cornName: corn.name,
    initialQty,
    sellableQty: initialQty
  }));
});

app.post('/api/spoilage-reasons', async (req, res) => {
  try {
    res.json(await SpoilageReason.create({ reason: req.body.reason }));
  } catch {
    res.status(400).json({ error: 'Reason already exists' });
  }
});

app.post('/api/spoilage', async (req, res) => {
  const { batchId, qty, reason } = req.body;
  const batch = await HarvestBatch.findById(batchId);
  const lossQty = Number(qty);

  if (!batch || lossQty <= 0 || lossQty > batch.sellableQty) {
    return res.status(400).json({ error: 'Invalid batch or spoilage exceeds sellable stock' });
  }

  batch.sellableQty -= lossQty;
  batch.spoiledQty += lossQty;
  batch.spoilagePercentage = Number(((batch.spoiledQty / batch.initialQty) * 100).toFixed(2));
  await batch.save();
  await SpoilageLog.create({ batchId: batch._id, batchCode: batch.batchCode, cornName: batch.cornName, qty: lossQty, reason });

  res.json(batch);
});

app.post('/api/orders', async (req, res) => {
  const { customerId, customerName, contactNumber, items, address, lat, lng } = req.body;

  if (!contactNumber?.trim()) return res.status(400).json({ error: 'Customer contact number is required' });
  if (!address?.trim()) return res.status(400).json({ error: 'Delivery address landmark is required' });
  if (!isValidDeliveryLocation(lat, lng)) {
    return res.status(400).json({ error: 'Invalid delivery location. Pin must be on land within our service area (not in the ocean/bay).' });
  }

  const cornDocs = await CornType.find({ _id: { $in: items.map(i => i.cornTypeId) } }).lean();
  const cornMap = Object.fromEntries(cornDocs.map(c => [String(c._id), c]));

  let totalAmount = 0;
  const verifiedItems = [];
  for (const item of items) {
    const corn = cornMap[String(item.cornTypeId)];
    const qty = Number(item.qty);
    if (!corn || qty <= 0) continue;
    const subtotal = corn.currentPrice * qty;
    totalAmount += subtotal;
    verifiedItems.push({ cornTypeId: corn._id, name: corn.name, qty, price: corn.currentPrice, subtotal });
  }

  if (!verifiedItems.length) return res.status(400).json({ error: 'Please select at least 1 kg of corn' });

  const orderCount = await Order.countDocuments();
  const newOrder = await Order.create({
    orderId: `ORD-${1001 + orderCount}`,
    receiptNumber: `RCPT-${Date.now().toString().slice(-6)}`,
    customerId: isValidId(customerId) ? customerId : null,
    customerName,
    contactNumber: contactNumber.trim(),
    items: verifiedItems,
    totalAmount,
    address: address.trim(),
    lat: Number(lat),
    lng: Number(lng)
  });

  await syncSalesReports();
  res.json(newOrder);
});

app.put('/api/orders/:id/claim', async (req, res) => {
  const { driverId, driverName } = req.body;
  if (!isValidId(driverId) || !driverName?.trim()) {
    return res.status(400).json({ error: 'Valid driver information is required' });
  }

  const driver = await User.findById(driverId).lean();
  if (!driver || driver.role !== 'Staff') {
    return res.status(403).json({ error: 'Only delivery Staff accounts can claim orders for delivery.' });
  }

  const claimedOrder = await Order.findOneAndUpdate(
    { _id: req.params.id, status: 'Processing', driverId: null },
    { $set: { driverId, driverName: driverName.trim() } },
    { new: true }
  );

  if (!claimedOrder) {
    return res.status(409).json({ error: 'This order was already claimed by another driver or is no longer available.' });
  }
  res.json(claimedOrder);
});

app.put('/api/orders/:id/status', async (req, res) => {
  const { status, cancelReason, driverId, actorRole } = req.body;
  const order = await Order.findById(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  if (actorRole === 'Staff' && ['In Transit', 'Completed'].includes(status) && String(order.driverId) !== String(driverId)) {
    return res.status(403).json({ error: 'You must claim this order before updating its delivery status.' });
  }

  if (status === 'Cancelled') {
    if (order.status !== 'Pending') {
      return res.status(400).json({ error: 'Order can no longer be cancelled after Admin confirmation.' });
    }
    if (order.inventoryDeducted) {
      for (const item of order.items) {
        await HarvestBatch.findOneAndUpdate(
          { cornName: item.name },
          { $inc: { sellableQty: item.qty } },
          { sort: { harvestDate: -1 } }
        );
      }
      order.inventoryDeducted = false;
    }
    order.cancelReason = cancelReason || 'Cancelled by customer';
  }

  if (['Processing', 'Completed'].includes(status) && !order.inventoryDeducted) {
    for (const item of order.items) {
      let remaining = item.qty;
      const batches = await HarvestBatch.find({ cornName: item.name, sellableQty: { $gt: 0 } }).sort({ harvestDate: 1 });
      for (const batch of batches) {
        if (remaining <= 0) break;
        const deduct = Math.min(batch.sellableQty, remaining);
        batch.sellableQty -= deduct;
        remaining -= deduct;
        await batch.save();
      }
    }
    order.inventoryDeducted = true;
  }

  if (status === 'Completed') order.paymentStatus = 'Paid';
  order.status = status;

  await order.save();
  await syncSalesReports();
  res.json(order);
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
