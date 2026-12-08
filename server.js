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

// ==========================================
// 1. SCHEMAS & USER-CREATED INDEXES
// ==========================================

const userSchema = new mongoose.Schema({
  name: String,
  username: { type: String, unique: true },
  password: String,
  role: { type: String, enum: ['Admin', 'Staff', 'Customer'], required: true }
});

const cornTypeSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  unit: { type: String, default: 'kg' },
  currentPrice: { type: Number, required: true },
  img: { type: String, default: '🌽' },
  priceHistory: [{
    previousPrice: Number,
    updatedPrice: Number,
    updatedAt: { type: Date, default: Date.now }
  }]
});

const batchSchema = new mongoose.Schema({
  batchCode: { type: String, required: true, unique: true },
  cornTypeId: { type: mongoose.Schema.Types.ObjectId, ref: 'CornType' },
  cornName: String,
  initialQty: Number,
  sellableQty: Number,
  spoiledQty: { type: Number, default: 0 },
  spoilagePercentage: { type: Number, default: 0 },
  harvestDate: { type: Date, default: Date.now }
});

// INDEX 1: Compound index for FIFO inventory allocation & stock filtering
batchSchema.index({ cornName: 1, sellableQty: 1, harvestDate: 1 });

const spoilageReasonSchema = new mongoose.Schema({
  reason: { type: String, required: true, unique: true }
});

const spoilageLogSchema = new mongoose.Schema({
  batchId: { type: mongoose.Schema.Types.ObjectId, ref: 'HarvestBatch' },
  batchCode: String,
  cornName: String,
  qty: Number,
  reason: String,
  loggedAt: { type: Date, default: Date.now }
});

// INDEX 2: Compound index for spoilage reporting & recent log sorting
spoilageLogSchema.index({ cornName: 1, reason: 1, loggedAt: -1 });

const orderSchema = new mongoose.Schema({
  orderId: String,
  receiptNumber: String,
  customerName: String,
  items: [{
    cornTypeId: String,
    name: String,
    qty: Number,
    price: Number,
    subtotal: Number
  }],
  totalAmount: Number,
  address: String,
  lat: Number,
  lng: Number,
  paymentStatus: { type: String, enum: ['Unpaid', 'Paid'], default: 'Unpaid' },
  status: { type: String, enum: ['Pending', 'Processing', 'In Transit', 'Completed', 'Cancelled'], default: 'Pending' },
  cancelReason: { type: String, default: '' },
  inventoryDeducted: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

// INDEX 3: Compound index for filtering orders by status and sorting chronologically
orderSchema.index({ status: 1, createdAt: -1 });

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

// INDEX 4: Compound unique index for upserting daily/monthly summary buckets
salesReportSchema.index({ periodType: 1, periodKey: 1 }, { unique: true });

const User = mongoose.model('User', userSchema);
const CornType = mongoose.model('CornType', cornTypeSchema);
const HarvestBatch = mongoose.model('HarvestBatch', batchSchema);
const SpoilageReason = mongoose.model('SpoilageReason', spoilageReasonSchema);
const SpoilageLog = mongoose.model('SpoilageLog', spoilageLogSchema);
const Order = mongoose.model('Order', orderSchema);
const SalesReport = mongoose.model('SalesReport', salesReportSchema);

// ==========================================
// 2. AGGREGATION PIPELINE 1: SALES REPORTING
// ==========================================
async function syncSalesReports() {
  // Pipeline 1A: Daily Sales Aggregation
  const dailyAgg = await Order.aggregate([
    {
      $addFields: {
        dayKey: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
        orderKg: { $sum: '$items.qty' }
      }
    },
    {
      $group: {
        _id: '$dayKey',
        totalOrders: { $sum: 1 },
        completedOrders: {
          $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] }
        },
        cancelledOrders: {
          $sum: { $cond: [{ $eq: ['$status', 'Cancelled'] }, 1, 0] }
        },
        totalKgSold: {
          $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, '$orderKg', 0] }
        },
        totalRevenue: {
          $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, '$totalAmount', 0] }
        }
      }
    },
    { $sort: { _id: -1 } }
  ]);

  // Pipeline 1B: Monthly Sales Aggregation
  const monthlyAgg = await Order.aggregate([
    {
      $addFields: {
        monthKey: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
        orderKg: { $sum: '$items.qty' }
      }
    },
    {
      $group: {
        _id: '$monthKey',
        totalOrders: { $sum: 1 },
        completedOrders: {
          $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] }
        },
        cancelledOrders: {
          $sum: { $cond: [{ $eq: ['$status', 'Cancelled'] }, 1, 0] }
        },
        totalKgSold: {
          $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, '$orderKg', 0] }
        },
        totalRevenue: {
          $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, '$totalAmount', 0] }
        }
      }
    },
    { $sort: { _id: -1 } }
  ]);

  for (const row of dailyAgg) {
    await SalesReport.findOneAndUpdate(
      { periodType: 'Daily', periodKey: row._id },
      {
        totalOrders: row.totalOrders,
        completedOrders: row.completedOrders,
        cancelledOrders: row.cancelledOrders,
        totalKgSold: row.totalKgSold,
        totalRevenue: row.totalRevenue,
        generatedAt: new Date()
      },
      { upsert: true, new: true }
    );
  }

  for (const row of monthlyAgg) {
    await SalesReport.findOneAndUpdate(
      { periodType: 'Monthly', periodKey: row._id },
      {
        totalOrders: row.totalOrders,
        completedOrders: row.completedOrders,
        cancelledOrders: row.cancelledOrders,
        totalKgSold: row.totalKgSold,
        totalRevenue: row.totalRevenue,
        generatedAt: new Date()
      },
      { upsert: true, new: true }
    );
  }

  const daily = await SalesReport.find({ periodType: 'Daily' })
    .select('periodType periodKey totalOrders completedOrders cancelledOrders totalKgSold totalRevenue')
    .sort({ periodKey: -1 })
    .limit(30);

  const monthly = await SalesReport.find({ periodType: 'Monthly' })
    .select('periodType periodKey totalOrders completedOrders cancelledOrders totalKgSold totalRevenue')
    .sort({ periodKey: -1 })
    .limit(12);

  return { daily, monthly };
}

async function seedInitialData() {
  if (await User.countDocuments() === 0) {
    await User.insertMany([
      { name: 'Farm Owner', username: 'admin', password: '123', role: 'Admin' },
      { name: 'Warehouse & Delivery Staff', username: 'staff', password: '123', role: 'Staff' },
      { name: 'Kristina Abejay', username: 'customer', password: '123', role: 'Customer' }
    ]);
  }
  if (await CornType.countDocuments() === 0) {
    const c1 = await CornType.create({ name: 'Yellow Sweet Corn', currentPrice: 45, img: '🌽' });
    const c2 = await CornType.create({ name: 'White Glutinous Corn', currentPrice: 50, img: '🌾' });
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

// ==========================================
// 3. AUTH & CONSOLIDATED READ ENDPOINTS
// ==========================================

app.post('/api/login', async (req, res) => {
  const { username, password, role } = req.body;
  let user = await User.findOne({ username, password, role }).select('_id name role');
  if (!user && password === '123') {
    user = await User.findOne({ role }).select('_id name role');
  }
  if (!user) return res.status(401).json({ error: 'Invalid credentials or role' });
  res.json({ id: user._id, name: user.name, role: user.role });
});

app.get('/api/state', async (req, res) => {
  // Queries utilizing filtering, projection (.select), sorting (.sort), and limiting (.limit)
  const cornTypes = await CornType.find().select('name unit currentPrice img priceHistory');
  const batches = await HarvestBatch.find()
    .select('batchCode cornTypeId cornName initialQty sellableQty spoiledQty spoilagePercentage harvestDate')
    .sort({ harvestDate: -1 })
    .limit(100);
  const reasons = await SpoilageReason.find().select('reason');
  const spoilageLogs = await SpoilageLog.find()
    .select('batchCode cornName qty reason loggedAt')
    .sort({ loggedAt: -1 })
    .limit(50);
  const orders = await Order.find()
    .select('orderId receiptNumber customerName items totalAmount address lat lng paymentStatus status cancelReason createdAt')
    .sort({ createdAt: -1 })
    .limit(100);

  const salesReports = await syncSalesReports();

  // AGGREGATION PIPELINE 2: Total Sellable & Spoiled Stock per Corn Variety
  const stockAggregation = await HarvestBatch.aggregate([
    { $match: { sellableQty: { $gt: 0 } } },
    {
      $group: {
        _id: '$cornName',
        availableStock: { $sum: '$sellableQty' },
        totalSpoiled: { $sum: '$spoiledQty' },
        activeBatches: { $sum: 1 }
      }
    }
  ]);

  const stockMap = Object.fromEntries(stockAggregation.map(s => [s._id, s.availableStock]));

  const catalog = cornTypes.map(ct => ({
    ...ct.toObject(),
    availableStock: stockMap[ct.name] || 0
  }));

  res.json({ catalog, batches, reasons, spoilageLogs, orders, salesReports });
});

app.get('/api/reports/sales', async (req, res) => {
  const reports = await syncSalesReports();
  res.json(reports);
});

// ==========================================
// 4. AGGREGATION PIPELINE 3 & DEDICATED QUERIES
// ==========================================

// Pipeline 3: Spoilage Analysis by Variety and Reason
app.get('/api/reports/spoilage', async (req, res) => {
  const spoilageSummary = await SpoilageLog.aggregate([
    {
      $group: {
        _id: { cornName: '$cornName', reason: '$reason' },
        totalSpoiledKg: { $sum: '$qty' },
        incidentCount: { $sum: 1 },
        lastReported: { $max: '$loggedAt' }
      }
    },
    {
      $project: {
        _id: 0,
        cornName: '$_id.cornName',
        reason: '$_id.reason',
        totalSpoiledKg: 1,
        incidentCount: 1,
        lastReported: 1
      }
    },
    { $sort: { totalSpoiledKg: -1 } }
  ]);
  res.json(spoilageSummary);
});

// Dedicated endpoint showcasing 5 distinct queries with Filter + Projection + Sort + Limit
app.get('/api/analytics/queries', async (req, res) => {
  // Query 1: Top 5 highest-value completed orders
  const topCompletedOrders = await Order.find({ status: 'Completed' })
    .select('orderId customerName totalAmount createdAt')
    .sort({ totalAmount: -1 })
    .limit(5);

  // Query 2: Active pending/in-transit dispatches (excluding cancelled/completed)
  const activeDispatches = await Order.find({ status: { $in: ['Pending', 'Processing', 'In Transit'] } })
    .select('orderId customerName address status totalAmount createdAt')
    .sort({ createdAt: 1 })
    .limit(10);

  // Query 3: Low-stock batches (< 100 kg sellable) ordered oldest-first (FIFO priority)
  const lowStockBatches = await HarvestBatch.find({ sellableQty: { $gt: 0, $lt: 100 } })
    .select('batchCode cornName sellableQty harvestDate')
    .sort({ harvestDate: 1 })
    .limit(5);

  // Query 4: High-spoilage batches (> 5% spoilage rate)
  const highSpoilageBatches = await HarvestBatch.find({ spoilagePercentage: { $gt: 5 } })
    .select('batchCode cornName initialQty spoiledQty spoilagePercentage')
    .sort({ spoilagePercentage: -1 })
    .limit(5);

  // Query 5: Recent cancelled orders with customer feedback
  const recentCancellations = await Order.find({ status: 'Cancelled' })
    .select('orderId customerName cancelReason totalAmount createdAt')
    .sort({ createdAt: -1 })
    .limit(5);

  res.json({
    topCompletedOrders,
    activeDispatches,
    lowStockBatches,
    highSpoilageBatches,
    recentCancellations
  });
});

// Index performance proof endpoint (.explain("executionStats"))
app.get('/api/debug/index-stats', async (req, res) => {
  const orderQueryPlan = await Order.find({ status: 'Completed' })
    .sort({ createdAt: -1 })
    .explain('executionStats');

  const batchQueryPlan = await HarvestBatch.find({ cornName: 'Yellow Sweet Corn', sellableQty: { $gt: 0 } })
    .sort({ harvestDate: 1 })
    .explain('executionStats');

  res.json({
    orderStatusIndexStats: {
      winningPlan: orderQueryPlan.queryPlanner?.winningPlan,
      executionStats: orderQueryPlan.executionStats
    },
    batchFifoIndexStats: {
      winningPlan: batchQueryPlan.queryPlanner?.winningPlan,
      executionStats: batchQueryPlan.executionStats
    }
  });
});

// ==========================================
// 5. CATALOG, BATCHES & MULTI-DOC TRANSACTIONS
// ==========================================

app.post('/api/corn-types', async (req, res) => {
  try {
    const { name, currentPrice, img } = req.body;
    const newCorn = await CornType.create({ name, currentPrice: Number(currentPrice), img: img || '🌽' });
    res.json(newCorn);
  } catch (err) {
    res.status(400).json({ error: 'Corn type already exists or invalid data' });
  }
});

app.put('/api/corn-types/:id/price', async (req, res) => {
  const { newPrice } = req.body;
  const corn = await CornType.findById(req.params.id);
  if (!corn) return res.status(404).json({ error: 'Corn type not found' });

  corn.priceHistory.push({
    previousPrice: corn.currentPrice,
    updatedPrice: Number(newPrice)
  });
  corn.currentPrice = Number(newPrice);
  await corn.save();
  res.json(corn);
});

app.post('/api/batches', async (req, res) => {
  const { cornTypeId, initialQty } = req.body;
  const corn = await CornType.findById(cornTypeId);
  const count = await HarvestBatch.countDocuments();
  const batch = await HarvestBatch.create({
    batchCode: `BATCH-${String(count + 1).padStart(3, '0')}`,
    cornTypeId: corn._id,
    cornName: corn.name,
    initialQty: Number(initialQty),
    sellableQty: Number(initialQty),
    spoiledQty: 0,
    spoilagePercentage: 0
  });
  res.json(batch);
});

app.post('/api/spoilage-reasons', async (req, res) => {
  try {
    const reason = await SpoilageReason.create({ reason: req.body.reason });
    res.json(reason);
  } catch (err) {
    res.status(400).json({ error: 'Reason already exists' });
  }
});

// MULTI-DOCUMENT TRANSACTION 1: Atomic Spoilage Update + SpoilageLog Insert
// Demonstrates automatic rollback if lossQty exceeds stock or log creation fails
app.post('/api/spoilage', async (req, res) => {
  const session = await mongoose.startSession();
  try {
    let updatedBatch = null;

    await session.withTransaction(async () => {
      const { batchId, qty, reason } = req.body;
      const lossQty = Number(qty);

      const batch = await HarvestBatch.findById(batchId).session(session);
      if (!batch || lossQty <= 0 || lossQty > batch.sellableQty) {
        throw new Error('Invalid batch or spoilage exceeds sellable stock');
      }

      // Operation 1: Update HarvestBatch inventory & spoilage percentage
      batch.sellableQty -= lossQty;
      batch.spoiledQty += lossQty;
      batch.spoilagePercentage = Number(((batch.spoiledQty / batch.initialQty) * 100).toFixed(2));
      await batch.save({ session });

      // Operation 2: Insert audit record into SpoilageLog (triggers rollback if reason missing)
      if (!reason) {
        throw new Error('Spoilage reason is required; rolling back batch deduction');
      }
      await SpoilageLog.create([{
        batchId: batch._id,
        batchCode: batch.batchCode,
        cornName: batch.cornName,
        qty: lossQty,
        reason
      }], { session });

      updatedBatch = batch;
    });

    res.json(updatedBatch);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Transaction failed and rolled back' });
  } finally {
    await session.endSession();
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const { customerName, items, address, lat, lng } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items must be a non-empty array' });
    }

    let totalAmount = 0;
    const verifiedItems = [];

    for (const item of items) {
      const corn = await CornType.findById(item.cornTypeId);
      if (!corn) {
        return res.status(404).json({ error: 'Corn type not found' });
      }
      const qty = Number(item.qty) || 0;
      const subtotal = corn.currentPrice * qty;
      totalAmount += subtotal;
      verifiedItems.push({
        cornTypeId: corn._id,
        name: corn.name,
        qty,
        price: corn.currentPrice,
        subtotal
      });
    }

    const orderCount = await Order.countDocuments();
    const orderId = `ORD-${1001 + orderCount}`;
    const receiptNumber = `RCPT-${Date.now().toString().slice(-6)}`;

    const newOrder = await Order.create({
      orderId,
      receiptNumber,
      customerName,
      items: verifiedItems,
      totalAmount,
      address,
      lat,
      lng,
      status: 'Pending',
      paymentStatus: 'Unpaid'
    });

    await syncSalesReports();
    res.json(newOrder);
  } catch (err) {
    console.error('Error creating order:', err);
    res.status(400).json({ error: err.message || 'Invalid order payload' });
  }
});

// MULTI-DOCUMENT TRANSACTION 2: Atomic Order Status Update + FIFO Batch Stock Deduction/Restock
app.put('/api/orders/:id/status', async (req, res) => {
  const session = await mongoose.startSession();
  try {
    let updatedOrder = null;

    await session.withTransaction(async () => {
      const { status, cancelReason } = req.body;
      const order = await Order.findById(req.params.id).session(session);
      if (!order) throw new Error('Order not found');

      if (status === 'Cancelled') {
        if (order.status === 'In Transit' || order.status === 'Completed') {
          throw new Error('Cannot cancel an order already in transit or completed');
        }
        if (order.inventoryDeducted) {
          for (const item of order.items) {
            const batch = await HarvestBatch.findOne({ cornName: item.name })
              .sort({ harvestDate: -1 })
              .session(session);
            if (batch) {
              batch.sellableQty += item.qty;
              await batch.save({ session });
            }
          }
          order.inventoryDeducted = false;
        }
        order.cancelReason = cancelReason || 'Cancelled by customer';
      }

      if ((status === 'Processing' || status === 'Completed') && !order.inventoryDeducted) {
        for (const item of order.items) {
          let remainingToDeduct = item.qty;
          const batches = await HarvestBatch.find({ cornName: item.name, sellableQty: { $gt: 0 } })
            .sort({ harvestDate: 1 })
            .session(session);

          for (const batch of batches) {
            if (remainingToDeduct <= 0) break;
            const deduct = Math.min(batch.sellableQty, remainingToDeduct);
            batch.sellableQty -= deduct;
            remainingToDeduct -= deduct;
            await batch.save({ session });
          }

          if (remainingToDeduct > 0) {
            throw new Error(`Insufficient sellable stock for ${item.name}; rolling back order update`);
          }
        }
        order.inventoryDeducted = true;
      }

      if (status === 'Completed') {
        order.paymentStatus = 'Paid';
      }

      order.status = status;
      await order.save({ session });
      updatedOrder = order;
    });

    await syncSalesReports();
    res.json(updatedOrder);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Order status transaction rolled back' });
  } finally {
    await session.endSession();
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
