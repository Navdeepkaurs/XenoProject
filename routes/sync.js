const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { syncTenant } = require('../services/shopifyService');

const router = express.Router();

// Manual sync for current tenant
router.post('/manual', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    console.log(`Manual sync requested by tenant: ${tenantId}`);
    
    const result = await syncTenant(tenantId);
    
    res.json({
      message: 'Sync completed successfully',
      result,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Manual sync error:', error);
    res.status(500).json({ 
      error: 'Sync failed',
      message: error.message 
    });
  }
});

// Get sync status/history (optional - for future enhancement)
router.get('/status', authenticateToken, async (req, res) => {
  try {
    // This could be enhanced to track sync history
    res.json({
      message: 'Sync status endpoint',
      lastSync: 'Not implemented yet',
      nextSync: 'Every hour'
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get sync status' });
  }
});

module.exports = router;