#!/usr/bin/env node

/**
 * DGPays Integration Platform - Main Entry Point
 * Initializes database, starts API server, and manages background jobs
 */

require('dotenv').config();
const express = require('express');
const Morgan = require('morgan');
const cors = require('cors');
const path = require('path');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');

// Import services
const db = require('./services/database');
const AdapterFactory = require('./services/adapters/AdapterFactory');
const MappingEngine = require('./services/mappingEngine');
const WebhookProcessor = require('./services/webhookProcessor');
const AuthService = require('./services/authService');
const EncryptionService = require('./services/encryptionService');
const scheduler = require('./services/scheduler');
const FieldMappingAutoDetector = require('./services/fieldMappingAutoDetector');

// ==================
// CONFIGURATION
// ==================

const API_PORT = process.env.API_PORT || 4040;
const ADMIN_PORT = process.env.ADMIN_PORT || 4041;
const NODE_ENV = process.env.NODE_ENV || 'development';

// ==================
// API SERVER (Port 4040)
// ==================

const apiApp = express();

apiApp.use(Morgan(NODE_ENV === 'production' ? 'combined' : 'dev'));
apiApp.use(cors());
apiApp.use(express.json({ limit: '50mb' }));
apiApp.use(express.urlencoded({ limit: '50mb', extended: true }));

// ==================
// ADMIN PANEL (Port 4041)
// ==================

const adminApp = express();

adminApp.set('view engine', 'ejs');
adminApp.set('views', path.join(__dirname, 'admin/views'));
adminApp.use(express.static(path.join(__dirname, 'admin/public')));
adminApp.use(Morgan('dev'));
adminApp.use(express.json());
adminApp.use(express.urlencoded({ extended: true }));
adminApp.use(cookieParser()); // Parse cookies from request headers

adminApp.use(session({
  secret: process.env.JWT_SECRET || 'super_secret_key',
  resave: false,
  saveUninitialized: true,
  cookie: { secure: NODE_ENV === 'production' }
}));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 60, // 60 requests per minute
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' }
});

const webhookLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 100, // webhooks can be bursty
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Webhook rate limit exceeded.' }
});

apiApp.use('/api/v1/', apiLimiter);
apiApp.use('/api/webhooks/', webhookLimiter);
apiApp.use('/api/tenants/', apiLimiter);

// ==================
// PERMISSION ENFORCEMENT MIDDLEWARE
// ==================

/**
 * Middleware to enforce role-based permissions
 * Usage: apiApp.post('/path', requirePermission('permission.name'), handler)
 */
function requirePermission(permissionName) {
  return async (req, res, next) => {
    try {
      // Extract user info - for API calls, user would be passed via header or JWT
      // For now, we check if user is in req.user (admin panel) or body (API)
      const user = req.user || req.body.user;

      if (!user) {
        return res.status(401).json({ error: 'Authentication required' });
      }

      const tenantId = req.params.tenantId;
      if (!tenantId) {
        return res.status(400).json({ error: 'Tenant ID required' });
      }

      // Check if user has permission
      const hasAccess = await db.hasPermission(user.role, permissionName, tenantId);

      if (!hasAccess) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          required: permissionName,
          userRole: user.role
        });
      }

      next();
    } catch (error) {
      console.error('Permission check error:', error);
      res.status(500).json({ error: 'Permission check failed' });
    }
  };
}

/**
 * Optional: Middleware to check user authentication (JWT or session)
 */
function requireAuth(req, res, next) {
  const user = req.user || req.body.user;
  if (!user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  next();
}

// Health checkpoint
apiApp.get('/health', (req, res) => {
  res.json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    service: 'DGPays Integration Platform',
    environment: NODE_ENV
  });
});

// Version endpoint
apiApp.get('/version', (req, res) => {
  res.json({ version: '2.0.0', name: 'DGPays Integration Platform' });
});

// ==================
// REST API ROUTES
// ==================

// Test endpoint to verify setup
apiApp.post('/api/v1/test-connection', async (req, res) => {
  try {
    const { tenant_id, test_type } = req.body;

    if (!tenant_id) {
      return res.status(400).json({ error: 'Missing tenant_id' });
    }

    const tenant = await db.getTenant(tenant_id);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    if (test_type === 'jira') {
      const jiraAdapter = AdapterFactory.getAdapter('jira', {
        jira_host: tenant.jira_host,
        jira_email: tenant.jira_email,
        jira_api_token: tenant.jira_api_token_encrypted, // TODO: decrypt
        jira_project_key: tenant.jira_project_key,
        jira_webhook_secret: tenant.jira_webhook_secret_encrypted
      });

      const issue = await jiraAdapter.getIssue(tenant.jira_project_key + '-1');
      return res.json({ success: true, message: 'Jira connected', sample: issue });
    } else if (test_type === 'xurrent') {
      const xurrentAdapter = AdapterFactory.getAdapter('xurrent', {
        xurrent_api_key: tenant.xurrent_api_key_encrypted, // TODO: decrypt
        xurrent_account_id: tenant.xurrent_account_id,
        xurrent_api_endpoint: tenant.xurrent_api_endpoint,
        xurrent_webhook_secret: tenant.xurrent_webhook_secret_encrypted
      });

      const result = await xurrentAdapter.testConnection();
      return res.json(result);
    } else {
      return res.status(400).json({ error: 'Invalid test_type' });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Tenant endpoints
apiApp.post('/api/v1/tenants', async (req, res) => {
  try {
    const tenantData = req.body;
    const tenant = await db.createTenant(tenantData);
    res.status(201).json(tenant);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

apiApp.get('/api/v1/tenants/:tenantId', async (req, res) => {
  try {
    const tenant = await db.getTenant(req.params.tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    // Hide encrypted fields
    const safe = { ...tenant };
    delete safe.jira_api_token_encrypted;
    delete safe.xurrent_api_key_encrypted;

    res.json(safe);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

apiApp.get('/api/v1/tenants', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const offset = parseInt(req.query.offset) || 0;
    const tenants = await db.listTenants(limit, offset);
    res.json(tenants);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete tenant
apiApp.delete('/api/v1/tenants/:tenantId', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ success: false, error: 'Tenant not found' });
    }

    // Delete related records first (sync_logs, sync_links, configs)
    await db.dbRun('DELETE FROM sync_logs WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM sync_links WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM integration_configs WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM retry_queue WHERE tenant_id = ?', [tenantId]);

    // Delete tenant
    await db.dbRun('DELETE FROM tenants WHERE id = ?', [tenantId]);

    res.json({ success: true, message: 'Tenant deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Sync Links endpoints
apiApp.get('/api/v1/tenants/:tenantId/sync-links', async (req, res) => {
  try {
    const { status, limit = 100, offset = 0 } = req.query;
    const links = await db.listSyncLinks(req.params.tenantId, status, limit, offset);
    res.json(links);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

apiApp.get('/api/v1/tenants/:tenantId/sync-links/:linkId', async (req, res) => {
  try {
    const link = await db.getSyncLinkById(req.params.linkId);
    if (!link || link.tenant_id !== req.params.tenantId) {
      return res.status(404).json({ error: 'Sync link not found' });
    }
    res.json(link);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Monitoring endpoints
apiApp.get('/api/v1/tenants/:tenantId/stats', async (req, res) => {
  try {
    const stats = await db.getSyncStats(req.params.tenantId, 24);
    const retryStats = await db.getRetryStats(req.params.tenantId);
    res.json({ sync: stats, retry: retryStats });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Logs endpoint
apiApp.get('/api/v1/tenants/:tenantId/logs', async (req, res) => {
  try {
    const { limit = 100, offset = 0 } = req.query;
    const logs = await db.getSyncLogs(req.params.tenantId, limit, offset);
    res.json(logs);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// USER MANAGEMENT (API Server)
// ==================

// Get users for tenant (API)
apiApp.get('/api/v1/tenants/:tenantId/users', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const users = await db.listUsersByTenant(tenantId);
    res.json(users);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create user (API) - Requires users.create permission
apiApp.post('/api/v1/tenants/:tenantId/users', requirePermission('users.create'), async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { email, name, role, password } = req.body;

    if (!email || !name) {
      return res.status(400).json({ error: 'Email and name are required' });
    }

    const existing = await db.getUserByEmail(email, tenantId);
    if (existing) {
      return res.status(400).json({ error: 'User already exists' });
    }

    let passwordHash = null;
    if (password) {
      const salt = await bcrypt.genSalt(10);
      passwordHash = await bcrypt.hash(password, salt);
    }

    const user = await db.createUser({
      tenant_id: tenantId,
      email,
      name,
      role: role || 'user',
      password_hash: passwordHash
    });

    res.status(201).json({
      id: user.id,
      tenant_id: user.tenant_id,
      email: user.email,
      name: user.name,
      role: user.role,
      created_at: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update user (API) - Requires users.update permission
apiApp.put('/api/v1/tenants/:tenantId/users/:userId', requirePermission('users.update'), async (req, res) => {
  try {
    const { tenantId, userId } = req.params;
    const { name, role, status, password } = req.body;

    const user = await db.getUser(userId);
    if (!user || user.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'User not found' });
    }

    const updates = {};
    if (name) updates.name = name;
    if (role) updates.role = role;
    if (status) updates.status = status;

    if (password) {
      const salt = await bcrypt.genSalt(10);
      updates.password_hash = await bcrypt.hash(password, salt);
    }

    await db.updateUser(userId, updates);
    const updated = await db.getUser(userId);

    res.json({ message: 'User updated', user: updated });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete user (API) - Requires users.delete permission
apiApp.delete('/api/v1/tenants/:tenantId/users/:userId', requirePermission('users.delete'), async (req, res) => {
  try {
    const { tenantId, userId } = req.params;
    const user = await db.getUser(userId);

    if (!user || user.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'User not found' });
    }

    await db.dbRun('DELETE FROM api_keys WHERE user_id = ?', [userId]);
    await db.deleteUser(userId);

    res.json({ message: 'User deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get API keys (API)
apiApp.get('/api/v1/tenants/:tenantId/api-keys', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const keys = await db.listApiKeysByTenant(tenantId);
    res.json(keys);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create API key (API) - Requires api_keys.create permission (for now uses users.create)
apiApp.post('/api/v1/tenants/:tenantId/api-keys', requirePermission('users.create'), async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { user_id, name } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'API key name is required' });
    }

    const crypto = require('crypto');
    const rawKey = crypto.randomBytes(32).toString('hex');
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');

    const apiKey = await db.createApiKey({
      tenant_id: tenantId,
      user_id,
      name,
      key_hash: keyHash
    });

    res.status(201).json({
      id: apiKey.id,
      name: apiKey.name,
      key: rawKey,
      note: 'Save this key securely. You won\'t be able to see it again.',
      created_at: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Revoke API key (API) - Requires users.delete permission
apiApp.delete('/api/v1/tenants/:tenantId/api-keys/:keyId', requirePermission('users.delete'), async (req, res) => {
  try {
    const { tenantId, keyId } = req.params;
    const key = await db.getApiKey(keyId);

    if (!key || key.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'API key not found' });
    }

    await db.deleteApiKey(keyId);
    res.json({ message: 'API key revoked' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Rotate API key (API) - Requires users.create permission
apiApp.post('/api/v1/tenants/:tenantId/api-keys/:keyId/rotate', requirePermission('users.create'), async (req, res) => {
  try {
    const { tenantId, keyId } = req.params;
    const { expires_in_days } = req.body; // Optional: expiry in days

    const key = await db.getApiKey(keyId);
    if (!key || key.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'API key not found' });
    }

    // Calculate expiry date if specified
    let expiresAt = null;
    if (expires_in_days) {
      const date = new Date();
      date.setDate(date.getDate() + expires_in_days);
      expiresAt = date.toISOString();
    }

    const rotated = await db.rotateApiKey({
      old_key_id: keyId,
      expires_at: expiresAt
    });

    res.status(201).json({
      message: 'API key rotated successfully',
      old_key_id: rotated.old_key_id,
      new_key_id: rotated.new_key_id,
      key: rotated.key,
      name: rotated.name,
      expires_at: rotated.expires_at,
      note: 'Save the new key securely. The old key has been revoked.'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Set API key expiry (API) - Requires users.update permission
apiApp.put('/api/v1/tenants/:tenantId/api-keys/:keyId/expiry', requirePermission('users.update'), async (req, res) => {
  try {
    const { tenantId, keyId } = req.params;
    const { expires_at, expires_in_days } = req.body;

    const key = await db.getApiKey(keyId);
    if (!key || key.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'API key not found' });
    }

    let expiresAt = expires_at;

    // If expires_in_days provided, calculate the date
    if (expires_in_days) {
      const date = new Date();
      date.setDate(date.getDate() + expires_in_days);
      expiresAt = date.toISOString();
    }

    await db.setApiKeyExpiry(keyId, expiresAt);

    res.json({
      message: 'API key expiry updated',
      key_id: keyId,
      expires_at: expiresAt
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get API key details with status (API)
apiApp.get('/api/v1/tenants/:tenantId/api-keys/:keyId', async (req, res) => {
  try {
    const { tenantId, keyId } = req.params;
    const key = await db.getApiKey(keyId);

    if (!key || key.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'API key not found' });
    }

    const isExpired = db.isApiKeyExpired(key);

    res.json({
      id: key.id,
      name: key.name,
      status: key.status,
      is_expired: isExpired,
      created_at: key.created_at,
      last_used: key.last_used,
      expires_at: key.expires_at
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// WEBHOOK MANAGEMENT (API Server)
// ==================

// Get all webhooks for tenant
apiApp.get('/api/v1/tenants/:tenantId/webhooks', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const webhooks = await db.listWebhooksByTenant(tenantId);
    res.json(webhooks);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get specific webhook
apiApp.get('/api/v1/tenants/:tenantId/webhooks/:webhookId', async (req, res) => {
  try {
    const { tenantId, webhookId } = req.params;
    const webhook = await db.getWebhook(webhookId);

    if (!webhook || webhook.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'Webhook not found' });
    }

    // Parse JSON fields
    if (webhook.events) {
      webhook.events = JSON.parse(webhook.events);
    }
    if (webhook.headers) {
      webhook.headers = JSON.parse(webhook.headers);
    }

    res.json(webhook);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create webhook - Requires webhooks.create permission
apiApp.post('/api/v1/tenants/:tenantId/webhooks', requirePermission('webhooks.create'), async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { name, url, events, headers } = req.body;

    if (!name || !url || !events) {
      return res.status(400).json({ error: 'Name, URL, and events are required' });
    }

    const webhook = await db.createWebhook({
      tenant_id: tenantId,
      name,
      url,
      events: Array.isArray(events) ? events : events.split(',').map(e => e.trim()),
      headers: headers || {},
      status: 'active'
    });

    res.status(201).json({
      id: webhook.id,
      name: webhook.name,
      url: webhook.url,
      events: webhook.events,
      created_at: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update webhook - Requires webhooks.update permission
apiApp.put('/api/v1/tenants/:tenantId/webhooks/:webhookId', requirePermission('webhooks.update'), async (req, res) => {
  try {
    const { tenantId, webhookId } = req.params;
    const { name, url, events, headers, status } = req.body;

    const webhook = await db.getWebhook(webhookId);
    if (!webhook || webhook.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'Webhook not found' });
    }

    const updates = {};
    if (name) updates.name = name;
    if (url) updates.url = url;
    if (events) updates.events = Array.isArray(events) ? events : events.split(',').map(e => e.trim());
    if (headers) updates.headers = headers;
    if (status) updates.status = status;

    await db.updateWebhook(webhookId, updates);

    res.json({
      message: 'Webhook updated',
      webhook_id: webhookId
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete webhook - Requires webhooks.delete permission
apiApp.delete('/api/v1/tenants/:tenantId/webhooks/:webhookId', requirePermission('webhooks.delete'), async (req, res) => {
  try {
    const { tenantId, webhookId } = req.params;
    const webhook = await db.getWebhook(webhookId);

    if (!webhook || webhook.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'Webhook not found' });
    }

    await db.deleteWebhook(webhookId);
    res.json({ message: 'Webhook deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get webhook logs
apiApp.get('/api/v1/tenants/:tenantId/webhooks/:webhookId/logs', async (req, res) => {
  try {
    const { tenantId, webhookId, limit = 100, offset = 0 } = req.params;
    const webhook = await db.getWebhook(webhookId);

    if (!webhook || webhook.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'Webhook not found' });
    }

    const logs = await db.getWebhookLogs(webhookId, limit, offset);
    res.json(logs);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// WEBHOOK QUEUE & RETRY MANAGEMENT
// ==================

// Get webhook queue for tenant
apiApp.get('/api/v1/tenants/:tenantId/webhooks/queue', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { status, webhook_id, limit = 100, offset = 0 } = req.query;

    const filters = { limit: parseInt(limit), offset: parseInt(offset) };
    if (status) filters.status = status;
    if (webhook_id) filters.webhook_id = webhook_id;

    const queueItems = await db.listQueuedWebhooks(tenantId, filters);
    res.json(queueItems);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get specific queued webhook
apiApp.get('/api/v1/tenants/:tenantId/webhooks/queue/:queueId', async (req, res) => {
  try {
    const { queueId } = req.params;
    const queueItem = await db.getQueuedWebhook(queueId);

    if (!queueItem) {
      return res.status(404).json({ error: 'Queue item not found' });
    }

    // Parse payload if stored as JSON string
    if (typeof queueItem.payload === 'string') {
      try {
        queueItem.payload = JSON.parse(queueItem.payload);
      } catch (e) {
        // Keep as string if not valid JSON
      }
    }

    res.json(queueItem);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Manually retry a queued webhook delivery
apiApp.post('/api/v1/tenants/:tenantId/webhooks/queue/:queueId/retry',
  requirePermission('webhooks.update'),
  async (req, res) => {
    try {
      const { queueId, tenantId } = req.params;
      const queueItem = await db.getQueuedWebhook(queueId);

      if (!queueItem || queueItem.tenant_id !== tenantId) {
        return res.status(404).json({ error: 'Queue item not found' });
      }

      const webhook = await db.getWebhook(queueItem.webhook_id);
      if (!webhook) {
        return res.status(404).json({ error: 'Webhook not found' });
      }

      // Attempt to deliver webhook
      let retryResult = { success: false, error: 'Webhook delivery failed' };
      try {
        const payload = typeof queueItem.payload === 'string'
          ? JSON.parse(queueItem.payload)
          : queueItem.payload;

        const headers = webhook.headers ? JSON.parse(webhook.headers) : {};

        const fetchRes = await fetch(webhook.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(payload),
          timeout: 10000
        });

        if (fetchRes.ok) {
          retryResult = { success: true };
        } else {
          retryResult = { success: false, error: `HTTP ${fetchRes.status}` };
        }
      } catch (error) {
        retryResult = { success: false, error: error.message };
      }

      const updated = await db.updateQueuedWebhookRetry(queueId, retryResult);
      res.json({ message: retryResult.success ? 'Webhook delivered successfully' : 'Retry recorded', item: updated });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

// Move queue item to dead letter
apiApp.post('/api/v1/tenants/:tenantId/webhooks/queue/:queueId/dead-letter',
  requirePermission('webhooks.update'),
  async (req, res) => {
    try {
      const { queueId, tenantId } = req.params;
      const { reason = 'Manual move to dead letter' } = req.body;

      const queueItem = await db.getQueuedWebhook(queueId);
      if (!queueItem || queueItem.tenant_id !== tenantId) {
        return res.status(404).json({ error: 'Queue item not found' });
      }

      const dlItem = await db.moveToDeadLetter(queueId, reason);
      res.json({ message: 'Moved to dead letter queue', item: dlItem });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

// Get dead letter queue for tenant
apiApp.get('/api/v1/tenants/:tenantId/webhooks/dead-letter', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { webhook_id, limit = 100, offset = 0 } = req.query;

    const filters = { limit: parseInt(limit), offset: parseInt(offset) };
    if (webhook_id) filters.webhook_id = webhook_id;

    const dlItems = await db.getDeadLetterQueue(tenantId, filters);
    res.json(dlItems);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// PERMISSIONS & ROLES (API Server)
// ==================

// Get all permissions
apiApp.get('/api/v1/permissions', async (req, res) => {
  try {
    const permissions = await db.listPermissions();
    res.json(permissions);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get role permissions for tenant
apiApp.get('/api/v1/tenants/:tenantId/roles/:role/permissions', async (req, res) => {
  try {
    const { tenantId, role } = req.params;
    const permissions = await db.getRolePermissions(role, tenantId);
    res.json(permissions);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Assign permission to role (Admin) - Requires config.update permission
apiApp.post('/api/v1/tenants/:tenantId/roles/:role/permissions', requirePermission('config.update'), async (req, res) => {
  try {
    const { tenantId, role } = req.params;
    const { permission_id } = req.body;

    if (!permission_id) {
      return res.status(400).json({ error: 'permission_id is required' });
    }

    await db.assignPermissionToRole(role, permission_id, tenantId);
    res.json({ message: 'Permission assigned to role' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Remove permission from role (Admin) - Requires config.update permission
apiApp.delete('/api/v1/tenants/:tenantId/roles/:role/permissions/:permissionId', requirePermission('config.update'), async (req, res) => {
  try {
    const { tenantId, role, permissionId } = req.params;

    await db.removePermissionFromRole(role, permissionId, tenantId);
    res.json({ message: 'Permission removed from role' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get available roles (API)
apiApp.get('/api/v1/tenants/:tenantId/roles', async (req, res) => {
  try {
    res.json([
      { name: 'admin', description: 'Administrator with full access' },
      { name: 'user', description: 'Regular user with standard access' },
      { name: 'viewer', description: 'View-only access' }
    ]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// CONFIG SAVE ENDPOINTS (API Server)
// ==================

// Save Jira Configuration
adminApp.post('/api/tenants/:tenantId/jira-config', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { jira_host, jira_email, jira_api_token, jira_project_key } = req.body;

    // Validate input
    if (!jira_host || !jira_email || !jira_api_token) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: jira_host, jira_email, jira_api_token'
      });
    }

    // Verify tenant exists
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ success: false, error: 'Tenant not found' });
    }

    // Update tenant with Jira credentials
    await db.updateTenant(tenantId, {
      jira_host,
      jira_email,
      jira_api_token_encrypted: EncryptionService.encrypt(jira_api_token), 
      jira_project_key: jira_project_key || null
    });

    // Log the action
    await db.addSyncLog({
      tenant_id: tenantId,
      event_type: 'config_updated',
      direction: 'admin',
      status: 'success',
      message: 'Jira configuration saved'
    });

    res.json({
      success: true,
      message: 'Jira configuration saved successfully',
      tenant_id: tenantId
    });
  } catch (error) {
    console.error('Jira config save error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Save 4me/Xurrent Configuration
adminApp.post('/api/tenants/:tenantId/xurrent-config', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { xurrent_account_id, xurrent_api_key, xurrent_api_endpoint } = req.body;

    // Validate input
    if (!xurrent_account_id || !xurrent_api_key) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: xurrent_account_id, xurrent_api_key'
      });
    }

    // Verify tenant exists
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ success: false, error: 'Tenant not found' });
    }

    // Update tenant with 4me credentials
    await db.updateTenant(tenantId, {
      xurrent_account_id,
      xurrent_api_key_encrypted: EncryptionService.encrypt(xurrent_api_key),
      xurrent_api_endpoint: xurrent_api_endpoint || 'https://api.xurrent.com'
    });

    // Log the action
    await db.addSyncLog({
      tenant_id: tenantId,
      event_type: 'config_updated',
      direction: 'admin',
      status: 'success',
      message: '4me configuration saved'
    });

    res.json({
      success: true,
      message: '4me configuration saved successfully',
      tenant_id: tenantId
    });
  } catch (error) {
    console.error('4me config save error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Save Custom App Configuration
adminApp.post('/api/tenants/:tenantId/custom-app-config', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { custom_app_name, custom_app_endpoint, custom_app_username, custom_app_password } = req.body;

    if (!custom_app_username || !custom_app_password) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: custom_app_username, custom_app_password'
      });
    }

    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ success: false, error: 'Tenant not found' });
    }

    await db.updateTenant(tenantId, {
      custom_app_name: custom_app_name || 'Custom App',
      custom_app_endpoint: custom_app_endpoint || '',
      custom_app_username,
      custom_app_password_encrypted: EncryptionService.encrypt(custom_app_password)
    });

    await db.addSyncLog({
      tenant_id: tenantId,
      event_type: 'config_updated',
      direction: 'admin',
      status: 'success',
      message: `${custom_app_name || 'Custom App'} configuration saved`
    });

    res.json({
      success: true,
      message: `${custom_app_name || 'Custom App'} configuration saved successfully`,
      tenant_id: tenantId
    });
  } catch (error) {
    console.error('Custom App config save error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================
// TEST CONNECTION ENDPOINTS
// ==================

// Test Jira Connection
adminApp.post('/api/tenants/:tenantId/test-jira', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { jira_host, jira_email, jira_api_token } = req.body;

    // Validate input
    if (!jira_host || !jira_email || !jira_api_token) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: jira_host, jira_email, jira_api_token'
      });
    }

    // Create Jira adapter with provided credentials
    const jiraAdapter = AdapterFactory.getAdapter('jira', {
      jira_host,
      jira_email,
      jira_api_token,
      jira_project_key: req.body.jira_project_key || null,
      jira_webhook_secret: null
    });

    // Test connection by making a request to Jira API
    try {
      const response = await fetch(`${jira_host}/rest/api/3/myself`, {
        method: 'GET',
        headers: {
          'Authorization': `Basic ${Buffer.from(`${jira_email}:${jira_api_token}`).toString('base64')}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        return res.status(401).json({
          success: false,
          error: `Jira API error: ${response.statusText}`,
          details: errorData.errorMessages?.[0] || 'Invalid credentials'
        });
      }

      const userData = await response.json();

      res.json({
        success: true,
        message: 'Jira connection successful',
        user_name: userData.displayName,
        user_email: userData.emailAddress,
        account_id: userData.accountId
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: `Failed to connect to Jira: ${error.message}`
      });
    }
  } catch (error) {
    console.error('Jira connection test error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Test Xurrent/4me Connection
adminApp.post('/api/tenants/:tenantId/test-xurrent', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { xurrent_account_id, xurrent_api_key, xurrent_api_endpoint } = req.body;

    // Validate input
    if (!xurrent_account_id || !xurrent_api_key) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: xurrent_account_id, xurrent_api_key'
      });
    }

    const apiEndpoint = xurrent_api_endpoint || 'https://api.xurrent.com';

    // Test connection by making a request to 4me API
    try {
      const response = await fetch(`${apiEndpoint}/organizations`, {
        method: 'GET',
        headers: {
          'Authorization': `Token token=${xurrent_api_key}`,
          'Content-Type': 'application/json',
          'Accept': 'application/hal+json'
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        return res.status(401).json({
          success: false,
          error: `4me API error: ${response.statusText}`,
          details: errorData.error || 'Invalid credentials'
        });
      }

      const data = await response.json();
      const org = data._embedded?.organizations?.[0];

      res.json({
        success: true,
        message: '4me connection successful',
        account_name: org?.name || xurrent_account_id,
        account_id: xurrent_account_id,
        organizations: data._embedded?.organizations?.length || 0
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: `Failed to connect to 4me: ${error.message}`
      });
    }
  } catch (error) {
    console.error('4me connection test error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Test Custom App Connection
adminApp.post('/api/tenants/:tenantId/test-custom-app', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { custom_app_name, custom_app_endpoint, custom_app_username, custom_app_password } = req.body;

    if (!custom_app_username || !custom_app_password) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: custom_app_username, custom_app_password'
      });
    }

    try {
      const adapter = AdapterFactory.getAdapter('custom_app', {
        custom_app_name: custom_app_name,
        custom_app_endpoint: custom_app_endpoint,
        custom_app_username: custom_app_username,
        custom_app_password: custom_app_password
      });

      const result = await adapter.testConnection();

      res.json({
        success: result.success,
        message: result.message
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: `Failed to initialize Custom App adapter: ${error.message}`
      });
    }
  } catch (error) {
    console.error('Custom App connection test error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create Field Mapping Configuration
adminApp.post('/api/tenants/:tenantId/mappings', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const {
      jira_issue_type,
      xument_type,
      sync_direction = 'bidirectional',
      field_mappings = {}
    } = req.body;

    // Validate input
    if (!jira_issue_type || !xument_type) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: jira_issue_type, xument_type'
      });
    }

    // Verify tenant exists
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ success: false, error: 'Tenant not found' });
    }

    // Create integration config
    const configId = require('uuid').v4();
    await db.dbRun(`
      INSERT INTO integration_configs 
      (id, tenant_id, jira_issue_type, xument_type, sync_direction, field_mappings, auto_sync_enabled)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [
      configId,
      tenantId,
      jira_issue_type,
      xument_type,
      sync_direction,
      JSON.stringify(field_mappings),
      1
    ]);

    // Log the action
    await db.addSyncLog({
      tenant_id: tenantId,
      event_type: 'mapping_created',
      direction: 'admin',
      status: 'success',
      message: `Mapping created: ${jira_issue_type} ↔ ${xument_type}`
    });

    res.status(201).json({
      success: true,
      message: 'Field mapping created successfully',
      config_id: configId,
      tenant_id: tenantId
    });
  } catch (error) {
    console.error('Mapping creation error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================
// AUTHENTICATION ROUTES
// ==================

// Login page
adminApp.get('/login', (req, res) => {
  // If already logged in, redirect to dashboard
  const token = req.cookies?.adminToken || req.query.token;
  if (token && AuthService.verifyToken(token)) {
    return res.redirect('/tenants');
  }
  res.render('login');
});

// API: Login endpoint
adminApp.post('/api/auth/login', async (req, res) => {
  try {
    const { password } = req.body;

    if (!password) {
      return res.status(400).json({ error: 'Password required' });
    }

    // Verify password
    const isValidPassword = await AuthService.verifyPassword(password);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid password' });
    }

    // Generate JWT token
    const token = AuthService.generateToken('admin', 'admin');

    // Set secure cookie (httpOnly to prevent XSS)
    res.cookie('adminToken', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production', // HTTPS only in production
      sameSite: 'lax', // Allow cookie on top-level navigation
      maxAge: 24 * 60 * 60 * 1000 // 24 hours
    });

    // Log auth event
    await db.addSyncLog({
      tenant_id: 'system',
      event_type: 'admin_login',
      direction: 'admin',
      status: 'success',
      message: 'Admin successfully logged in'
    }).catch(err => console.error('Log error:', err));

    res.json({
      success: true,
      token,
      message: 'Login successful'
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Logout endpoint
adminApp.get('/logout', (req, res) => {
  // Log auth event
  db.addSyncLog({
    tenant_id: 'system',
    event_type: 'admin_logout',
    direction: 'admin',
    status: 'success',
    message: 'Admin logged out'
  }).catch(err => console.error('Log error:', err));

  res.clearCookie('adminToken');
  res.redirect('/login');
});

// ==================
// PROTECTED ADMIN ROUTES
// ==================

// Middleware: Require authentication
adminApp.use((req, res, next) => {
  // Allow login and logout without auth
  if (req.path === '/login' || req.path === '/api/auth/login' || req.path === '/logout') {
    return next();
  }

  // Get token from multiple sources (in order of preference)
  let token =
    req.cookies?.adminToken ||                     // Secure httpOnly cookie (preferred)
    req.headers['authorization']?.replace('Bearer ', '') ||  // Authorization header
    req.query.token ||                              // Query parameter
    req.headers['x-admin-token'];                   // Custom header

  if (!token) {
    // If it's an API call, return JSON
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    // Otherwise redirect to login
    return res.redirect('/login');
  }

  // Verify token
  const decoded = AuthService.verifyToken(token);
  if (!decoded) {
    // Invalid token
    res.clearCookie('adminToken');
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    return res.redirect('/login');
  }

  // Token is valid, attach user to request
  req.user = decoded;
  next();
});

// ==================
// ADMIN ROUTES
// ==================

// Admin: Dashboard
adminApp.get('/', async (req, res) => {
  try {
    const tenants = await db.listTenants(10, 0);
    res.render('dashboard', { tenants });
  } catch (error) {
    res.status(500).send('Error loading dashboard: ' + error.message);
  }
});

// Admin: Tenants management
adminApp.get('/tenants', async (req, res) => {
  try {
    const tenants = await db.listTenants(100, 0);
    res.render('tenants', { tenants });
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
});

// Get all tenants (API endpoint for admin panel)
adminApp.get('/api/tenants', async (req, res) => {
  try {
    const tenants = await db.listTenants(100, 0);
    res.json(tenants);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Admin panel routes for HTML views
adminApp.get('/', async (req, res) => {
  res.redirect('/');
});

adminApp.get('/users', async (req, res) => {
  try {
    res.render('users', { tenants: [] });
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
});

adminApp.post('/api/tenants', async (req, res) => {
  try {
    const tenant = await db.createTenant(req.body);
    res.json(tenant);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Update tenant (Admin)
adminApp.put('/api/tenants/:tenantId', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { name, slug } = req.body;

    // Validate input
    if (!name || !slug) {
      return res.status(400).json({ error: 'Name and slug are required' });
    }

    // Check if tenant exists
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    // Check if slug is already in use by another tenant
    const existingSlug = await db.dbGet('SELECT id FROM tenants WHERE slug = ? AND id != ?', [slug, tenantId]);
    if (existingSlug) {
      return res.status(400).json({ error: 'Slug already in use by another tenant' });
    }

    // Update tenant
    await db.dbRun('UPDATE tenants SET name = ?, slug = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [name, slug, tenantId]
    );

    // Return updated tenant
    const updatedTenant = await db.getTenant(tenantId);
    res.json(updatedTenant);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete tenant (Admin)
adminApp.delete('/api/tenants/:tenantId', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ success: false, error: 'Tenant not found' });
    }

    // Delete related records
    await db.dbRun('DELETE FROM sync_logs WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM sync_links WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM integration_configs WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM retry_queue WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM users WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM api_keys WHERE tenant_id = ?', [tenantId]);
    await db.dbRun('DELETE FROM tenants WHERE id = ?', [tenantId]);

    res.json({ success: true, message: 'Tenant deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================
// USER MANAGEMENT API
// ==================

// Get all users for a tenant (Admin)
adminApp.get('/api/tenants/:tenantId/users', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    const users = await db.listUsersByTenant(tenantId);
    res.json(users);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create new user (Admin)
adminApp.post('/api/tenants/:tenantId/users', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { email, name, role, password } = req.body;

    if (!email || !name) {
      return res.status(400).json({ error: 'Email and name are required' });
    }

    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    // Check if user already exists
    const existing = await db.getUserByEmail(email, tenantId);
    if (existing) {
      return res.status(400).json({ error: 'User already exists with this email' });
    }

    // Hash password if provided
    let passwordHash = null;
    if (password) {
      const salt = await bcrypt.genSalt(10);
      passwordHash = await bcrypt.hash(password, salt);
    }

    const user = await db.createUser({
      tenant_id: tenantId,
      email,
      name,
      role: role || 'user',
      password_hash: passwordHash
    });

    res.status(201).json({
      id: user.id,
      tenant_id: user.tenant_id,
      email: user.email,
      name: user.name,
      role: user.role,
      status: 'active',
      created_at: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get user details (Admin)
adminApp.get('/api/tenants/:tenantId/users/:userId', async (req, res) => {
  try {
    const { tenantId, userId } = req.params;
    const user = await db.getUser(userId);

    if (!user || user.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { password_hash, ...userWithoutPassword } = user;
    res.json(userWithoutPassword);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update user (Admin)
adminApp.put('/api/tenants/:tenantId/users/:userId', async (req, res) => {
  try {
    const { tenantId, userId } = req.params;
    const { name, role, status, password } = req.body;

    const user = await db.getUser(userId);
    if (!user || user.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'User not found' });
    }

    const updates = {};
    if (name) updates.name = name;
    if (role) updates.role = role;
    if (status) updates.status = status;

    if (password) {
      const salt = await bcrypt.genSalt(10);
      updates.password_hash = await bcrypt.hash(password, salt);
    }

    await db.updateUser(userId, updates);
    const updated = await db.getUser(userId);
    const { password_hash, ...userWithoutPassword } = updated;

    res.json({ message: 'User updated successfully', user: userWithoutPassword });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete user (Admin)
adminApp.delete('/api/tenants/:tenantId/users/:userId', async (req, res) => {
  try {
    const { tenantId, userId } = req.params;
    const user = await db.getUser(userId);

    if (!user || user.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Delete user and associated API keys
    await db.dbRun('DELETE FROM api_keys WHERE user_id = ?', [userId]);
    await db.deleteUser(userId);

    res.json({ message: 'User deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// API KEYS MANAGEMENT
// ==================

// List API keys for tenant (Admin)
adminApp.get('/api/tenants/:tenantId/api-keys', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const tenant = await db.getTenant(tenantId);

    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    const keys = await db.listApiKeysByTenant(tenantId);
    res.json(keys);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create new API key (Admin)
adminApp.post('/api/tenants/:tenantId/api-keys', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { user_id, name } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'API key name is required' });
    }

    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    // Generate a random API key
    const crypto = require('crypto');
    const rawKey = crypto.randomBytes(32).toString('hex');
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');

    const apiKey = await db.createApiKey({
      tenant_id: tenantId,
      user_id,
      name,
      key_hash: keyHash
    });

    res.status(201).json({
      id: apiKey.id,
      name: apiKey.name,
      key: rawKey,
      note: 'Save this key securely. You won\'t be able to see it again.',
      created_at: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Revoke API key (Admin)
adminApp.delete('/api/tenants/:tenantId/api-keys/:keyId', async (req, res) => {
  try {
    const { tenantId, keyId } = req.params;
    const key = await db.getApiKey(keyId);

    if (!key || key.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'API key not found' });
    }

    await db.deleteApiKey(keyId);
    res.json({ message: 'API key revoked successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete field mapping configuration
adminApp.delete('/api/tenants/:tenantId/mappings/:configId', async (req, res) => {
  try {
    const { tenantId, configId } = req.params;

    // Verify tenant exists
    const tenant = await db.getTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    // Verify config exists and belongs to tenant
    const config = await db.getMapping(configId);
    if (!config || config.tenant_id !== tenantId) {
      return res.status(404).json({ success: false, error: 'Configuration not found' });
    }

    // Delete the config using database function
    await db.deleteMapping(configId);

    // Log the deletion
    await db.addSyncLog({
      tenant_id: tenantId,
      event_type: 'mapping_deleted',
      direction: 'admin',
      status: 'success',
      message: `Mapping deleted: ${config.jira_issue_type} ↔ ${config.xument_type}`
    });

    res.json({ success: true, message: 'Mapping deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Admin: Sync Links
adminApp.get('/sync-links/:tenantId', async (req, res) => {
  try {
    const tenant = await db.getTenant(req.params.tenantId);
    const links = await db.listSyncLinks(req.params.tenantId, null, 100, 0);
    res.render('sync-links', { tenant, links });
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
});

// Admin: Logs
adminApp.get('/logs/:tenantId', async (req, res) => {
  try {
    const tenant = await db.getTenant(req.params.tenantId);
    const logs = await db.getSyncLogs(req.params.tenantId, 200, 0);
    res.render('logs', { tenant, logs });
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
});

// Admin: All Logs
adminApp.get('/logs/all', async (req, res) => {
  try {
    // Get all logs from all tenants
    const allLogs = /*await db.getSyncLogs(null, 500, 0);*/[];
    res.render('logs', { tenant: { name: 'All Tenants' }, logs: allLogs });
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
});

// Admin: Settings
adminApp.get('/settings/:tenantId', async (req, res) => {
  try {
    const tenant = await db.getTenant(req.params.tenantId);
    const configs = await db.getIntegrationConfigs(req.params.tenantId);

    const baseUrl = process.env.BASE_URL || `https://formiraapi.dgpays.com`;

    const jiraWebhookUrl = WebhookProcessor.generateWebhookUrl(baseUrl, tenant.id, 'jira');
    const xurrentId = tenant.slug || tenant.id;
    const xurrentWebhookUrl = `${baseUrl}/api/webhooks/xurrent/${xurrentId}`;

    res.render('settings', {
      tenant,
      configs,
      jiraWebhookUrl,
      xurrentWebhookUrl,
      jiraSecretConfigured: !!tenant.jira_webhook_secret_encrypted,
      xurrentSecretConfigured: !!tenant.xurrent_webhook_secret_encrypted
    });
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
});

// Admin: Webhooks
adminApp.get('/webhooks/:tenantId', async (req, res) => {
  try {
    const tenant = await db.getTenant(req.params.tenantId);

    // If tenant not found, redirect to tenants page
    if (!tenant) {
      return res.redirect('/tenants');
    }

    const baseUrl = process.env.BASE_URL || `https://formiraapi.dgpays.com`;

    const jiraWebhookUrl = WebhookProcessor.generateWebhookUrl(baseUrl, tenant.id, 'jira');
    const xurrentId = tenant.slug || tenant.id;
    const xurrentWebhookUrl = `${baseUrl}/api/webhooks/xurrent/${xurrentId}`;

    res.render('webhooks', {
      tenant,
      jiraWebhookUrl,
      xurrentWebhookUrl,
      jiraSecretConfigured: !!tenant.jira_webhook_secret_encrypted,
      xurrentSecretConfigured: !!tenant.xurrent_webhook_secret_encrypted
    });
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
});

// Admin: Mappings Editor
adminApp.get('/mappings/:tenantId', async (req, res) => {
  try {
    const tenant = await db.getTenant(req.params.tenantId);

    // If tenant not found, redirect to tenants page
    if (!tenant) {
      return res.redirect('/tenants');
    }

    const mappings = await db.listMappings(req.params.tenantId, { limit: 100, offset: 0 });

    // Parse JSON fields for display
    const parsedMappings = mappings.map(m => ({
      ...m,
      field_mappings: typeof m.field_mappings === 'string' ? JSON.parse(m.field_mappings || '{}') : m.field_mappings,
      priority_mapping: typeof m.priority_mapping === 'string' ? JSON.parse(m.priority_mapping || '{}') : m.priority_mapping,
      status_mapping: typeof m.status_mapping === 'string' ? JSON.parse(m.status_mapping || '{}') : m.status_mapping
    }));

    res.render('mappings', { tenant, mappings: parsedMappings });
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
});

// API: Get all mappings for tenant
adminApp.get('/api/tenants/:tenantId/mappings', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { limit = 100, offset = 0, jira_type, xument_type } = req.query;

    const tenant = await db.getTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    const filters = {
      limit: parseInt(limit),
      offset: parseInt(offset),
      jira_type,
      xument_type
    };

    const mappings = await db.listMappings(tenantId, filters);
    const total = await db.dbGet('SELECT COUNT(*) as count FROM integration_configs WHERE tenant_id = ?', [tenantId]);

    res.json({
      success: true,
      mappings: mappings.map(m => ({
        ...m,
        field_mappings: typeof m.field_mappings === 'string' ? JSON.parse(m.field_mappings || '{}') : m.field_mappings,
        priority_mapping: typeof m.priority_mapping === 'string' ? JSON.parse(m.priority_mapping || '{}') : m.priority_mapping,
        status_mapping: typeof m.status_mapping === 'string' ? JSON.parse(m.status_mapping || '{}') : m.status_mapping
      })),
      total: total.count,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Get specific mapping
adminApp.get('/api/tenants/:tenantId/mappings/:mappingId', async (req, res) => {
  try {
    const { tenantId, mappingId } = req.params;

    const tenant = await db.getTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    const mapping = await db.getMapping(mappingId);
    if (!mapping || mapping.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'Mapping not found' });
    }

    res.json({
      success: true,
      mapping: {
        ...mapping,
        field_mappings: typeof mapping.field_mappings === 'string' ? JSON.parse(mapping.field_mappings || '{}') : mapping.field_mappings,
        priority_mapping: typeof mapping.priority_mapping === 'string' ? JSON.parse(mapping.priority_mapping || '{}') : mapping.priority_mapping,
        status_mapping: typeof mapping.status_mapping === 'string' ? JSON.parse(mapping.status_mapping || '{}') : mapping.status_mapping
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Update mapping
adminApp.put('/api/tenants/:tenantId/mappings/:mappingId', async (req, res) => {
  try {
    const { tenantId, mappingId } = req.params;
    const { field_mappings, priority_mapping, status_mapping, jira_issue_type, xument_type, sync_direction, auto_sync_enabled } = req.body;

    const tenant = await db.getTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    const mapping = await db.getMapping(mappingId);
    if (!mapping || mapping.tenant_id !== tenantId) {
      return res.status(404).json({ error: 'Mapping not found' });
    }

    const updates = {};
    if (jira_issue_type !== undefined) updates.jira_issue_type = jira_issue_type;
    if (xument_type !== undefined) updates.xument_type = xument_type;
    if (field_mappings !== undefined) updates.field_mappings = field_mappings;
    if (priority_mapping !== undefined) updates.priority_mapping = priority_mapping;
    if (status_mapping !== undefined) updates.status_mapping = status_mapping;
    if (sync_direction !== undefined) updates.sync_direction = sync_direction;
    if (auto_sync_enabled !== undefined) updates.auto_sync_enabled = auto_sync_enabled;

    const updated = await db.updateMapping(mappingId, updates);

    await db.addSyncLog({
      tenant_id: tenantId,
      event_type: 'mapping_updated',
      direction: 'admin',
      status: 'success',
      message: `Mapping updated: ${updated.jira_issue_type} ↔ ${updated.xument_type}`
    });

    res.json({
      success: true,
      message: 'Mapping updated successfully',
      mapping: {
        ...updated,
        field_mappings: typeof updated.field_mappings === 'string' ? JSON.parse(updated.field_mappings || '{}') : updated.field_mappings,
        priority_mapping: typeof updated.priority_mapping === 'string' ? JSON.parse(updated.priority_mapping || '{}') : updated.priority_mapping,
        status_mapping: typeof updated.status_mapping === 'string' ? JSON.parse(updated.status_mapping || '{}') : updated.status_mapping
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// AUTO-DETECTION API
// ==================

// API: Get available fields for auto-detection
adminApp.get('/api/tenants/:tenantId/mappings/auto-detect/fields', async (req, res) => {
  try {
    const { tenantId } = req.params;

    const tenant = await db.getTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    const detector = new FieldMappingAutoDetector();

    // Get standard fields from both systems
    const jiraFields = detector.getJiraStandardFields();
    const xumentFields = detector.getXumentStandardFields();

    res.json({
      success: true,
      jiraFields,
      xumentFields,
      standardFieldCount: {
        jira: Object.keys(jiraFields).length,
        xument: Object.keys(xumentFields).length
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Generate field mapping suggestions
adminApp.post('/api/tenants/:tenantId/mappings/auto-detect/suggest', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { jira_issue_type, xument_type, sync_direction = 'bidirectional' } = req.body;

    if (!jira_issue_type || !xument_type) {
      return res.status(400).json({ error: 'Missing required: jira_issue_type, xument_type' });
    }

    const tenant = await db.getTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    const detector = new FieldMappingAutoDetector();

    // Get fields
    const jiraFields = detector.getJiraStandardFields();
    const xumentFields = detector.getXumentStandardFields();

    // Generate suggestions
    const suggestion = detector.generateCompleteMapping(
      jiraFields,
      xumentFields,
      jira_issue_type,
      xument_type,
      sync_direction
    );

    res.json({
      success: true,
      suggestion,
      canApply: suggestion.confidence.overall >= 50
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Create mapping from auto-detection suggestion
adminApp.post('/api/tenants/:tenantId/mappings/auto-detect/apply', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const {
      suggestion,
      userConfirmed = true
    } = req.body;

    if (!suggestion) {
      return res.status(400).json({ error: 'Missing suggestion data' });
    }

    const tenant = await db.getTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    // Create mapping from suggestion
    const mappingData = {
      jira_issue_type: suggestion.jiraType,
      xument_type: suggestion.xumentType,
      sync_direction: suggestion.syncDirection,
      field_mappings: suggestion.fieldMappings,
      priority_mapping: suggestion.priorityMapping,
      status_mapping: suggestion.statusMapping,
      auto_sync_enabled: true
    };

    const { v4: uuid } = require('uuid');
    const mappingId = uuid();

    await db.dbRun(`
      INSERT INTO integration_configs 
      (id, tenant_id, jira_issue_type, xument_type, sync_direction, field_mappings, priority_mapping, status_mapping, auto_sync_enabled)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      mappingId,
      tenantId,
      mappingData.jira_issue_type,
      mappingData.xument_type,
      mappingData.sync_direction,
      JSON.stringify(mappingData.field_mappings),
      JSON.stringify(mappingData.priority_mapping),
      JSON.stringify(mappingData.status_mapping),
      1
    ]);

    // Log the action
    await db.addSyncLog({
      tenant_id: tenantId,
      event_type: 'mapping_auto_detected',
      direction: 'admin',
      status: 'success',
      message: `Auto-detected mapping created: ${mappingData.jira_issue_type} ↔ ${mappingData.xument_type} (Confidence: ${suggestion.confidence?.overall || 'unknown'}%)`
    });

    res.status(201).json({
      success: true,
      message: 'Mapping created from auto-detection',
      mappingId,
      mapping: mappingData,
      confidence: suggestion.confidence
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// ADMIN: CUSTOM WEBHOOK CRUD (mirrors apiApp routes for admin panel)
// NOTE: static segments (queue, dead-letter) must come before /:webhookId
// ==================

adminApp.get('/api/v1/tenants/:tenantId/webhooks', async (req, res) => {
  try {
    const webhooks = await db.listWebhooksByTenant(req.params.tenantId);
    res.json(webhooks);
  } catch (error) { res.status(500).json({ error: error.message }); }
});

adminApp.get('/api/v1/tenants/:tenantId/webhooks/queue', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { status, webhook_id, limit = 100, offset = 0 } = req.query;
    const filters = { limit: parseInt(limit), offset: parseInt(offset) };
    if (status) filters.status = status;
    if (webhook_id) filters.webhook_id = webhook_id;
    const items = await db.listQueuedWebhooks(tenantId, filters);
    res.json(items);
  } catch (error) { res.status(500).json({ error: error.message }); }
});

adminApp.get('/api/v1/tenants/:tenantId/webhooks/dead-letter', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { webhook_id, limit = 100, offset = 0 } = req.query;
    const filters = { limit: parseInt(limit), offset: parseInt(offset) };
    if (webhook_id) filters.webhook_id = webhook_id;
    const items = await db.getDeadLetterQueue(tenantId, filters);
    res.json(items);
  } catch (error) { res.status(500).json({ error: error.message }); }
});

adminApp.get('/api/v1/tenants/:tenantId/webhooks/:webhookId', async (req, res) => {
  try {
    const { tenantId, webhookId } = req.params;
    const webhook = await db.getWebhook(webhookId);
    if (!webhook || webhook.tenant_id !== tenantId) return res.status(404).json({ error: 'Webhook not found' });
    if (webhook.events) webhook.events = JSON.parse(webhook.events);
    if (webhook.headers) webhook.headers = JSON.parse(webhook.headers);
    res.json(webhook);
  } catch (error) { res.status(500).json({ error: error.message }); }
});

adminApp.post('/api/v1/tenants/:tenantId/webhooks', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { name, url, events, headers } = req.body;
    if (!name || !url || !events) return res.status(400).json({ error: 'Name, URL, and events are required' });
    const webhook = await db.createWebhook({
      tenant_id: tenantId, name, url,
      events: Array.isArray(events) ? events : events.split(',').map(e => e.trim()),
      headers: headers || {}, status: 'active'
    });
    res.status(201).json({ id: webhook.id, name: webhook.name, url: webhook.url, events: webhook.events, created_at: new Date().toISOString() });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

adminApp.put('/api/v1/tenants/:tenantId/webhooks/:webhookId', async (req, res) => {
  try {
    const { tenantId, webhookId } = req.params;
    const webhook = await db.getWebhook(webhookId);
    if (!webhook || webhook.tenant_id !== tenantId) return res.status(404).json({ error: 'Webhook not found' });
    const { name, url, events, headers, status } = req.body;
    const updates = {};
    if (name) updates.name = name;
    if (url) updates.url = url;
    if (events) updates.events = Array.isArray(events) ? events : events.split(',').map(e => e.trim());
    if (headers) updates.headers = headers;
    if (status) updates.status = status;
    await db.updateWebhook(webhookId, updates);
    res.json({ message: 'Webhook updated', webhook_id: webhookId });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

adminApp.delete('/api/v1/tenants/:tenantId/webhooks/:webhookId', async (req, res) => {
  try {
    const { tenantId, webhookId } = req.params;
    const webhook = await db.getWebhook(webhookId);
    if (!webhook || webhook.tenant_id !== tenantId) return res.status(404).json({ error: 'Webhook not found' });
    await db.deleteWebhook(webhookId);
    res.json({ message: 'Webhook deleted' });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

adminApp.post('/api/v1/tenants/:tenantId/webhooks/queue/:queueId/retry', async (req, res) => {
  try {
    const { queueId, tenantId } = req.params;
    const queueItem = await db.getQueuedWebhook(queueId);
    if (!queueItem || queueItem.tenant_id !== tenantId) return res.status(404).json({ error: 'Queue item not found' });
    const webhook = await db.getWebhook(queueItem.webhook_id);
    if (!webhook) return res.status(404).json({ error: 'Webhook not found' });
    let retryResult = { success: false, error: 'Webhook delivery failed' };
    try {
      const payload = typeof queueItem.payload === 'string' ? JSON.parse(queueItem.payload) : queueItem.payload;
      const headers = webhook.headers ? JSON.parse(webhook.headers) : {};
      const fetchRes = await fetch(webhook.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload) });
      retryResult = fetchRes.ok ? { success: true } : { success: false, error: `HTTP ${fetchRes.status}` };
    } catch (e) { retryResult = { success: false, error: e.message }; }
    const updated = await db.updateQueuedWebhookRetry(queueId, retryResult);
    res.json({ message: retryResult.success ? 'Webhook delivered successfully' : 'Retry recorded', item: updated });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

adminApp.post('/api/v1/tenants/:tenantId/webhooks/queue/:queueId/dead-letter', async (req, res) => {
  try {
    const { queueId, tenantId } = req.params;
    const { reason = 'Manual move to dead letter' } = req.body;
    const queueItem = await db.getQueuedWebhook(queueId);
    if (!queueItem || queueItem.tenant_id !== tenantId) return res.status(404).json({ error: 'Queue item not found' });
    const dlItem = await db.moveToDeadLetter(queueId, reason);
    res.json({ message: 'Moved to dead letter queue', item: dlItem });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// ==================
// WEBHOOK HANDLERS
// ==================

// Jira webhook
apiApp.post('/api/webhooks/jira/:tenantId', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const event = req.body;
    const signature = req.headers['x-hub-signature-256'];

    // Get tenant
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    // Validate signature if secret is configured
    if (tenant.jira_webhook_secret_encrypted) {
      const isValid = WebhookProcessor.validateJiraSignature(
        event,
        signature,
        tenant.jira_webhook_secret_encrypted
      );
      if (!isValid) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }
    }

    // Extract issue info
    if (!event.issue || !event.issue.key) {
      return res.status(200).json({ status: 'ignored', message: 'Invalid webhook format: missing issue key (Acked 200 to prevent retry storms)' });
    }

    const jiraKey = event.issue.key;
    const eventType = event.webhookEvent || 'issue_updated';

    // Process webhook asynchronously
    WebhookProcessor.processJiraWebhook(tenant, event).catch(error => {
      console.error('Async Jira webhook processing error:', error);
    });

    // Acknowledge receipt immediately (202 Accepted)
    res.status(202).json({
      status: 'queued',
      message: 'Webhook queued for processing',
      jira_key: jiraKey,
      event_type: eventType
    });
  } catch (error) {
    console.error('Webhook error:', error);
    res.status(500).json({ error: error.message });
  }
});

// 4me webhook
apiApp.post('/api/webhooks/xurrent/:tenantId', async (req, res) => {
  console.log(`📩 Incoming 4me Webhook for tenant: ${req.params.tenantId}`);
  try {
    const { tenantId } = req.params;
    const event = req.body;

    // Support lookup by UUID, xurrent_account_id, or slug
    let tenant = await db.getTenant(tenantId);
    if (!tenant) {
      tenant = await db.getTenantByXurrentAccountId(tenantId);
    }
    if (!tenant) {
      // Slug lookup - find the tenant ID first, then use getTenant for proper decryption
      const slugRow = await db.dbGet('SELECT id FROM tenants WHERE slug = ?', [tenantId]);
      if (slugRow) {
        tenant = await db.getTenant(slugRow.id);
      }
    }
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    // Log the event type for debugging
    console.log(`🔹 Event Type: ${event.event || 'unknown'}`);

    // Handle Webhook Verification Handshake IMMEDIATELY before anything else
    if (event.event === 'webhook.verify' && event.payload && event.payload.callback) {
      console.log('🔗 Verifying webhook callback: ' + event.payload.callback);
      try {
        const axios = require('axios');
        const https = require('https');
        const agent = new https.Agent({ rejectUnauthorized: false });

        let callbackUrl = event.payload.callback;
        let parsedUrl;
        
        try {
          parsedUrl = new URL(callbackUrl);
        } catch (e) {
          console.warn('Could not parse callback URL:', callbackUrl);
        }

        const originalHost = parsedUrl ? parsedUrl.hostname : 'selfservice-it.4metest.dgpays.com';

        // Rewrite the internal hostname to the DIRECT IP of the 4me APP Server (10.20.12.131)
        // ONLY for the test environment to bypass Load Balancer 503s. Prod should use standard DNS.
        if (originalHost === 'selfservice-it.4metest.dgpays.com') {
          callbackUrl = callbackUrl.replace(originalHost, '10.20.12.131');
        }

        console.log('🔄 Routing callback directly to IP: ' + callbackUrl);

        // We MUST set the Host header so the 4me Application Server knows which tenant we want
        const reqHeaders = {
          'Host': originalHost
        };

        // Try to call the callback, but don't crash if it fails (internal network issue)
        axios.get(callbackUrl, { httpsAgent: agent, timeout: 5000, proxy: false, headers: reqHeaders })
          .then(() => console.log('✅ Webhook successfully verified by 4me!'))
          .catch(e => {
            console.warn('⚠️ Callback call failed:', e.message);
            if (e.response) {
              console.warn('   Response Data:', e.response.data);
            }
          });

        // ALWAYS respond 200 to 4me for verification requests
        return res.status(200).json({ status: 'success', message: 'Webhook verified' });
      } catch (err) {
        console.error('❌ Verification logic error:', err.message);
        return res.status(200).json({ status: 'success', message: 'Verification handled' });
      }
    }

    const authHeader = req.headers['authorization'];
    // ... rest of the logic

    // Normalize 4me webhook payload (4me wraps data inside 'payload' object)
    if (event.payload && typeof event.payload === 'object') {
      Object.assign(event, event.payload);
    }
    
    console.log('📦 Raw Extracted Payload:', JSON.stringify(event, null, 2));

    // Force ID extraction
    if (!event.id) {
      event.id = event.object_id || event.request_id || event.incident_id || (event.payload && event.payload.request_id);
    }

    // Normalize Automation Rule payload fields
    // Automation rules send: description (note text), ticketnumber (Jira key), status
    if (event.description && typeof event.note === 'undefined') {
      event.note = event.description;
    }
    if (event.ticketnumber && !event.sourceID) {
      event.sourceID = event.ticketnumber;
    }

    // Extract internal flag from standard 4me note structures
    let isInternalNote = event.internal === true || String(event.internal).toLowerCase() === 'true';
    if (event.is_public !== undefined) {
      isInternalNote = String(event.is_public).toLowerCase() !== 'true';
    }
    if (event.note && typeof event.note === 'object') {
      // 4me standard webhook structure for notes
      isInternalNote = event.note.internal === true;
      event.note = event.note.text || event.note.html || '';
    }
    event.is_internal = isInternalNote;

    console.log(`📋 Parsed 4me Webhook → id: ${event.id || 'N/A'}, note: ${event.note ? event.note.substring(0, 50) + '...' : 'N/A'}, sourceID: ${event.sourceID || 'N/A'}, event: ${event.event || 'N/A'}`);

    // Filter: Only process webhooks that belong to this tenant's Jira project
    if (event.sourceID && tenant.jira_project_key) {
      if (!event.sourceID.startsWith(tenant.jira_project_key + '-')) {
        console.log(`🚫 Skipping: sourceID "${event.sourceID}" does not belong to project "${tenant.jira_project_key}"`);
        return res.status(200).json({ status: 'ignored', message: 'Not related to this tenant project' });
      }
    }

    if (!event.id) {
      console.warn('⚠️ 4me Webhook Payload MISSING ID. Full Payload:', JSON.stringify(req.body, null, 2));
      return res.status(200).json({ status: 'ignored', message: 'Invalid webhook format: missing id (Acked 200 to prevent retry storms)' });
    }

    // Process webhook asynchronously
    WebhookProcessor.process4meWebhook(tenant, event).catch(error => {
      console.error('Async 4me webhook processing error:', error);
    });

    // Acknowledge receipt immediately (202 Accepted)
    res.status(202).json({
      status: 'queued',
      message: 'Webhook queued for processing',
      record_id: event.id
    });
  } catch (error) {
    console.error('Webhook error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ==================
// WEBHOOK MANAGEMENT ENDPOINTS
// ==================

// Get webhook URLs and configuration
apiApp.get('/api/tenants/:tenantId/webhooks', async (req, res) => {
  try {
    const tenant = await db.getTenant(req.params.tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;

    res.json({
      jira: {
        url: WebhookProcessor.generateWebhookUrl(baseUrl, tenant.id, 'jira'),
        secret_configured: !!tenant.jira_webhook_secret_encrypted,
        last_event: null // Could be populated from logs
      },
      xurrent: {
        url: WebhookProcessor.generateWebhookUrl(baseUrl, tenant.id, 'xurrent'),
        secret_configured: !!tenant.xurrent_webhook_secret_encrypted,
        last_event: null // Could be populated from logs
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Generate new webhook secrets
adminApp.post('/api/tenants/:tenantId/webhooks/:platform/regenerate-secret', async (req, res) => {
  try {
    const { tenantId, platform } = req.params;
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    const newSecret = WebhookProcessor.generateWebhookSecret();

    if (platform === 'jira') {
      await db.updateTenant(tenantId, {
        jira_webhook_secret_encrypted: newSecret
      });
    } else if (platform === 'xurrent') {
      await db.updateTenant(tenantId, {
        xurrent_webhook_secret_encrypted: newSecret
      });
    } else {
      return res.status(400).json({ error: 'Invalid platform' });
    }

    // Log the action
    await db.addSyncLog({
      tenant_id: tenantId,
      event_type: 'webhook_configuration',
      direction: 'admin',
      status: 'success',
      message: `${platform} webhook secret regenerated`
    });

    res.json({
      success: true,
      message: `${platform} webhook secret regenerated`,
      secret: newSecret
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Test webhook delivery
adminApp.post('/api/tenants/:tenantId/webhooks/:platform/test', async (req, res) => {
  try {
    const { tenantId, platform } = req.params;
    const tenant = await db.getTenant(tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    let testPayload = {};
    const axios = require('axios');
    const EncryptionService = require('./services/encryptionService');
    const https = require('https');
    const agent = new https.Agent({ rejectUnauthorized: false });

    try {
      if (platform === 'jira') {
        let dcJiraToken = tenant.jira_api_token_encrypted;
        if (dcJiraToken && dcJiraToken.includes(':')) dcJiraToken = EncryptionService.decrypt(dcJiraToken);
        
        // Jira Live Test
        await axios.get(`${tenant.jira_host}/rest/api/3/myself`, {
          auth: { username: tenant.jira_email, password: dcJiraToken },
          httpsAgent: agent,
          timeout: 5000
        });
        testPayload = { message: 'Jira API bağlantısı başarılı!' };

      } else if (platform === 'xurrent') {
        let dcXurrent = tenant.xurrent_api_key_encrypted;
        if (dcXurrent && dcXurrent.includes(':')) {
          try { dcXurrent = EncryptionService.decrypt(dcXurrent); } catch (e) {}
        }
        
        const rawEndpoint = tenant.xurrent_api_endpoint || 'https://api.4me.com';
        const isCloudApi = rawEndpoint.includes('xurrent.com') || rawEndpoint.includes('4me.com');
        const endpoint = isCloudApi ? `${rawEndpoint}/v1` : rawEndpoint;
        
        // 4me Live Test
        await axios.get(`${endpoint}/account`, {
          headers: {
            'Authorization': `Bearer ${dcXurrent}`,
            'X-4me-Account': tenant.xurrent_account_id,
            'Content-Type': 'application/json'
          },
          httpsAgent: agent,
          timeout: 5000
        });
        testPayload = { message: '4me API bağlantısı başarılı!' };
      } else {
        return res.status(400).json({ error: 'Geçersiz platform' });
      }

      // Log success
      await db.addSyncLog({
        tenant_id: tenantId,
        event_type: 'webhook_test',
        direction: 'admin',
        status: 'success',
        message: `${platform === 'jira' ? 'Jira' : '4me'} bağlantısı test edildi (Başarılı)`
      });

      res.json({
        success: true,
        message: `${platform === 'jira' ? 'Jira' : '4me'} bağlantısı başarıyla test edildi!`,
        payload: testPayload
      });
    } catch (testError) {
      console.error(`Live Test Error for ${platform}:`, testError.message);
      
      // Log failure
      await db.addSyncLog({
        tenant_id: tenantId,
        event_type: 'webhook_test',
        direction: 'admin',
        status: 'error',
        message: `${platform} bağlantı testi başarısız: ${testError.response?.statusText || testError.message}`
      });

      return res.status(500).json({ 
        error: `Bağlantı başarısız: ${testError.response?.statusText || testError.message}` 
      });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================
// ERROR HANDLING
// ==================

apiApp.use((err, req, res, next) => {
  console.error('API Error:', err);
  res.status(500).json({ error: err.message });
});

adminApp.use((err, req, res, next) => {
  console.error('Admin Error:', err);
  res.status(500).send('Error: ' + err.message);
});

// ==================
// STARTUP
// ==================

async function startup() {
  try {
    console.log('\n🚀 DGPays Integration Platform v2.0.0\n');

    // Initialize database
    console.log('📦 Initializing PostgreSQL database...');
    await db.initializeDatabase();
    console.log('✓ Database ready\n');

    // Start webhook queue processor
    const webhookProcessor = require('./services/webhookQueueProcessor');
    webhookProcessor.start();

    // Start API server
    apiApp.listen(API_PORT, () => {
      console.log(`✓ API Server running on http://localhost:${API_PORT}`);
      console.log(`  - Webhooks: POST /api/webhooks/jira/:tenantId`);
      console.log(`  - Webhooks: POST /api/webhooks/xurrent/:tenantId`);
      console.log(`  - Health: GET /health`);
    });

    // Start Admin server
    adminApp.listen(ADMIN_PORT, () => {
      console.log(`✓ Admin Panel running on http://localhost:${ADMIN_PORT}`);
    });

    // Start scheduler if sync is enabled
    const pollingEnabled = process.env.POLLING_ENABLED !== 'false';
    const pollingInterval = parseInt(process.env.POLLING_INTERVAL_MINUTES) || 15;
    if (pollingEnabled) {
      await scheduler.start(pollingInterval);
      console.log(`✓ Sync Scheduler running (every ${pollingInterval} minutes)`);
    } else {
      console.log('ℹ️ Sync Scheduler disabled (POLLING_ENABLED=false)');
    }

    console.log('\n✅ Platform started successfully\n');
  } catch (error) {
    console.error('❌ Startup failed:', error.message);
    process.exit(1);
  }
}

// Begin startup
startup();

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('\n🛑 Shutting down...');
  await db.closeDatabase();
  process.exit(0);
});
