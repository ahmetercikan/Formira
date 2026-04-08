/**
 * SQLite Database Service - Development Mode
 * Until PostgreSQL is available via Docker
 */

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const dbPath = path.join(__dirname, '..', 'data', 'integration.db');

// Ensure data directory exists
const dataDir = path.dirname(dbPath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

let dbInstance = null;

class SQLiteService {
  static async initialize() {
    return new Promise((resolve, reject) => {
      dbInstance = new sqlite3.Database(dbPath, (err) => {
        if (err) return reject(err);

        dbInstance.run('PRAGMA foreign_keys = ON');

        // Create tables
        dbInstance.serialize(() => {
          // Tenants
          dbInstance.run(`
            CREATE TABLE IF NOT EXISTS tenants (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              slug TEXT UNIQUE NOT NULL,
              status TEXT DEFAULT 'active',
              jira_host TEXT,
              jira_email TEXT,
              jira_api_token_encrypted TEXT,
              jira_project_key TEXT,
              jira_webhook_secret_encrypted TEXT,
              xurrent_api_key_encrypted TEXT,
              xurrent_account_id TEXT,
              xurrent_api_endpoint TEXT,
              xurrent_webhook_secret_encrypted TEXT,
              sync_enabled BOOLEAN DEFAULT true,
              polling_enabled BOOLEAN DEFAULT true,
              polling_interval_minutes INTEGER DEFAULT 15,
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              deleted_at DATETIME
            )
          `);

          // Integration configs
          dbInstance.run(`
            CREATE TABLE IF NOT EXISTS integration_configs (
              id TEXT PRIMARY KEY,
              tenant_id TEXT NOT NULL REFERENCES tenants(id),
              jira_issue_type TEXT NOT NULL,
              xument_type TEXT NOT NULL,
              field_mappings TEXT,
              priority_mapping TEXT,
              status_mapping TEXT,
              auto_sync_enabled BOOLEAN DEFAULT true,
              sync_direction TEXT DEFAULT 'jira_to_xument',
              default_impact TEXT DEFAULT 'medium',
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              deleted_at DATETIME
            )
          `);

          // Sync links
          dbInstance.run(`
            CREATE TABLE IF NOT EXISTS sync_links (
              id TEXT PRIMARY KEY,
              tenant_id TEXT NOT NULL REFERENCES tenants(id),
              jira_issue_key TEXT NOT NULL,
              jira_issue_id TEXT,
              xument_id TEXT,
              xument_type TEXT,
              sync_status TEXT DEFAULT 'pending',
              last_sync_direction TEXT,
              jira_updated_at DATETIME,
              xument_updated_at DATETIME,
              last_sync_at DATETIME,
              has_conflict BOOLEAN DEFAULT false,
              conflict_resolution_strategy TEXT DEFAULT 'jira_wins',
              last_error TEXT,
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              UNIQUE(tenant_id, jira_issue_key)
            )
          `);

          // Sync logs
          dbInstance.run(`
            CREATE TABLE IF NOT EXISTS sync_logs (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              tenant_id TEXT NOT NULL REFERENCES tenants(id),
              event_type TEXT,
              direction TEXT,
              jira_issue_key TEXT,
              xument_id TEXT,
              sync_link_id TEXT,
              status TEXT DEFAULT 'success',
              error_message TEXT,
              error_code TEXT,
              request_payload TEXT,
              response_payload TEXT,
              duration_ms INTEGER,
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
          `);

          // Retry queue
          dbInstance.run(`
            CREATE TABLE IF NOT EXISTS retry_queue (
              id TEXT PRIMARY KEY,
              tenant_id TEXT NOT NULL REFERENCES tenants(id),
              sync_link_id TEXT REFERENCES sync_links(id),
              job_type TEXT,
              attempt_count INTEGER DEFAULT 0,
              max_attempts INTEGER DEFAULT 6,
              next_retry_at DATETIME,
              last_error TEXT,
              last_error_code TEXT,
              payload TEXT,
              status TEXT DEFAULT 'pending',
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
          `);

          console.log('✓ SQLite schema initialized');
          resolve(dbInstance);
        });
      });
    });
  }

  static run(sql, params = []) {
    return new Promise((resolve, reject) => {
      dbInstance.run(sql, params, function(err) {
        if (err) reject(err);
        else resolve({ id: this.lastID, changes: this.changes });
      });
    });
  }

  static get(sql, params = []) {
    return new Promise((resolve, reject) => {
      dbInstance.get(sql, params, (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });
  }

  static all(sql, params = []) {
    return new Promise((resolve, reject) => {
      dbInstance.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      });
    });
  }

  // Tenant operations
  static async createTenant(data) {
    const id = require('uuid').v4();
    await this.run(`
      INSERT INTO tenants (id, name, slug, status)
      VALUES (?, ?, ?, ?)
    `, [id, data.name, data.slug, data.status || 'active']);
    return { id, name: data.name, slug: data.slug, status: data.status || 'active' };
  }

  static getTenant(id) {
    return this.get('SELECT * FROM tenants WHERE id = ? AND deleted_at IS NULL', [id]);
  }

  static listTenants(limit = 100, offset = 0) {
    return this.all('SELECT id, name, slug, status, created_at FROM tenants WHERE deleted_at IS NULL LIMIT ? OFFSET ?', [limit, offset]);
  }

  static async updateTenant(id, updates) {
    const setClause = Object.keys(updates).map(k => `${k} = ?`).join(', ');
    const values = [...Object.values(updates), id];
    await this.run(`UPDATE tenants SET ${setClause}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, values);
    return this.getTenant(id);
  }

  // Integration configs
  static async createIntegrationConfig(tenantId, config) {
    const id = require('uuid').v4();
    await this.run(`
      INSERT IN INTO integration_configs (
        id, tenant_id, jira_issue_type, xument_type,
        field_mappings, priority_mapping, status_mapping, sync_direction, default_impact
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      id, tenantId, config.jira_issue_type, config.xument_type,
      JSON.stringify(config.field_mappings || {}),
      JSON.stringify(config.priority_mapping || {}),
      JSON.stringify(config.status_mapping || {}),
      config.sync_direction || 'jira_to_xument',
      config.default_impact || 'medium'
    ]);
    return { id, ...config };
  }

  static getIntegrationConfigs(tenantId) {
    return this.all('SELECT * FROM integration_configs WHERE tenant_id = ? AND deleted_at IS NULL', [tenantId]);
  }

  // Sync links
  static async createSyncLink(tenantId, link) {
    const id = require('uuid').v4();
    await this.run(`
      INSERT INTO sync_links (
        id, tenant_id, jira_issue_key, jira_issue_id, xument_id, xument_type, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [id, tenantId, link.jira_issue_key, link.jira_issue_id, link.xument_id, link.xument_type, link.sync_status || 'pending']);
    return { id, ...link };
  }

  static getSyncLink(tenantId, jiraKey) {
    return this.get('SELECT * FROM sync_links WHERE tenant_id = ? AND jira_issue_key = ?', [tenantId, jiraKey]);
  }

  static getSyncLinkById(id) {
    return this.get('SELECT * FROM sync_links WHERE id = ?', [id]);
  }

  static updateSyncLink(id, updates) {
    const setClause = Object.keys(updates).map(k => `${k} = ?`).join(', ');
    const values = [...Object.values(updates), id];
    return this.run(`UPDATE sync_links SET ${setClause}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, values);
  }

  static listSyncLinks(tenantId, status = null, limit = 100, offset = 0) {
    let sql = 'SELECT * FROM sync_links WHERE tenant_id = ?';
    let params = [tenantId];
    if (status) {
      sql += ' AND sync_status = ?';
      params.push(status);
    }
    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);
    return this.all(sql, params);
  }

  // Logs
  static async addSyncLog(log) {
    await this.run(`
      INSERT INTO sync_logs (
        tenant_id, event_type, direction, jira_issue_key, xument_id, sync_link_id,
        status, error_message, error_code, request_payload, response_payload, duration_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      log.tenant_id, log.event_type, log.direction, log.jira_issue_key, log.xument_id, log.sync_link_id,
      log.status, log.error_message, log.error_code,
      JSON.stringify(log.request_payload), JSON.stringify(log.response_payload), log.duration_ms
    ]);
  }

  static getSyncLogs(tenantId, limit = 100, offset = 0) {
    return this.all(
      'SELECT * FROM sync_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?',
      [tenantId, limit, offset]
    );
  }

  static async getSyncStats(tenantId, hoursBack = 24) {
    const result = await this.get(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as successful,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
        AVG(duration_ms) as avg_duration_ms
      FROM sync_logs
      WHERE tenant_id = ? AND created_at > datetime('now', '-' || ? || ' hours')
    `, [tenantId, hoursBack]);
    return result;
  }

  // Retry queue
  static async addToRetryQueue(tenantId, retry) {
    const id = require('uuid').v4();
    await this.run(`
      INSERT INTO retry_queue (
        id, tenant_id, sync_link_id, job_type, attempt_count, next_retry_at, payload, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      id, tenantId, retry.sync_link_id, retry.job_type,
      retry.attempt_count || 1, retry.next_retry_at,
      JSON.stringify(retry.payload), 'pending'
    ]);
  }

  static getRetryQueue(tenantId, limit = 50) {
    return this.all(`
      SELECT * FROM retry_queue
      WHERE tenant_id = ? AND status = 'pending' AND next_retry_at <= CURRENT_TIMESTAMP
      ORDER BY next_retry_at LIMIT ?
    `, [tenantId, limit]);
  }

  static updateRetryQueueItem(id, updates) {
    const setClause = Object.keys(updates).map(k => `${k} = ?`).join(', ');
    const values = [...Object.values(updates), id];
    return this.run(`UPDATE retry_queue SET ${setClause}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, values);
  }

  static async getRetryStats(tenantId) {
    return this.get(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END) as processing,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as successful,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM retry_queue
      WHERE tenant_id = ?
    `, [tenantId]);
  }

  static closeDatabase() {
    return new Promise((resolve, reject) => {
      if (dbInstance) {
        dbInstance.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      } else resolve();
    });
  }
}

module.exports = SQLiteService;
