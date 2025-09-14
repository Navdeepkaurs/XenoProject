const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
      return res.status(401).json({ error: 'Access token required' });
    }
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    // Verify tenant exists and is active
    const tenant = await prisma.tenant.findUnique({
      where: { id: decoded.tenantId },
      select: { id: true, isActive: true, storeName: true }
    });
    
    if (!tenant || !tenant.isActive) {
      return res.status(403).json({ error: 'Invalid or inactive tenant' });
    }
    
    req.user = {
      tenantId: decoded.tenantId,
      tenant
    };
    
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(403).json({ error: 'Invalid token' });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(403).json({ error: 'Token expired' });
    }
    
    console.error('Auth middleware error:', error);
    return res.status(500).json({ error: 'Authentication failed' });
  }
};

const generateToken = (tenantId, expiresIn = '7d') => {
  return jwt.sign({ tenantId }, process.env.JWT_SECRET, { expiresIn });
};

module.exports = {
  authenticateToken,
  generateToken
};