const express = require('express');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { generateToken, authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

// Register new tenant
router.post('/register', async (req, res) => {
  try {
    const { 
      email, 
      password, 
      storeName, 
      shopifyDomain, 
      shopifyAccessToken 
    } = req.body;

    // Validation
    if (!email || !password || !storeName || !shopifyDomain || !shopifyAccessToken) {
      return res.status(400).json({ 
        error: 'All fields are required: email, password, storeName, shopifyDomain, shopifyAccessToken' 
      });
    }

    // Check if email already exists
    const existingTenant = await prisma.tenant.findUnique({
      where: { email }
    });

    if (existingTenant) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Clean shopify domain (remove https://, .myshopify.com if present)
    const cleanDomain = shopifyDomain
      .replace(/^https?:\/\//, '')
      .replace(/\.myshopify\.com$/, '')
      .trim();

    // Create tenant
    const tenant = await prisma.tenant.create({
      data: {
        email: email.toLowerCase(),
        password: hashedPassword,
        storeName,
        shopifyDomain: `${cleanDomain}.myshopify.com`,
        shopifyAccessToken
      },
      select: {
        id: true,
        email: true,
        storeName: true,
        shopifyDomain: true,
        createdAt: true
      }
    });

    const token = generateToken(tenant.id);

    res.status(201).json({
      message: 'Registration successful',
      token,
      tenant
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Login tenant
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    // Find tenant
    const tenant = await prisma.tenant.findUnique({
      where: { email: email.toLowerCase() }
    });

    if (!tenant) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Check password
    const isValidPassword = await bcrypt.compare(password, tenant.password);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Check if tenant is active
    if (!tenant.isActive) {
      return res.status(403).json({ error: 'Account is inactive' });
    }

    const token = generateToken(tenant.id);

    res.json({
      message: 'Login successful',
      token,
      tenant: {
        id: tenant.id,
        email: tenant.email,
        storeName: tenant.storeName,
        shopifyDomain: tenant.shopifyDomain
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Get current tenant info
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.user.tenantId },
      select: {
        id: true,
        email: true,
        storeName: true,
        shopifyDomain: true,
        createdAt: true,
        _count: {
          select: {
            customers: true,
            orders: true,
            products: true
          }
        }
      }
    });

    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    res.json({ tenant });
  } catch (error) {
    console.error('Get tenant info error:', error);
    res.status(500).json({ error: 'Failed to get tenant information' });
  }
});

// Update tenant settings
router.put('/settings', authenticateToken, async (req, res) => {
  try {
    const { storeName, shopifyAccessToken } = req.body;
    const tenantId = req.user.tenantId;

    const updateData = {};
    if (storeName) updateData.storeName = storeName;
    if (shopifyAccessToken) updateData.shopifyAccessToken = shopifyAccessToken;

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    const updatedTenant = await prisma.tenant.update({
      where: { id: tenantId },
      data: updateData,
      select: {
        id: true,
        email: true,
        storeName: true,
        shopifyDomain: true,
        updatedAt: true
      }
    });

    res.json({
      message: 'Settings updated successfully',
      tenant: updatedTenant
    });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

module.exports = router;