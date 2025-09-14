const express = require('express');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');

const router = express.Router();
const prisma = new PrismaClient();

// Webhook verification middleware
const verifyWebhook = (req, res, next) => {
  const hmac = req.get('X-Shopify-Hmac-Sha256');
  const body = JSON.stringify(req.body);
  const hash = crypto
    .createHmac('sha256', process.env.SHOPIFY_WEBHOOK_SECRET)
    .update(body, 'utf8')
    .digest('base64');

  if (hash !== hmac) {
    return res.status(401).send('Unauthorized');
  }

  next();
};

// Helper function to find tenant by shopify domain
const findTenantByDomain = async (shopDomain) => {
  const domain = shopDomain.replace('.myshopify.com', '') + '.myshopify.com';
  return await prisma.tenant.findFirst({
    where: { shopifyDomain: domain }
  });
};

// Order created webhook
router.post('/orders/create', express.raw({ type: 'application/json' }), verifyWebhook, async (req, res) => {
  try {
    const order = JSON.parse(req.body);
    const tenant = await findTenantByDomain(req.get('X-Shopify-Shop-Domain'));
    
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    await prisma.order.upsert({
      where: {
        shopifyId_tenantId: {
          shopifyId: order.id.toString(),
          tenantId: tenant.id
        }
      },
      update: {
        orderNumber: order.order_number?.toString(),
        customerShopifyId: order.customer?.id?.toString(),
        totalPrice: parseFloat(order.total_price || 0),
        subtotalPrice: parseFloat(order.subtotal_price || 0),
        totalTax: parseFloat(order.total_tax || 0),
        currency: order.currency || 'USD',
        financialStatus: order.financial_status,
        fulfillmentStatus: order.fulfillment_status,
        orderDate: new Date(order.created_at),
        processedAt: order.processed_at ? new Date(order.processed_at) : null,
        updatedAt: new Date()
      },
      create: {
        shopifyId: order.id.toString(),
        tenantId: tenant.id,
        orderNumber: order.order_number?.toString(),
        customerShopifyId: order.customer?.id?.toString(),
        totalPrice: parseFloat(order.total_price || 0),
        subtotalPrice: parseFloat(order.subtotal_price || 0),
        totalTax: parseFloat(order.total_tax || 0),
        currency: order.currency || 'USD',
        financialStatus: order.financial_status,
        fulfillmentStatus: order.fulfillment_status,
        orderDate: new Date(order.created_at),
        processedAt: order.processed_at ? new Date(order.processed_at) : null
      }
    });

    // Log event
    await prisma.event.create({
      data: {
        tenantId: tenant.id,
        customerId: order.customer?.id?.toString(),
        eventType: 'order_created',
        eventData: order
      }
    });

    res.status(200).json({ message: 'Order webhook processed' });
  } catch (error) {
    console.error('Order create webhook error:', error);
    res.status(500).json({ error: 'Failed to process order webhook' });
  }
});

// Customer created webhook
router.post('/customers/create', express.raw({ type: 'application/json' }), verifyWebhook, async (req, res) => {
  try {
    const customer = JSON.parse(req.body);
    const tenant = await findTenantByDomain(req.get('X-Shopify-Shop-Domain'));
    
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    await prisma.customer.upsert({
      where: {
        shopifyId_tenantId: {
          shopifyId: customer.id.toString(),
          tenantId: tenant.id
        }
      },
      update: {
        email: customer.email,
        firstName: customer.first_name,
        lastName: customer.last_name,
        phone: customer.phone,
        totalSpent: parseFloat(customer.total_spent || 0),
        ordersCount: customer.orders_count || 0,
        customerSince: customer.created_at ? new Date(customer.created_at) : null,
        updatedAt: new Date()
      },
      create: {
        shopifyId: customer.id.toString(),
        tenantId: tenant.id,
        email: customer.email,
        firstName: customer.first_name,
        lastName: customer.last_name,
        phone: customer.phone,
        totalSpent: parseFloat(customer.total_spent || 0),
        ordersCount: customer.orders_count || 0,
        customerSince: customer.created_at ? new Date(customer.created_at) : null
      }
    });

    // Log event
    await prisma.event.create({
      data: {
        tenantId: tenant.id,
        customerId: customer.id.toString(),
        eventType: 'customer_created',
        eventData: customer
      }
    });

    res.status(200).json({ message: 'Customer webhook processed' });
  } catch (error) {
    console.error('Customer create webhook error:', error);
    res.status(500).json({ error: 'Failed to process customer webhook' });
  }
});

// Cart abandoned webhook (bonus feature)
router.post('/checkouts/create', express.raw({ type: 'application/json' }), verifyWebhook, async (req, res) => {
  try {
    const checkout = JSON.parse(req.body);
    const tenant = await findTenantByDomain(req.get('X-Shopify-Shop-Domain'));
    
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    // Log cart abandoned event
    await prisma.event.create({
      data: {
        tenantId: tenant.id,
        customerId: checkout.customer?.id?.toString(),
        eventType: 'checkout_started',
        eventData: {
          checkoutId: checkout.id,
          totalPrice: checkout.total_price,
          currency: checkout.currency,
          itemCount: checkout.line_items?.length || 0
        }
      }
    });

    res.status(200).json({ message: 'Checkout webhook processed' });
  } catch (error) {
    console.error('Checkout webhook error:', error);
    res.status(500).json({ error: 'Failed to process checkout webhook' });
  }
});

// Generic webhook for testing
router.post('/test', express.json(), (req, res) => {
  console.log('Test webhook received:', req.body);
  res.status(200).json({ message: 'Test webhook received', data: req.body });
});

module.exports = router;