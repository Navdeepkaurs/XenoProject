const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

// Dashboard overview metrics
router.get('/overview', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    
    // Get basic counts
    const [totalCustomers, totalOrders, totalProducts, revenueData] = await Promise.all([
      prisma.customer.count({ where: { tenantId } }),
      prisma.order.count({ where: { tenantId } }),
      prisma.product.count({ where: { tenantId } }),
      prisma.order.aggregate({
        where: { tenantId },
        _sum: { totalPrice: true },
        _avg: { totalPrice: true }
      })
    ]);

    // Get recent activity (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [recentOrders, recentCustomers] = await Promise.all([
      prisma.order.count({
        where: {
          tenantId,
          orderDate: { gte: thirtyDaysAgo }
        }
      }),
      prisma.customer.count({
        where: {
          tenantId,
          createdAt: { gte: thirtyDaysAgo }
        }
      })
    ]);

    res.json({
      totalCustomers,
      totalOrders,
      totalProducts,
      totalRevenue: revenueData._sum.totalPrice || 0,
      averageOrderValue: revenueData._avg.totalPrice || 0,
      recentActivity: {
        ordersLast30Days: recentOrders,
        newCustomersLast30Days: recentCustomers
      }
    });
  } catch (error) {
    console.error('Overview analytics error:', error);
    res.status(500).json({ error: 'Failed to fetch overview data' });
  }
});

// Orders by date with filtering
router.get('/orders-by-date', authenticateToken, async (req, res) => {
  try {
    const { startDate, endDate, groupBy = 'day' } = req.query;
    const tenantId = req.user.tenantId;
    
    let whereClause = { tenantId };
    
    // Apply date filtering
    if (startDate || endDate) {
      whereClause.orderDate = {};
      if (startDate) whereClause.orderDate.gte = new Date(startDate);
      if (endDate) whereClause.orderDate.lte = new Date(endDate);
    }
    
    const orders = await prisma.order.findMany({
      where: whereClause,
      select: {
        orderDate: true,
        totalPrice: true
      },
      orderBy: { orderDate: 'asc' }
    });
    
    // Group orders by date
    const groupedData = {};
    
    orders.forEach(order => {
      let dateKey;
      const date = new Date(order.orderDate);
      
      switch (groupBy) {
        case 'month':
          dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
          break;
        case 'week':
          const weekStart = new Date(date);
          weekStart.setDate(date.getDate() - date.getDay());
          dateKey = weekStart.toISOString().split('T')[0];
          break;
        default: // day
          dateKey = date.toISOString().split('T')[0];
      }
      
      if (!groupedData[dateKey]) {
        groupedData[dateKey] = {
          date: dateKey,
          orders: 0,
          revenue: 0
        };
      }
      
      groupedData[dateKey].orders += 1;
      groupedData[dateKey].revenue += order.totalPrice;
    });
    
    const result = Object.values(groupedData).sort((a, b) => a.date.localeCompare(b.date));
    res.json(result);
  } catch (error) {
    console.error('Orders by date error:', error);
    res.status(500).json({ error: 'Failed to fetch orders by date' });
  }
});

// Top customers by spend
router.get('/top-customers', authenticateToken, async (req, res) => {
  try {
    const { limit = 5 } = req.query;
    const tenantId = req.user.tenantId;
    
    const topCustomers = await prisma.customer.findMany({
      where: { tenantId },
      orderBy: { totalSpent: 'desc' },
      take: parseInt(limit),
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        totalSpent: true,
        ordersCount: true,
        lastOrderDate: true
      }
    });
    
    res.json(topCustomers);
  } catch (error) {
    console.error('Top customers error:', error);
    res.status(500).json({ error: 'Failed to fetch top customers' });
  }
});

// Revenue trends
router.get('/revenue-trends', authenticateToken, async (req, res) => {
  try {
    const { period = '7d' } = req.query;
    const tenantId = req.user.tenantId;
    
    let startDate = new Date();
    switch (period) {
      case '24h':
        startDate.setHours(startDate.getHours() - 24);
        break;
      case '7d':
        startDate.setDate(startDate.getDate() - 7);
        break;
      case '30d':
        startDate.setDate(startDate.getDate() - 30);
        break;
      case '90d':
        startDate.setDate(startDate.getDate() - 90);
        break;
      default:
        startDate.setDate(startDate.getDate() - 7);
    }
    
    const orders = await prisma.order.findMany({
      where: {
        tenantId,
        orderDate: { gte: startDate }
      },
      select: {
        orderDate: true,
        totalPrice: true
      },
      orderBy: { orderDate: 'asc' }
    });
    
    // Calculate daily revenue
    const dailyRevenue = {};
    orders.forEach(order => {
      const dateKey = order.orderDate.toISOString().split('T')[0];
      if (!dailyRevenue[dateKey]) {
        dailyRevenue[dateKey] = 0;
      }
      dailyRevenue[dateKey] += order.totalPrice;
    });
    
    const trends = Object.entries(dailyRevenue).map(([date, revenue]) => ({
      date,
      revenue
    }));
    
    res.json(trends);
  } catch (error) {
    console.error('Revenue trends error:', error);
    res.status(500).json({ error: 'Failed to fetch revenue trends' });
  }
});

// Product performance
router.get('/product-performance', authenticateToken, async (req, res) => {
  try {
    const { limit = 10 } = req.query;
    const tenantId = req.user.tenantId;
    
    const productPerformance = await prisma.orderItem.groupBy({
      by: ['productId'],
      where: {
        order: { tenantId }
      },
      _sum: {
        quantity: true,
        price: true
      },
      _count: {
        id: true
      },
      orderBy: {
        _sum: {
          quantity: 'desc'
        }
      },
      take: parseInt(limit)
    });
    
    // Get product details
    const productIds = productPerformance.map(p => p.productId);
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, title: true, vendor: true }
    });
    
    const productMap = products.reduce((acc, product) => {
      acc[product.id] = product;
      return acc;
    }, {});
    
    const result = productPerformance.map(perf => ({
      product: productMap[perf.productId],
      quantitySold: perf._sum.quantity,
      revenue: perf._sum.price,
      orderCount: perf._count.id
    }));
    
    res.json(result);
  } catch (error) {
    console.error('Product performance error:', error);
    res.status(500).json({ error: 'Failed to fetch product performance' });
  }
});

// Customer segments
router.get('/customer-segments', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    
    const segments = await prisma.$queryRaw`
      SELECT 
        CASE 
          WHEN "totalSpent" = 0 THEN 'No Purchase'
          WHEN "totalSpent" < 100 THEN 'Low Value'
          WHEN "totalSpent" < 500 THEN 'Medium Value'
          ELSE 'High Value'
        END as segment,
        COUNT(*)::integer as count,
        AVG("totalSpent")::float as avgSpent
      FROM "customers" 
      WHERE "tenantId" = ${tenantId}
      GROUP BY segment
      ORDER BY avgSpent DESC
    `;
    
    res.json(segments);
  } catch (error) {
    console.error('Customer segments error:', error);
    res.status(500).json({ error: 'Failed to fetch customer segments' });
  }
});

// Order status distribution
router.get('/order-status', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    
    const statusDistribution = await prisma.order.groupBy({
      by: ['financialStatus', 'fulfillmentStatus'],
      where: { tenantId },
      _count: { id: true },
      _sum: { totalPrice: true }
    });
    
    res.json(statusDistribution);
  } catch (error) {
    console.error('Order status error:', error);
    res.status(500).json({ error: 'Failed to fetch order status distribution' });
  }
});

module.exports = router;