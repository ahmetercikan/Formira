/**
 * SQLite Database Service
 * Simple development database for DGPays Integration Platform
 */

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const EncryptionService = require('./encryptionService');

const dbPath = path.join(__dirname, '..', 'data', 'integration.db');

// Ensure data directory
const dataDir = path.dirname(dbPath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

let db = null;

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

async function initializeDatabase() {
  return new Promise((resolve, reject) => {
    db = new sqlite3.Database(dbPath, async (err) => {
      if (err) return reject(err);

      db.run('PRAGMA foreign_keys = ON');

      // Create tables if they don't exist
      try {
        // Create tables
        await dbRun(`
          CREATE TABLE IF NOT EXISTS tenants (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT UNIQUE,
            status TEXT DEFAULT 'active',
            sync_enabled BOOLEAN DEFAULT 1,
            polling_enabled BOOLEAN DEFAULT 1,
            jira_host TEXT,
            jira_email TEXT,
            jira_api_token_encrypted TEXT,
            jira_project_key TEXT,
            xurrent_account_id TEXT,
            xurrent_api_key_encrypted TEXT,
            xurrent_webhook_secret_encrypted TEXT,
            opetcrm_endpoint TEXT,
            opetcrm_username TEXT,
            opetcrm_password_encrypted TEXT,
            xurrent_service_instance_id TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        // Migration for existing tables: add columns if they don't exist
        try { await dbRun(`ALTER TABLE tenants ADD COLUMN xurrent_api_endpoint TEXT`); } catch (e) {}
        try { await dbRun(`ALTER TABLE tenants ADD COLUMN xurrent_service_instance_id TEXT`); } catch (e) {}

        await dbRun(`
          CREATE TABLE IF NOT EXISTS integration_configs (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            jira_issue_type TEXT,
            xument_type TEXT,
            field_mappings TEXT,
            priority_mapping TEXT,
            status_mapping TEXT,
            sync_direction TEXT DEFAULT 'jira_to_xument',
            auto_sync_enabled BOOLEAN DEFAULT 1,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS sync_links (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            jira_issue_key TEXT,
            jira_issue_id TEXT,
            xument_id TEXT,
            sync_status TEXT DEFAULT 'pending',
            last_sync_at TEXT,
            has_conflict BOOLEAN DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS sync_logs (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            event_type TEXT,
            direction TEXT,
            jira_issue_key TEXT,
            xument_id TEXT,
            status TEXT,
            message TEXT,
            error_message TEXT,
            request_payload TEXT,
            response_payload TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS retry_queue (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            sync_link_id TEXT,
            job_type TEXT,
            attempt_count INTEGER DEFAULT 0,
            next_retry_at TEXT,
            status TEXT DEFAULT 'pending',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS sync_mappings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            jira_key TEXT NOT NULL,
            xurrent_id TEXT NOT NULL,
            direction TEXT DEFAULT 'both',
            last_sync TEXT,
            status TEXT DEFAULT 'active',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(jira_key, xurrent_id)
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS sync_errors (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tenant_id TEXT,
            jira_key TEXT,
            xurrent_id TEXT,
            error_message TEXT,
            error_code TEXT,
            error_stack TEXT,
            retry_count INTEGER DEFAULT 0,
            resolved BOOLEAN DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS sync_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            jira_key TEXT,
            payload TEXT,
            error_message TEXT,
            retry_count INTEGER DEFAULT 0,
            next_retry_time TEXT,
            status TEXT DEFAULT 'pending',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            key TEXT UNIQUE NOT NULL,
            value TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS permissions (
            id TEXT PRIMARY KEY,
            name TEXT UNIQUE NOT NULL,
            description TEXT,
            category TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS role_permissions (
            id TEXT PRIMARY KEY,
            role TEXT NOT NULL,
            permission_id TEXT NOT NULL,
            tenant_id TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(role, permission_id, tenant_id),
            FOREIGN KEY(permission_id) REFERENCES permissions(id)
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            email TEXT NOT NULL,
            name TEXT NOT NULL,
            role TEXT DEFAULT 'user',
            status TEXT DEFAULT 'active',
            password_hash TEXT,
            last_login TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(tenant_id, email),
            FOREIGN KEY(tenant_id) REFERENCES tenants(id)
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS api_keys (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            user_id TEXT,
            name TEXT NOT NULL,
            key_hash TEXT NOT NULL,
            last_used TEXT,
            status TEXT DEFAULT 'active',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            expires_at TEXT,
            FOREIGN KEY(tenant_id) REFERENCES tenants(id),
            FOREIGN KEY(user_id) REFERENCES users(id)
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS webhooks (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            name TEXT NOT NULL,
            url TEXT NOT NULL,
            events TEXT NOT NULL,
            headers TEXT,
            status TEXT DEFAULT 'active',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(tenant_id) REFERENCES tenants(id)
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS webhook_logs (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            webhook_id TEXT NOT NULL,
            event TEXT,
            status TEXT,
            request_payload TEXT,
            response_status INTEGER,
            response_body TEXT,
            error_message TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(tenant_id) REFERENCES tenants(id),
            FOREIGN KEY(webhook_id) REFERENCES webhooks(id)
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS webhook_queue (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            webhook_id TEXT NOT NULL,
            log_id TEXT,
            event TEXT NOT NULL,
            payload TEXT NOT NULL,
            retry_count INTEGER DEFAULT 0,
            max_retries INTEGER DEFAULT 5,
            next_retry_at TEXT,
            last_error TEXT,
            status TEXT DEFAULT 'pending',
            exponential_backoff_multiplier REAL DEFAULT 2.0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(tenant_id) REFERENCES tenants(id),
            FOREIGN KEY(webhook_id) REFERENCES webhooks(id),
            FOREIGN KEY(log_id) REFERENCES webhook_logs(id)
          )
        `);

        await dbRun(`
          CREATE TABLE IF NOT EXISTS webhook_dead_letter (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            webhook_id TEXT NOT NULL,
            original_queue_id TEXT,
            event TEXT,
            payload TEXT,
            final_error TEXT,
            total_retry_attempts INTEGER DEFAULT 0,
            reason TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(tenant_id) REFERENCES tenants(id),
            FOREIGN KEY(webhook_id) REFERENCES webhooks(id),
            FOREIGN KEY(original_queue_id) REFERENCES webhook_queue(id)
          )
        `);

        // Initialize default permissions
        const permissions = [
          // User management
          { name: 'users.create', description: 'Create new users', category: 'Users' },
          { name: 'users.read', description: 'View users', category: 'Users' },
          { name: 'users.update', description: 'Edit users', category: 'Users' },
          { name: 'users.delete', description: 'Delete users', category: 'Users' },
          
          // Webhook management
          { name: 'webhooks.create', description: 'Create webhooks', category: 'Webhooks' },
          { name: 'webhooks.read', description: 'View webhooks', category: 'Webhooks' },
          { name: 'webhooks.update', description: 'Edit webhooks', category: 'Webhooks' },
          { name: 'webhooks.delete', description: 'Delete webhooks', category: 'Webhooks' },
          
          // Integration/Mapping
          { name: 'mappings.create', description: 'Create field mappings', category: 'Mappings' },
          { name: 'mappings.read', description: 'View mappings', category: 'Mappings' },
          { name: 'mappings.update', description: 'Edit mappings', category: 'Mappings' },
          { name: 'mappings.delete', description: 'Delete mappings', category: 'Mappings' },
          
          // Configuration
          { name: 'config.read', description: 'View configuration', category: 'Settings' },
          { name: 'config.update', description: 'Edit configuration', category: 'Settings' },
          
          // Logs and monitoring
          { name: 'logs.read', description: 'View logs', category: 'Monitoring' },
          { name: 'analytics.read', description: 'View analytics', category: 'Monitoring' }
        ];

        for (const perm of permissions) {
          const existing = await dbGet('SELECT id FROM permissions WHERE name = ?', [perm.name]);
          if (!existing) {
            const uuid = require('uuid').v4();
            await dbRun(
              'INSERT INTO permissions (id, name, description, category) VALUES (?, ?, ?, ?)',
              [uuid, perm.name, perm.description, perm.category]
            );
          }
        }

        // Initialize default role permissions
        const rolePermissions = [
          // Admin - all permissions
          { role: 'admin', permissions: permissions.map(p => p.name) },
          // User - read-only
          { role: 'user', permissions: ['users.read', 'webhooks.read', 'mappings.read', 'config.read', 'logs.read'] },
          // Viewer - view only
          { role: 'viewer', permissions: ['logs.read', 'analytics.read'] }
        ];

        for (const rolePerms of rolePermissions) {
          for (const permName of rolePerms.permissions) {
            const perm = await dbGet('SELECT id FROM permissions WHERE name = ?', [permName]);
            if (perm) {
              const existing = await dbGet(
                'SELECT id FROM role_permissions WHERE role = ? AND permission_id = ? AND tenant_id IS NULL',
                [rolePerms.role, perm.id]
              );
              if (!existing) {
                const uuid = require('uuid').v4();
                await dbRun(
                  'INSERT INTO role_permissions (id, role, permission_id, tenant_id) VALUES (?, ?, ?, NULL)',
                  [uuid, rolePerms.role, perm.id]
                );
              }
            }
          }
        }

        resolve(db);
      } catch (error) {
        reject(error);
      }
    });
  });
}

module.exports = {
  initializeDatabase,
  dbRun,
  dbGet,
  dbAll,

  // Tenants
  createTenant: async (data) => {
    const id = require('uuid').v4();
    await dbRun('INSERT INTO tenants (id, name, slug) VALUES (?, ?, ?)',
      [id, data.name, data.slug]);
    return { id, ...data };
  },

  getTenant: (id) => {
    return dbGet('SELECT * FROM tenants WHERE id = ?', [id]).then(tenant => {
      if (!tenant) return null;

      // Decrypt sensitive fields
      const fieldsToDecrypt = [
        'jira_api_token_encrypted',
        'xurrent_api_key_encrypted',
        'jira_webhook_secret_encrypted',
        'xurrent_webhook_secret_encrypted'
      ];

      const decryptedTenant = { ...tenant };
      fieldsToDecrypt.forEach(field => {
        if (decryptedTenant[field]) {
          try {
            decryptedTenant[field] = EncryptionService.decrypt(decryptedTenant[field]);
          } catch (error) {
            console.error(`Decryption error for ${field}:`, error);
            decryptedTenant[field] = null;
          }
        }
      });

      return decryptedTenant;
    });
  },

  getTenantByXurrentAccountId: (accountId) => {
    return dbGet('SELECT * FROM tenants WHERE xurrent_account_id = ?', [accountId]).then(tenant => {
      if (!tenant) return null;
      const fieldsToDecrypt = ['jira_api_token_encrypted', 'xurrent_api_key_encrypted', 'jira_webhook_secret_encrypted', 'xurrent_webhook_secret_encrypted'];
      const decryptedTenant = { ...tenant };
      fieldsToDecrypt.forEach(field => {
        if (decryptedTenant[field]) {
          try { decryptedTenant[field] = EncryptionService.decrypt(decryptedTenant[field]); }
          catch (error) { console.error(`Decryption error for ${field}:`, error); decryptedTenant[field] = null; }
        }
      });
      return decryptedTenant;
    });
  },

  listTenants: (limit = 100, offset = 0) =>
    dbAll('SELECT * FROM tenants LIMIT ? OFFSET ?', [limit, offset]).then(tenants => {
      // Don't decrypt for list, just check if configured
      return tenants.map(t => ({
        ...t,
        jira_api_token_encrypted: t.jira_api_token_encrypted ? '[CONFIGURED]' : null,
        xurrent_api_key_encrypted: t.xurrent_api_key_encrypted ? '[CONFIGURED]' : null,
        jira_webhook_secret_encrypted: t.jira_webhook_secret_encrypted ? '[CONFIGURED]' : null,
        xurrent_webhook_secret_encrypted: t.xurrent_webhook_secret_encrypted ? '[CONFIGURED]' : null,
        opetcrm_password_encrypted: t.opetcrm_password_encrypted ? '[CONFIGURED]' : null
      }));
    }),

  listTenantsInternal: (limit = 100, offset = 0) =>
    dbAll('SELECT * FROM tenants LIMIT ? OFFSET ?', [limit, offset]).then(tenants => {
      const fieldsToDecrypt = [
        'jira_api_token_encrypted',
        'xurrent_api_key_encrypted',
        'jira_webhook_secret_encrypted',
        'xurrent_webhook_secret_encrypted',
        'opetcrm_password_encrypted'
      ];
      return tenants.map(t => {
        const decryptedTenant = { ...t };
        fieldsToDecrypt.forEach(field => {
          if (decryptedTenant[field]) {
            try {
              decryptedTenant[field] = EncryptionService.decrypt(decryptedTenant[field]);
            } catch (error) {
              console.error(`Decryption error for ${field} (tenant ${t.id}):`, error.message);
              decryptedTenant[field] = null;
            }
          }
        });
        return decryptedTenant;
      });
    }),

  updateTenant: (id, updates) => {
    // Allowed columns whitelist to prevent SQL injection
    const allowedColumns = [
      'name', 'slug', 'status', 'sync_enabled', 'polling_enabled',
      'jira_host', 'jira_email', 'jira_api_token_encrypted', 'jira_project_key',
      'xurrent_account_id', 'xurrent_api_key_encrypted', 'xurrent_api_endpoint',
      'jira_webhook_secret_encrypted', 'xurrent_webhook_secret_encrypted', 'xurrent_service_instance_id',
      'opetcrm_endpoint', 'opetcrm_username', 'opetcrm_password_encrypted'
    ];

    // Encrypt sensitive fields
    const fieldsToEncrypt = [
      'jira_api_token_encrypted',
      'xurrent_api_key_encrypted',
      'jira_webhook_secret_encrypted',
      'xurrent_webhook_secret_encrypted',
      'opetcrm_password_encrypted'
    ];

    const encryptedUpdates = {};
    // Only allow whitelisted columns
    Object.keys(updates).forEach(key => {
      if (allowedColumns.includes(key)) {
        encryptedUpdates[key] = updates[key];
      }
    });

    fieldsToEncrypt.forEach(field => {
      if (encryptedUpdates[field] && !encryptedUpdates[field].includes(':')) {
        try {
          encryptedUpdates[field] = EncryptionService.encrypt(encryptedUpdates[field]);
        } catch (error) {
          console.error(`Encryption error for ${field}:`, error);
        }
      }
    });

    const keys = Object.keys(encryptedUpdates);
    if (keys.length === 0) return Promise.resolve();
    const sql = `UPDATE tenants SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`;
    return dbRun(sql, [...Object.values(encryptedUpdates), id]);
  },

  // Integration configs
  createIntegrationConfig: (tenantId, config) => {
    const id = require('uuid').v4();
    return dbRun(`
      INSERT INTO integration_configs 
      (id, tenant_id, jira_issue_type, xument_type, field_mappings, priority_mapping, status_mapping)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [id, tenantId, config.jira_issue_type, config.xument_type,
      JSON.stringify(config.field_mappings || {}),
      JSON.stringify(config.priority_mapping || {}),
      JSON.stringify(config.status_mapping || {})]);
  },

  getIntegrationConfigs: (tenantId) =>
    dbAll('SELECT * FROM integration_configs WHERE tenant_id = ?', [tenantId]),

  // Sync links
  createSyncLink: (tenantId, link) => {
    const id = require('uuid').v4();
    return dbRun(`
      INSERT INTO sync_links (id, tenant_id, jira_issue_key, jira_issue_id, xument_id)
      VALUES (?, ?, ?, ?, ?)
    `, [id, tenantId, link.jira_issue_key, link.jira_issue_id, link.xument_id]);
  },

  getSyncLink: (tenantId, jiraKey) =>
    dbGet('SELECT * FROM sync_links WHERE tenant_id = ? AND jira_issue_key = ?',
      [tenantId, jiraKey]),

  deleteSyncLinkByJiraKey: (tenantId, jiraKey) =>
    dbRun('DELETE FROM sync_links WHERE tenant_id = ? AND jira_issue_key = ?',
      [tenantId, jiraKey]),

  getSyncLinkByRecord: (tenantId, recordId, platform) => {
    if (platform === '4me' || platform === 'xurrent') {
      return dbGet('SELECT * FROM sync_links WHERE tenant_id = ? AND xument_id = ?',
        [tenantId, String(recordId)]);
    }
    return dbGet('SELECT * FROM sync_links WHERE tenant_id = ? AND jira_issue_key = ?',
      [tenantId, recordId]);
  },

  getSyncLinkByIssue: (tenantId, jiraKey, platform) => {
    if (platform === 'jira') {
      return dbGet('SELECT * FROM sync_links WHERE tenant_id = ? AND jira_issue_key = ?',
        [tenantId, jiraKey]);
    } else {
      return dbGet('SELECT * FROM sync_links WHERE tenant_id = ? AND jira_issue_key = ?',
        [tenantId, jiraKey]);
    }
  },

  getSyncLinkById: (id) => dbGet('SELECT * FROM sync_links WHERE id = ?', [id]),

  updateSyncLink: (id, updates) => {
    // Allowed columns whitelist
    const allowedColumns = [
      'jira_issue_key', 'jira_issue_id', 'xument_id', 'sync_status',
      'last_sync_at', 'has_conflict', 'last_sync_direction'
    ];
    const safeUpdates = {};
    Object.keys(updates).forEach(key => {
      if (allowedColumns.includes(key)) {
        safeUpdates[key] = updates[key];
      }
    });
    const keys = Object.keys(safeUpdates);
    if (keys.length === 0) return Promise.resolve();
    const sql = `UPDATE sync_links SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`;
    return dbRun(sql, [...Object.values(safeUpdates), id]);
  },

  listSyncLinks: (tenantId, status = null, limit = 100, offset = 0) => {
    let sql = 'SELECT * FROM sync_links WHERE tenant_id = ?';
    let params = [tenantId];
    if (status) {
      sql += ' AND sync_status = ?';
      params.push(status);
    }
    sql += ' LIMIT ? OFFSET ?';
    params.push(limit, offset);
    return dbAll(sql, params);
  },

  // Logs
  addSyncLog: (log) => {
    const id = require('uuid').v4();
    return dbRun(`
      INSERT INTO sync_logs 
      (id, tenant_id, event_type, direction, jira_issue_key, xument_id, status, message, request_payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      id,
      log.tenant_id,
      log.event_type,
      log.direction,
      log.jira_issue_key || null,
      log.xument_id || null,
      log.status,
      log.message || null,
      log.request_payload ? JSON.stringify(log.request_payload) : null
    ]).then(() => id);
  },

  updateSyncLog: (id, updates) => {
    const allowedColumns = ['event_type', 'direction', 'jira_issue_key', 'xument_id', 'status', 'message', 'error_message', 'request_payload', 'response_payload'];
    const safeUpdates = {};
    Object.keys(updates).forEach(key => {
      if (allowedColumns.includes(key)) {
        safeUpdates[key] = updates[key];
      }
    });
    const keys = Object.keys(safeUpdates);
    if (keys.length === 0) return Promise.resolve();
    const values = keys.map(k => safeUpdates[k]);
    const sql = `UPDATE sync_logs SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`;
    return dbRun(sql, [...values, id]);
  },

  getSyncLogs: (tenantId, limit = 100, offset = 0) =>
    dbAll('SELECT * FROM sync_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?',
      [tenantId, limit, offset]),

  getSyncStats: async (tenantId, hoursBack = 24) => {
    const result = await dbGet(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as successful,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM sync_logs
      WHERE tenant_id = ? AND created_at > datetime('now', '-' || ? || ' hours')
    `, [tenantId, hoursBack]);
    return result || { total: 0, successful: 0, failed: 0 };
  },

  // Retry queue
  addToRetryQueue: (tenantId, retry) => {
    const id = require('uuid').v4();
    return dbRun(`
      INSERT INTO retry_queue (id, tenant_id, sync_link_id, job_type, next_retry_at)
      VALUES (?, ?, ?, ?, ?)
    `, [id, tenantId, retry.sync_link_id, retry.job_type, retry.next_retry_at]);
  },

  getRetryQueue: (tenantId, limit = 50) =>
    dbAll(`
      SELECT * FROM retry_queue
      WHERE tenant_id = ? AND status = 'pending' AND next_retry_at <= datetime('now')
      LIMIT ?
    `, [tenantId, limit]),

  updateRetryQueueItem: (id, updates) => {
    const keys = Object.keys(updates);
    const sql = `UPDATE retry_queue SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`;
    return dbRun(sql, [...Object.values(updates), id]);
  },

  getRetryStats: async (tenantId) => {
    const result = await dbGet(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as successful,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM retry_queue WHERE tenant_id = ?
    `, [tenantId]);
    return result || { total: 0, pending: 0, successful: 0, failed: 0 };
  },

  // Sync errors
  addSyncError: (jiraKey, xurrentId, errorMessage, errorCode, errorStack, tenantId = null) => {
    return dbRun(`
      INSERT INTO sync_errors 
      (tenant_id, jira_key, xurrent_id, error_message, error_code, error_stack)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [tenantId, jiraKey, xurrentId || null, errorMessage, errorCode || null, errorStack || null]);
  },

  getSyncErrors: (tenantId = null, limit = 50) => {
    if (tenantId) {
      return dbAll('SELECT * FROM sync_errors WHERE tenant_id = ? AND resolved = 0 ORDER BY created_at DESC LIMIT ?', [tenantId, limit]);
    }
    return dbAll('SELECT * FROM sync_errors WHERE resolved = 0 ORDER BY created_at DESC LIMIT ?', [limit]);
  },

  getFailedSyncs: (days = 7, limit = 100) => {
    return dbAll(`
      SELECT * FROM sync_errors
      WHERE resolved = 0 AND created_at > datetime('now', '-' || ? || ' days')
      ORDER BY created_at DESC LIMIT ?
    `, [days, limit]);
  },

  resolveSyncError: (id) => {
    return dbRun('UPDATE sync_errors SET resolved = 1 WHERE id = ?', [id]);
  },

  // Sync mappings (used by xurrentService)
  getSyncMapping: (field, value) => {
    return dbGet(`SELECT * FROM sync_mappings WHERE ${field} = ?`, [value]);
  },

  upsertSyncMapping: (jiraKey, xurrentId, direction = 'both') => {
    return dbRun(`
      INSERT OR REPLACE INTO sync_mappings (jira_key, xurrent_id, direction, last_sync, status)
      VALUES (?, ?, ?, datetime('now'), 'active')
    `, [jiraKey, xurrentId, direction]);
  },

  // Users management
  createUser: async (data) => {
    const { v4: uuid } = require('uuid');
    const id = uuid();
    await dbRun(
      'INSERT INTO users (id, tenant_id, email, name, role, password_hash) VALUES (?, ?, ?, ?, ?, ?)',
      [id, data.tenant_id, data.email, data.name, data.role || 'user', data.password_hash || null]
    );
    return { id, ...data };
  },

  getUser: (id) => dbGet('SELECT * FROM users WHERE id = ?', [id]),

  getUserByEmail: (email, tenantId) => 
    dbGet('SELECT * FROM users WHERE email = ? AND tenant_id = ?', [email, tenantId]),

  listUsersByTenant: (tenantId, limit = 100, offset = 0) =>
    dbAll('SELECT id, tenant_id, email, name, role, status, last_login, created_at FROM users WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?', [tenantId, limit, offset]),

  updateUser: (userId, updates) => {
    const fields = Object.keys(updates).filter(k => k !== 'id' && k !== 'tenant_id');
    const values = fields.map(k => updates[k]);
    values.push(userId);
    
    if (fields.length === 0) return Promise.resolve();
    
    const setClause = fields.map(f => `${f} = ?`).join(', ');
    return dbRun(
      `UPDATE users SET ${setClause}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  deleteUser: (userId) => 
    dbRun('DELETE FROM users WHERE id = ?', [userId]),

  updateLastLogin: (userId) =>
    dbRun('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?', [userId]),

  // API Keys management
  createApiKey: async (data) => {
    const { v4: uuid } = require('uuid');
    const id = uuid();
    const expiresAt = data.expires_at || null; // Allow custom expiry, or null for no expiry
    await dbRun(
      'INSERT INTO api_keys (id, tenant_id, user_id, name, key_hash, status, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, data.tenant_id, data.user_id || null, data.name, data.key_hash, 'active', expiresAt]
    );
    return { id, ...data, expires_at: expiresAt };
  },

  getApiKey: (id) => dbGet('SELECT * FROM api_keys WHERE id = ?', [id]),

  getApiKeyByKeyHash: (keyHash) => dbGet('SELECT * FROM api_keys WHERE key_hash = ?', [keyHash]),

  listApiKeysByTenant: (tenantId, limit = 100, offset = 0) =>
    dbAll('SELECT id, tenant_id, user_id, name, status, last_used, created_at, expires_at FROM api_keys WHERE tenant_id = ? AND status = "active" ORDER BY created_at DESC LIMIT ? OFFSET ?', [tenantId, limit, offset]),

  updateApiKey: (keyId, updates) => {
    const fields = Object.keys(updates).filter(k => k !== 'id' && k !== 'tenant_id' && k !== 'key_hash');
    const values = fields.map(k => updates[k]);
    values.push(keyId);
    
    if (fields.length === 0) return Promise.resolve();
    
    const setClause = fields.map(f => `${f} = ?`).join(', ');
    return dbRun(
      `UPDATE api_keys SET ${setClause} WHERE id = ?`,
      values
    );
  },

  deleteApiKey: (keyId) =>
    dbRun('UPDATE api_keys SET status = "revoked" WHERE id = ?', [keyId]),

  // Check if an API key is expired
  isApiKeyExpired: (key) => {
    if (!key || !key.expires_at) return false;
    return new Date(key.expires_at) < new Date();
  },

  // Rotate API key (revoke old, create new with same properties)
  rotateApiKey: async (data) => {
    const crypto = require('crypto');
    const { v4: uuid } = require('uuid');
    
    const oldKey = await dbGet('SELECT * FROM api_keys WHERE id = ?', [data.old_key_id]);
    if (!oldKey) {
      throw new Error('Original API key not found');
    }

    // Revoke old key
    await dbRun('UPDATE api_keys SET status = ? WHERE id = ?', ['rotated', oldKey.id]);

    // Create new key with same name and properties
    const newKeyId = uuid();
    const rawKey = crypto.randomBytes(32).toString('hex');
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
    const expiresAt = data.expires_at || null;

    await dbRun(
      'INSERT INTO api_keys (id, tenant_id, user_id, name, key_hash, status, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [newKeyId, oldKey.tenant_id, oldKey.user_id, oldKey.name, keyHash, 'active', expiresAt]
    );

    return {
      old_key_id: oldKey.id,
      new_key_id: newKeyId,
      key: rawKey, // Return raw key only once
      name: oldKey.name,
      expires_at: expiresAt,
      created_at: new Date().toISOString()
    };
  },

  // Set expiry for an existing API key
  setApiKeyExpiry: (keyId, expiresAt) =>
    dbRun('UPDATE api_keys SET expires_at = ? WHERE id = ?', [expiresAt, keyId]),

  // Get all API keys including rotated/expired ones (for audit)
  listAllApiKeysByTenant: (tenantId, limit = 100, offset = 0) =>
    dbAll('SELECT id, tenant_id, user_id, name, status, last_used, created_at, expires_at FROM api_keys WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?', [tenantId, limit, offset]),

  updateApiKeyLastUsed: (keyId) =>
    dbRun('UPDATE api_keys SET last_used = CURRENT_TIMESTAMP WHERE id = ?', [keyId]),

  // ==================
  // WEBHOOK MANAGEMENT
  // ==================

  createWebhook: async (data) => {
    const { v4: uuid } = require('uuid');
    const id = uuid();
    const events = Array.isArray(data.events) ? JSON.stringify(data.events) : data.events;
    const headers = data.headers ? JSON.stringify(data.headers) : null;
    
    await dbRun(
      'INSERT INTO webhooks (id, tenant_id, name, url, events, headers, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, data.tenant_id, data.name, data.url, events, headers, data.status || 'active']
    );
    return { id, ...data };
  },

  getWebhook: (id) => dbGet('SELECT * FROM webhooks WHERE id = ?', [id]),

  listWebhooksByTenant: (tenantId, limit = 100, offset = 0) =>
    dbAll('SELECT id, name, url, events, status, created_at, updated_at FROM webhooks WHERE tenant_id = ? AND status = "active" ORDER BY created_at DESC LIMIT ? OFFSET ?', [tenantId, limit, offset]),

  updateWebhook: async (id, updates) => {
    const fields = Object.keys(updates).filter(k => k !== 'id' && k !== 'tenant_id');
    
    // Handle JSON fields
    if (updates.events && Array.isArray(updates.events)) {
      updates.events = JSON.stringify(updates.events);
    }
    if (updates.headers && typeof updates.headers === 'object') {
      updates.headers = JSON.stringify(updates.headers);
    }

    const values = fields.map(k => updates[k]);
    values.push(new Date().toISOString()); // updated_at
    values.push(id);

    if (fields.length === 0) return Promise.resolve();

    const setClause = fields.map(f => `${f} = ?`).join(', ');
    return dbRun(
      `UPDATE webhooks SET ${setClause}, updated_at = ? WHERE id = ?`,
      values
    );
  },

  deleteWebhook: (id) =>
    dbRun('UPDATE webhooks SET status = "deleted" WHERE id = ?', [id]),

  createWebhookLog: async (data) => {
    const { v4: uuid } = require('uuid');
    const id = uuid();
    
    await dbRun(
      'INSERT INTO webhook_logs (id, tenant_id, webhook_id, event, status, request_payload, response_status, response_body, error_message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, data.tenant_id, data.webhook_id, data.event, data.status, data.request_payload || null, data.response_status || null, data.response_body || null, data.error_message || null]
    );
    return { id, ...data };
  },

  getWebhookLogs: (webhookId, limit = 100, offset = 0) =>
    dbAll('SELECT * FROM webhook_logs WHERE webhook_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?', [webhookId, limit, offset]),

  // Webhook Queue Management (for retries)
  enqueueWebhookRetry: async (data) => {
    const { v4: uuid } = require('uuid');
    const id = uuid();
    const payload = typeof data.payload === 'string' ? data.payload : JSON.stringify(data.payload || {});
    const nextRetryAt = new Date(Date.now() + 5000).toISOString(); // Retry after 5 seconds initially
    
    await dbRun(
      'INSERT INTO webhook_queue (id, tenant_id, webhook_id, log_id, event, payload, retry_count, max_retries, next_retry_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, data.tenant_id, data.webhook_id, data.log_id || null, data.event, payload, 0, data.max_retries || 5, nextRetryAt, 'pending']
    );
    return { id, ...data, status: 'pending', retry_count: 0 };
  },

  getQueuedWebhook: (queueId) =>
    dbGet('SELECT * FROM webhook_queue WHERE id = ?', [queueId]),

  listQueuedWebhooks: (tenantId, filters = {}) => {
    let query = 'SELECT * FROM webhook_queue WHERE tenant_id = ?';
    const params = [tenantId];

    if (filters.status) {
      query += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters.webhook_id) {
      query += ' AND webhook_id = ?';
      params.push(filters.webhook_id);
    }

    query += ' ORDER BY next_retry_at ASC LIMIT ? OFFSET ?';
    params.push(filters.limit || 100);
    params.push(filters.offset || 0);

    return dbAll(query, params);
  },

  updateQueuedWebhookRetry: async (queueId, retryResult) => {
    const queueItem = await dbGet('SELECT * FROM webhook_queue WHERE id = ?', [queueId]);
    if (!queueItem) throw new Error('Queue item not found');

    const newRetryCount = queueItem.retry_count + 1;
    const backoffMultiplier = queueItem.exponential_backoff_multiplier || 2.0;
    const baseDelay = 5000; // 5 seconds
    const nextDelay = baseDelay * Math.pow(backoffMultiplier, newRetryCount);
    const nextRetryAt = new Date(Date.now() + nextDelay).toISOString();

    const status = retryResult.success ? 'succeeded' : (newRetryCount >= queueItem.max_retries ? 'failed' : 'pending');
    const lastError = retryResult.error || null;

    await dbRun(
      'UPDATE webhook_queue SET retry_count = ?, next_retry_at = ?, status = ?, last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newRetryCount, status === 'pending' ? nextRetryAt : null, status, lastError, queueId]
    );

    return { id: queueId, ...queueItem, retry_count: newRetryCount, status, last_error: lastError };
  },

  moveToDeadLetter: async (queueId, reason) => {
    const { v4: uuid } = require('uuid');
    const queueItem = await dbGet('SELECT * FROM webhook_queue WHERE id = ?', [queueId]);
    if (!queueItem) throw new Error('Queue item not found');

    const dlId = uuid();
    await dbRun(
      'INSERT INTO webhook_dead_letter (id, tenant_id, webhook_id, original_queue_id, event, payload, final_error, total_retry_attempts, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [dlId, queueItem.tenant_id, queueItem.webhook_id, queueId, queueItem.event, queueItem.payload, queueItem.last_error || null, queueItem.retry_count, reason]
    );

    await dbRun('UPDATE webhook_queue SET status = ? WHERE id = ?', ['dead_letter', queueId]);
    return { id: dlId, ...queueItem };
  },

  getDeadLetterQueue: (tenantId, filters = {}) => {
    let query = 'SELECT * FROM webhook_dead_letter WHERE tenant_id = ?';
    const params = [tenantId];

    if (filters.webhook_id) {
      query += ' AND webhook_id = ?';
      params.push(filters.webhook_id);
    }

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(filters.limit || 100);
    params.push(filters.offset || 0);

    return dbAll(query, params);
  },

  getPendingRetries: (limit = 10) =>
    dbAll('SELECT * FROM webhook_queue WHERE status = ? AND next_retry_at <= CURRENT_TIMESTAMP ORDER BY next_retry_at ASC LIMIT ?', ['pending', limit]),

  // Permissions management
  createPermission: async (data) => {
    const { v4: uuid } = require('uuid');
    const id = uuid();
    await dbRun(
      'INSERT INTO permissions (id, name, description, category) VALUES (?, ?, ?, ?)',
      [id, data.name, data.description || null, data.category || null]
    );
    return { id, ...data };
  },

  getPermission: (id) => dbGet('SELECT * FROM permissions WHERE id = ?', [id]),

  getPermissionByName: (name) => dbGet('SELECT * FROM permissions WHERE name = ?', [name]),

  listPermissions: () => dbAll('SELECT * FROM permissions ORDER BY category, name'),

  // Role permissions
  assignPermissionToRole: async (role, permissionId, tenantId = null) => {
    const { v4: uuid } = require('uuid');
    const id = uuid();
    await dbRun(
      'INSERT OR IGNORE INTO role_permissions (id, role, permission_id, tenant_id) VALUES (?, ?, ?, ?)',
      [id, role, permissionId, tenantId]
    );
  },

  removePermissionFromRole: (role, permissionId, tenantId = null) => {
    if (tenantId) {
      return dbRun(
        'DELETE FROM role_permissions WHERE role = ? AND permission_id = ? AND tenant_id = ?',
        [role, permissionId, tenantId]
      );
    }
    return dbRun(
      'DELETE FROM role_permissions WHERE role = ? AND permission_id = ? AND tenant_id IS NULL',
      [role, permissionId]
    );
  },

  getRolePermissions: (role, tenantId = null) => {
    if (tenantId) {
      return dbAll(
        `SELECT p.* FROM permissions p 
         JOIN role_permissions rp ON p.id = rp.permission_id 
         WHERE rp.role = ? AND (rp.tenant_id = ? OR rp.tenant_id IS NULL)`,
        [role, tenantId]
      );
    }
    return dbAll(
      `SELECT p.* FROM permissions p 
       JOIN role_permissions rp ON p.id = rp.permission_id 
       WHERE rp.role = ? AND rp.tenant_id IS NULL`,
      [role]
    );
  },

  hasPermission: async (role, permissionName, tenantId = null) => {
    // First get the permission by name
    const permission = await dbGet('SELECT * FROM permissions WHERE name = ?', [permissionName]);
    if (!permission) return false;

    if (tenantId) {
      const result = await dbGet(
        `SELECT id FROM role_permissions 
         WHERE role = ? AND permission_id = ? AND (tenant_id = ? OR tenant_id IS NULL)`,
        [role, permission.id, tenantId]
      );
      return !!result;
    }

    const result = await dbGet(
      `SELECT id FROM role_permissions 
       WHERE role = ? AND permission_id = ? AND tenant_id IS NULL`,
      [role, permission.id]
    );
    return !!result;
  },

  // Field Mapping operations
  getMapping: (id) => {
    return dbGet('SELECT * FROM integration_configs WHERE id = ?', [id]);
  },

  listMappings: (tenantId, filters = {}) => {
    let query = 'SELECT * FROM integration_configs WHERE tenant_id = ?';
    const params = [tenantId];

    if (filters.jira_type) {
      query += ' AND jira_issue_type LIKE ?';
      params.push('%' + filters.jira_type + '%');
    }

    if (filters.xument_type) {
      query += ' AND xument_type LIKE ?';
      params.push('%' + filters.xument_type + '%');
    }

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(filters.limit || 100);
    params.push(filters.offset || 0);

    return dbAll(query, params);
  },

  updateMapping: async (id, updates) => {
    const { v4: uuid } = require('uuid');
    
    // Get current mapping first
    const mapping = await dbGet('SELECT * FROM integration_configs WHERE id = ?', [id]);
    if (!mapping) throw new Error('Mapping not found');

    // Prepare update query
    const updateFields = [];
    const params = [];

    if (updates.jira_issue_type !== undefined) {
      updateFields.push('jira_issue_type = ?');
      params.push(updates.jira_issue_type);
    }

    if (updates.xument_type !== undefined) {
      updateFields.push('xument_type = ?');
      params.push(updates.xument_type);
    }

    if (updates.field_mappings !== undefined) {
      updateFields.push('field_mappings = ?');
      params.push(typeof updates.field_mappings === 'string' 
        ? updates.field_mappings 
        : JSON.stringify(updates.field_mappings));
    }

    if (updates.priority_mapping !== undefined) {
      updateFields.push('priority_mapping = ?');
      params.push(typeof updates.priority_mapping === 'string'
        ? updates.priority_mapping
        : JSON.stringify(updates.priority_mapping));
    }

    if (updates.status_mapping !== undefined) {
      updateFields.push('status_mapping = ?');
      params.push(typeof updates.status_mapping === 'string'
        ? updates.status_mapping
        : JSON.stringify(updates.status_mapping));
    }

    if (updates.sync_direction !== undefined) {
      updateFields.push('sync_direction = ?');
      params.push(updates.sync_direction);
    }

    if (updates.auto_sync_enabled !== undefined) {
      updateFields.push('auto_sync_enabled = ?');
      params.push(updates.auto_sync_enabled ? 1 : 0);
    }

    if (updateFields.length === 0) {
      return mapping;
    }

    params.push(id);
    await dbRun(
      `UPDATE integration_configs SET ${updateFields.join(', ')} WHERE id = ?`,
      params
    );

    return await dbGet('SELECT * FROM integration_configs WHERE id = ?', [id]);
  },

  deleteMapping: async (id) => {
    const mapping = await dbGet('SELECT * FROM integration_configs WHERE id = ?', [id]);
    if (!mapping) throw new Error('Mapping not found');

    await dbRun('DELETE FROM integration_configs WHERE id = ?', [id]);
    return mapping;
  },

  // Cleanup
  closeDatabase: () => new Promise((resolve, reject) => {
    if (db) {
      db.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    } else resolve();
  })
};
