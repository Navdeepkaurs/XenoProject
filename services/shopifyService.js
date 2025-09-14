const axios = require('axios');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

class ShopifyService {
  constructor(tenant) {
    this.tenant = tenant;
    this.baseURL = `https://${tenant.shopifyDomain}/admin/api/2023-10/`;
    this.headers = {
      'X-Shopify-Access-Token': tenant.shopifyAccessToken,
      'Content-Type': 'application/json'
    };
  }

  async makeRequest(endpoint, options = {}) {
    try {
      const response = await axios({
        url: `${this.baseURL}${endpoint}`,
        headers: this.headers,
        timeout: 30000,
        ...options
      });
      return response.data;
    } catch (error) {
      if (error.response?.status === 429) {
        // Rate limit handling
        const retryAfter = error.response.headers['retry-after'] || 2;
        console.log(`Rate limited, waiting ${retryAfter} seconds...`);
        await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
        return this.makeRequest(endpoint, options);
      }
      throw error;
    }
  }

  async ingestCustomers() {
    console.log(`Ingesting customers for ${this.tenant.storeName}...`);
    
    try {
      const data = await this.makeRequest('customers.json?limit=250');
      const customers = data.customers || [];
      
      let processed = 0;
      for (const customer of customers) {
        await prisma.customer.upsert({
          where: {
            shopifyId_tenantId: {
              shopifyId: customer.id.toString(),
              tenantId: this.tenant.id
            }
          },
          update: {
            email: customer.email,
            firstName: customer.first_name,
            lastName: customer.last_name,
            phone: customer.phone,
            totalSpent: parseFloat(customer.total_spent || 0),
            ordersCount: customer.orders_count || 0,
            lastOrderDate: customer.last_order_date ? new Date(customer.last_order_date) : null,
            customerSince: customer.created_at ? new Date(customer.created_at) : null,
            updatedAt: new Date()
          },
          create: {
            shopifyId: customer.id.toString(),
            tenantId: this.tenant.id,
            email: customer.email,
            firstName: customer.first_name,
            lastName: customer.last_name,
            phone: customer.phone,
            totalSpent: parseFloat(customer.total_spent || 0),
            ordersCount: customer.orders_count || 0,
            lastOrderDate: customer.last_order_date ? new Date(customer.last_order_date) : null,
            customerSince: customer.created_at ? new Date(customer.created_at) : null
          }
        });
        processed++;
      }
      
      console.log(`✅ Processed ${processed} customers`);
      return processed;
    } catch (error) {
      console.error('Error ingesting customers:', error.message);
      throw error;
    }
  }

  async ingestProducts() {
    console.log(`Ingesting products for ${this.tenant.storeName}...`);
    
    try {
      const data = await this.makeRequest('products.json?limit=250');
      const products = data.products || [];
      
      let processed = 0;
      for (const product of products) {
        await prisma.product.upsert({
          where: {
            shopifyId_tenantId: {
              shopifyId: product.id.toString(),
              tenantId: this.tenant.id
            }
          },
          update: {
            title: product.title,
            handle: product.handle,
            vendor: product.vendor,
            productType: product.product_type,
            status: product.status,
            description: product.body_html,
            price: product.variants?.[0]?.price ? parseFloat(product.variants[0].price) : null,
            updatedAt: new Date()
          },
          create: {
            shopifyId: product.id.toString(),
            tenantId: this.tenant.id,
            title: product.title,
            handle: product.handle,
            vendor: product.vendor,
            productType: product.product_type,
            status: product.status,
            description: product.body_html,
            price: product.variants?.[0]?.price ? parseFloat(product.variants[0].price) : null
          }
        });
        processed++;
      }
      
      console.log(`✅ Processed ${processed} products`);
      return processed;
    } catch (error) {
      console.error('Error ingesting products:', error.message);
      throw error;
    }
  }

  async ingestOrders() {
    console.log(`Ingesting orders for ${this.tenant.storeName}...`);
    
    try {
      const data = await this.makeRequest('orders.json?status=any&limit=250');
      const orders = data.orders || [];
      
      let processed = 0;
      for (const order of orders) {
        // Create/update the order
        const createdOrder = await prisma.order.upsert({
          where: {
            shopifyId_tenantId: {
              shopifyId: order.id.toString(),
              tenantId: this.tenant.id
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
            tenantId: this.tenant.id,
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

        // Handle order line items
        if (order.line_items && order.line_items.length > 0) {
          // Delete existing items for this order
          await prisma.orderItem.deleteMany({
            where: { orderId: createdOrder.id }
          });

          // Create new items
          for (const item of order.line_items) {
            // Find or create product if it doesn't exist
            let product = await prisma.product.findUnique({
              where: {
                shopifyId_tenantId: {
                  shopifyId: item.product_id?.toString() || 'unknown',
                  tenantId: this.tenant.id
                }
              }
            });

            if (!product) {
              product = await prisma.product.create({
                data: {
                  shopifyId: item.product_id?.toString() || `unknown-${Date.now()}`,
                  tenantId: this.tenant.id,
                  title: item.title || 'Unknown Product',
                  vendor: item.vendor,
                  productType: 'Unknown'
                }
              });
            }

            await prisma.orderItem.create({
              data: {
                orderId: createdOrder.id,
                productId: product.id,
                quantity: item.quantity || 1,
                price: parseFloat(item.price || 0),
                title: item.title
              }
            });
          }
        }
        
        processed++;
      }
      
      console.log(`✅ Processed ${processed} orders`);
      return processed;
    } catch (error) {
      console.error('Error ingesting orders:', error.message);
      throw error;
    }
  }

  async fullSync() {
    console.log(`🔄 Starting full sync for ${this.tenant.storeName}...`);
    
    const startTime = Date.now();
    const results = {
      customers: 0,
      products: 0,
      orders: 0,
      errors: []
    };

    try {
      // Sync in sequence to avoid rate limits
      results.customers = await this.ingestCustomers();
      await new Promise(resolve => setTimeout(resolve, 1000)); // 1s delay

      results.products = await this.ingestProducts();
      await new Promise(resolve => setTimeout(resolve, 1000)); // 1s delay

      results.orders = await this.ingestOrders();

      const duration = Date.now() - startTime;
      console.log(`✅ Full sync completed in ${duration}ms for ${this.tenant.storeName}`);
      
      return results;
    } catch (error) {
      console.error(`❌ Sync failed for ${this.tenant.storeName}:`, error.message);
      results.errors.push(error.message);
      return results;
    }
  }
}

// Utility functions
const syncTenant = async (tenantId) => {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId, isActive: true }
  });

  if (!tenant) {
    throw new Error('Tenant not found or inactive');
  }

  const shopifyService = new ShopifyService(tenant);
  return await shopifyService.fullSync();
};

const syncAllTenants = async () => {
  const tenants = await prisma.tenant.findMany({
    where: { isActive: true },
    select: { id: true, storeName: true }
  });

  console.log(`🔄 Starting sync for ${tenants.length} tenants...`);
  
  const results = [];
  for (const tenant of tenants) {
    try {
      const result = await syncTenant(tenant.id);
      results.push({ tenantId: tenant.id, ...result });
      
      // Delay between tenants to avoid rate limits
      await new Promise(resolve => setTimeout(resolve, 2000));
    } catch (error) {
      console.error(`Failed to sync tenant ${tenant.id}:`, error);
      results.push({ 
        tenantId: tenant.id, 
        error: error.message,
        customers: 0,
        products: 0,
        orders: 0
      });
    }
  }

  return results;
};

module.exports = {
  ShopifyService,
  syncTenant,
  syncAllTenants
};