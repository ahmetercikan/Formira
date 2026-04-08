require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const { initializeDatabase, getSetting, updateSetting, getSyncLogs, getSyncStats } = require('../services/database');

const app = express();
const ADMIN_PORT = 3001;

// Middleware
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '../admin/views'));
app.use(express.static(path.join(__dirname, '../admin/public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Session middleware
app.use(session({
  secret: process.env.SESSION_SECRET || 'your-secret-key-change-in-production',
  resave: false,
  saveUninitialized: true,
  cookie: { 
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
}));

// Authentication middleware
async function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/admin/login');
  }
  next();
}

// Routes
// ==================

// Login page
app.get('/admin/login', (req, res) => {
  res.render('login', { error: null });
});

// Login handler
app.post('/admin/login', async (req, res) => {
  try {
    const { password } = req.body;
    const storedPassword = await getSetting('admin_password');

    if (!storedPassword) {
      return res.render('login', { error: 'Admin password not set. Please set it in .env' });
    }

    const isValid = await bcrypt.compare(password, storedPassword);

    if (!isValid) {
      return res.render('login', { error: 'Invalid password' });
    }

    req.session.userId = 'admin';
    res.redirect('/admin/dashboard');
  } catch (error) {
    console.error('Login error:', error);
    res.render('login', { error: 'Login failed' });
  }
});

// Logout
app.get('/admin/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/admin/login');
});

// Dashboard
app.get('/admin/dashboard', requireAuth, async (req, res) => {
  try {
    const stats = await getSyncStats(7);
    const recentLogs = await getSyncLogs(10);

    res.render('dashboard', {
      error: null,
      stats,
      recentLogs,
      user: req.session.userId
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.render('dashboard', { error: error.message, stats: {}, recentLogs: [] });
  }
});

// Settings page
app.get('/admin/settings', requireAuth, async (req, res) => {
  try {
    const settings = {};
    const keys = [
      'sync_enabled',
      'sync_interval_minutes',
      'max_retries',
      'retry_delay_seconds',
      'webhook_enabled',
      'bidirectional_sync',
      'log_retention_days'
    ];

    for (const key of keys) {
      settings[key] = await getSetting(key);
    }

    // Get credentials from env or database
    const credentials = {
      jira_host: process.env.JIRA_HOST || '',
      jira_email: process.env.JIRA_EMAIL || '',
      jira_api_token: process.env.JIRA_API_TOKEN ? '••••••••••••' : '',
      xurrent_api_key: process.env.XURRENT_API_KEY ? '••••••••••••' : '',
      xurrent_account_id: process.env.XURRENT_ACCOUNT_ID || '',
      project_mapping: process.env.PROJECT_MAPPING || '{}'
    };

    res.render('settings', { error: null, settings, credentials });
  } catch (error) {
    console.error('Settings error:', error);
    res.render('settings', { error: error.message, settings: {}, credentials: {} });
  }
});

// Update settings
app.post('/admin/settings', requireAuth, async (req, res) => {
  try {
    const { 
      sync_enabled, sync_interval_minutes, max_retries, retry_delay_seconds, 
      webhook_enabled, bidirectional_sync, log_retention_days,
      jira_host, jira_email, jira_api_token, xurrent_api_key, xurrent_account_id, project_mapping
    } = req.body;

    // Update sync settings
    await updateSetting('sync_enabled', sync_enabled === 'on' ? 'true' : 'false');
    await updateSetting('sync_interval_minutes', sync_interval_minutes);
    await updateSetting('max_retries', max_retries);
    await updateSetting('retry_delay_seconds', retry_delay_seconds);
    await updateSetting('webhook_enabled', webhook_enabled === 'on' ? 'true' : 'false');
    await updateSetting('bidirectional_sync', bidirectional_sync === 'on' ? 'true' : 'false');
    await updateSetting('log_retention_days', log_retention_days);

    // Update Jira credentials (only if not masked)
    if (jira_host) process.env.JIRA_HOST = jira_host;
    if (jira_email) process.env.JIRA_EMAIL = jira_email;
    if (jira_api_token && !jira_api_token.includes('•')) process.env.JIRA_API_TOKEN = jira_api_token;

    // Update Xurrent credentials (only if not masked)
    if (xurrent_account_id) process.env.XURRENT_ACCOUNT_ID = xurrent_account_id;
    if (xurrent_api_key && !xurrent_api_key.includes('•')) process.env.XURRENT_API_KEY = xurrent_api_key;

    // Update project mapping
    if (project_mapping) process.env.PROJECT_MAPPING = project_mapping;

    res.json({ success: true, message: 'Settings updated' });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Test Jira connection
app.post('/api/admin/test-jira', requireAuth, async (req, res) => {
  const axios = require('axios');
  try {
    const { jira_host, jira_email, jira_api_token } = req.body;

    if (!jira_host || !jira_email || !jira_api_token) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const response = await axios.get(`${jira_host}/rest/api/3/myself`, {
      auth: {
        username: jira_email,
        password: jira_api_token
      }
    });

    res.json({
      success: true,
      userEmail: response.data.emailAddress || response.data.email,
      displayName: response.data.displayName,
      message: `Connected as ${response.data.displayName}`
    });
  } catch (error) {
    console.error('Jira test error:', error.message);
    res.status(400).json({
      success: false,
      error: error.response?.statusText || error.message || 'Failed to connect to Jira'
    });
  }
});

// Test Xurrent connection
app.post('/api/admin/test-xurrent', requireAuth, async (req, res) => {
  const axios = require('axios');
  try {
    const { xurrent_api_key, xurrent_account_id } = req.body;

    if (!xurrent_api_key || !xurrent_account_id) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const response = await axios.get(`https://api.xurrent.com/v1/account`, {
      headers: {
        'Authorization': `Bearer ${xurrent_api_key}`,
        'X-Account-ID': xurrent_account_id
      }
    });

    res.json({
      success: true,
      accountName: response.data.name || response.data.account_name,
      accountId: response.data.id,
      message: `Connected to account: ${response.data.name || response.data.account_name}`
    });
  } catch (error) {
    console.error('Xurrent test error:', error.message);
    res.status(400).json({
      success: false,
      error: error.response?.statusText || error.message || 'Failed to connect to Xurrent'
    });
  }
});

// Logs page
app.get('/admin/logs', requireAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = 25;
    const offset = (page - 1) * limit;

    const filters = {
      status: req.query.status || '',
      direction: req.query.direction || '',
      jiraKey: req.query.jiraKey || '',
      eventType: req.query.eventType || '',
      dateRange: parseInt(req.query.dateRange) || 7
    };

    // Build query with filters
    let query = 'SELECT * FROM sync_logs WHERE created_at > datetime("now", "-" || ? || " days")';
    const params = [filters.dateRange];

    if (filters.status) {
      query += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters.direction) {
      query += ' AND direction = ?';
      params.push(filters.direction);
    }
    if (filters.jiraKey) {
      query += ' AND jira_key LIKE ?';
      params.push(`%${filters.jiraKey}%`);
    }
    if (filters.eventType) {
      query += ' AND event_type = ?';
      params.push(filters.eventType);
    }

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const logs = await db.dbAll(query, params);

    res.render('logs', {
      error: null,
      logs: logs || [],
      page,
      filters
    });
  } catch (error) {
    console.error('Logs error:', error);
    res.render('logs', { 
      error: error.message, 
      logs: [], 
      page: 1, 
      filters: {} 
    });
  }
});

// Analytics page
app.get('/admin/analytics', requireAuth, async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    const stats = await getSyncStats(days);
    
    // Get top errors
    const topErrors = await db.dbAll(`
      SELECT jira_key, COUNT(*) as error_count, MAX(created_at) as last_error
      FROM sync_logs
      WHERE status = 'error' AND created_at > datetime('now', '-' || ? || ' days')
      GROUP BY jira_key
      ORDER BY error_count DESC
      LIMIT 10
    `, [days]);

    res.render('analytics', {
      error: null,
      stats: stats || { total: 0, successful: 0, failed: 0, success_rate: 0, total_logs: 0 },
      topErrors: topErrors || [],
      user: req.session.userId
    });
  } catch (error) {
    console.error('Analytics error:', error);
    res.render('analytics', { error: error.message, stats: {}, topErrors: [] });
  }
});

// Bulk operations page
app.get('/admin/bulk', requireAuth, async (req, res) => {
  try {
    const stats = await getSyncStats(30);

    res.render('bulk', {
      error: null,
      stats: stats || { total: 0, successful: 0, failed: 0, total_logs: 0 },
      user: req.session.userId
    });
  } catch (error) {
    console.error('Bulk page error:', error);
    res.render('bulk', { error: error.message, stats: {} });
  }
});

// Performance Metrics Page
app.get('/admin/performance', requireAuth, async (req, res) => {
  try {
    res.render('performance', {
      error: null,
      user: req.session.userId
    });
  } catch (error) {
    console.error('Performance page error:', error);
    res.render('performance', { error: error.message });
  }
});

// Users management page
app.get('/admin/users', requireAuth, async (req, res) => {
  try {
    res.render('users', {
      error: null,
      user: req.session.userId
    });
  } catch (error) {
    console.error('Users page error:', error);
    res.render('users', { error: error.message });
  }
});

// API endpoints
// ==================

// API: Get stats
app.get('/api/admin/stats', requireAuth, async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    const stats = await getSyncStats(days);
    res.json(stats);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Get detailed analytics
app.get('/api/admin/analytics', requireAuth, async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    
    // Temel istatistikler
    const stats = await getSyncStats(days);

    // İşlem türleri (create, update, delete)
    const operations = await db.dbAll(`
      SELECT event_type, COUNT(*) as count
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY event_type
    `, [days]);

    // Veri yönü (jira_to_xurrent vs xurrent_to_jira)
    const directions = await db.dbAll(`
      SELECT direction, COUNT(*) as count
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY direction
    `, [days]);

    // Saatlik dağılım
    const hourly = await db.dbAll(`
      SELECT strftime('%H', created_at) as hour, COUNT(*) as count
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY hour
      ORDER BY hour
    `, [days]);

    // Hata kategorileri (hata mesajlarından)
    const errorTypes = await db.dbAll(`
      SELECT substr(message, 1, 50) as error_type, COUNT(*) as count
      FROM sync_logs
      WHERE status = 'error' AND created_at > datetime('now', '-' || ? || ' days')
      GROUP BY error_type
      ORDER BY count DESC
      LIMIT 10
    `, [days]);

    // Trend verileri (son 30 gün)
    const trend = await db.dbAll(`
      SELECT 
        DATE(created_at) as date,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as failed
      FROM sync_logs
      WHERE created_at > datetime('now', '-30 days')
      GROUP BY DATE(created_at)
      ORDER BY date
    `);

    // Veri formatla
    const operationMap = {
      create: 0,
      update: 0,
      delete: 0
    };
    operations.forEach(op => {
      operationMap[op.event_type] = op.count;
    });

    const directionMap = {
      jira_to_xurrent: 0,
      xurrent_to_jira: 0
    };
    directions.forEach(dir => {
      directionMap[dir.direction] = dir.count;
    });

    const hourlyLabels = [];
    const hourlyData = [];
    for (let i = 0; i < 24; i++) {
      const hour = i.toString().padStart(2, '0');
      hourlyLabels.push(`${hour}:00`);
      const found = hourly.find(h => h.hour === hour);
      hourlyData.push(found ? found.count : 0);
    }

    const trendLabels = trend.map(t => t.date);
    const trendSuccess = trend.map(t => t.success);
    const trendFailed = trend.map(t => t.failed);

    const errorTypeLabels = errorTypes.map(e => e.error_type || 'Diğer');
    const errorTypeCounts = errorTypes.map(e => e.count);

    res.json({
      ...stats,
      creates: operationMap.create,
      updates: operationMap.update,
      deletes: operationMap.delete,
      jira_to_xurrent: directionMap.jira_to_xurrent,
      xurrent_to_jira: directionMap.xurrent_to_jira,
      hourly_labels: hourlyLabels,
      hourly_data: hourlyData,
      trend_labels: trendLabels,
      trend_success: trendSuccess,
      trend_failed: trendFailed,
      error_types: errorTypeLabels,
      error_counts: errorTypeCounts
    });
  } catch (error) {
    console.error('Analytics error:', error);
    res.status(500).json({ error: error.message });
  }
});

// API: Trigger manual sync
app.post('/api/admin/sync', requireAuth, async (req, res) => {
  try {
    const syncService = require('../services/syncService');

    if (syncService.isRunning) {
      return res.json({ success: false, message: 'Sync already in progress' });
    }

    // Run sync in background
    syncService.syncJiraToXurrent({
      maxIssues: 100,
      maxRetries: 3,
      retryDelayMs: 1000
    }).catch(err => {
      console.error('Manual sync error:', err);
    });

    res.json({ 
      success: true, 
      message: 'Sync triggered',
      batchId: syncService.batchId
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Bulk sync - Sync all issues
app.post('/api/admin/bulk/sync-all', requireAuth, async (req, res) => {
  try {
    const { project, maxIssues = 100, jql = '' } = req.body;
    const jiraService = require('../services/jiraService');

    const query = jql || `project = "${project}" ORDER BY updated DESC`;
    const issues = await jiraService.queryJira(query);
    const issuesToSync = (issues.issues || []).slice(0, maxIssues);

    let success = 0, failed = 0;
    const xurrentService = require('../services/xurrentService');

    for (const issue of issuesToSync) {
      try {
        const mapped = jiraService.mapToXurrent(issue);
        const existing = await xurrentService.findBySourceId(issue.key);
        
        if (existing) {
          await xurrentService.updateRequest(existing.id, mapped);
        } else {
          await xurrentService.createRequest(mapped);
        }

        await db.addSyncLog(
          issue.key, null, 'sync', 'success', 'jira_to_xurrent',
          `Bulk synced`, {}
        );
        success++;
      } catch (err) {
        failed++;
      }
    }

    res.json({ success: true, stats: { success, failed } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Bulk sync - Retry failed
app.post('/api/admin/bulk/retry-failed', requireAuth, async (req, res) => {
  try {
    const { days = 7 } = req.body;
    const jiraService = require('../services/jiraService');
    const xurrentService = require('../services/xurrentService');

    const failedLogs = await db.dbAll(`
      SELECT DISTINCT jira_key FROM sync_logs
      WHERE status = 'error' AND created_at > datetime('now', '-' || ? || ' days')
      LIMIT 50
    `, [days]);

    let success = 0, failed = 0;

    for (const log of failedLogs) {
      try {
        const jql = `key = "${log.jira_key}"`;
        const issues = await jiraService.queryJira(jql);
        if (!issues.issues?.length) {
          failed++;
          continue;
        }

        const issue = issues.issues[0];
        const mapped = jiraService.mapToXurrent(issue);
        const existing = await xurrentService.findBySourceId(issue.key);

        if (existing) {
          await xurrentService.updateRequest(existing.id, mapped);
        } else {
          await xurrentService.createRequest(mapped);
        }

        success++;
      } catch (err) {
        failed++;
      }
    }

    res.json({ success: true, stats: { success, failed } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Bulk sync - Specific issues
app.post('/api/admin/bulk/sync-specific', requireAuth, async (req, res) => {
  try {
    const { issueKeys = [] } = req.body;
    const jiraService = require('../services/jiraService');
    const xurrentService = require('../services/xurrentService');

    let success = 0, failed = 0;

    for (const key of issueKeys) {
      try {
        const jql = `key = "${key.trim()}"`;
        const issues = await jiraService.queryJira(jql);
        if (!issues.issues?.length) {
          failed++;
          continue;
        }

        const issue = issues.issues[0];
        const mapped = jiraService.mapToXurrent(issue);
        const existing = await xurrentService.findBySourceId(key.trim());

        if (existing) {
          await xurrentService.updateRequest(existing.id, mapped);
        } else {
          await xurrentService.createRequest(mapped);
        }

        success++;
      } catch (err) {
        failed++;
      }
    }

    res.json({ success: true, stats: { success, failed } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Bulk sync - Date range
app.post('/api/admin/bulk/sync-date-range', requireAuth, async (req, res) => {
  try {
    const { startDate, endDate, project = '' } = req.body;
    const jiraService = require('../services/jiraService');
    const xurrentService = require('../services/xurrentService');

    let jql = `updated >= "${startDate}" AND updated <= "${endDate}"`;
    if (project) jql += ` AND project = "${project}"`;

    const issues = await jiraService.queryJira(jql);
    const issuesToSync = issues.issues || [];

    let success = 0, failed = 0;

    for (const issue of issuesToSync) {
      try {
        const mapped = jiraService.mapToXurrent(issue);
        const existing = await xurrentService.findBySourceId(issue.key);

        if (existing) {
          await xurrentService.updateRequest(existing.id, mapped);
        } else {
          await xurrentService.createRequest(mapped);
        }

        success++;
      } catch (err) {
        failed++;
      }
    }

    res.json({ success: true, stats: { success, failed } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Performans Metrikleri API
// Senkronizasyon hızı, hata oranları, en iyi/kötü saatler
app.get('/api/admin/metrics/performance', requireAuth, async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    
    // Günlük ortalama senkronizasyon süresi (ms)
    const dailyDuration = await db.dbAll(`
      SELECT 
        DATE(created_at) as date,
        COUNT(*) as count,
        AVG(CAST(duration_ms as REAL)) as avg_duration,
        MAX(duration_ms) as max_duration,
        MIN(duration_ms) as min_duration,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_count,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_count
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY DATE(created_at)
      ORDER BY date DESC
    `, [days]);

    // Saatlik performans (hangi saatlerde en iyi performans)
    const hourlyPerformance = await db.dbAll(`
      SELECT 
        strftime('%H', created_at) as hour,
        COUNT(*) as total_count,
        AVG(CAST(duration_ms as REAL)) as avg_duration,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_count,
        ROUND(100.0 * SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) / COUNT(*), 2) as success_rate
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY hour
      ORDER BY success_rate DESC
    `, [days]);

    // İşlem türü başına performans
    const operationPerformance = await db.dbAll(`
      SELECT 
        event_type,
        COUNT(*) as total_count,
        AVG(CAST(duration_ms as REAL)) as avg_duration,
        MAX(duration_ms) as max_duration,
        MIN(duration_ms) as min_duration,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_count,
        ROUND(100.0 * SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) / COUNT(*), 2) as success_rate
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY event_type
      ORDER BY success_rate DESC
    `, [days]);

    // Yön başına performans (Jira→Xurrent vs Xurrent→Jira)
    const directionPerformance = await db.dbAll(`
      SELECT 
        direction,
        COUNT(*) as total_count,
        AVG(CAST(duration_ms as REAL)) as avg_duration,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_count,
        ROUND(100.0 * SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) / COUNT(*), 2) as success_rate
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY direction
      ORDER BY success_rate DESC
    `, [days]);

    // Hız metriği (issues/saat)
    const throughput = await db.dbAll(`
      SELECT 
        strftime('%Y-%m-%d %H:00:00', created_at) as hour,
        COUNT(*) as issue_count,
        ROUND(COUNT() * 60.0 / 
          (julianday(datetime('now')) - julianday(datetime(MIN(created_at)))) / 1440, 2) as issues_per_hour
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY strftime('%Y-%m-%d %H:00:00', created_at)
      ORDER BY hour DESC
      LIMIT 48
    `, [days]);

    // En sorunlu saatler
    const worstHours = await db.dbAll(`
      SELECT 
        strftime('%H', created_at) as hour,
        COUNT(*) as total_count,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_count,
        ROUND(100.0 * SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) / COUNT(*), 2) as error_rate
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
      GROUP BY hour
      ORDER BY error_rate DESC
      LIMIT 5
    `, [days]);

    // Genel performans özeti
    const summary = await db.dbOne(`
      SELECT 
        COUNT(*) as total_operations,
        AVG(CAST(duration_ms as REAL)) as avg_duration,
        MAX(duration_ms) as max_duration,
        MIN(duration_ms) as min_duration,
        ROUND(100.0 * SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) / COUNT(*), 2) as success_rate
      FROM sync_logs
      WHERE created_at > datetime('now', '-' || ? || ' days')
    `, [days]);

    res.json({
      summary: summary || {
        total_operations: 0,
        avg_duration: 0,
        max_duration: 0,
        min_duration: 0,
        success_rate: 0
      },
      daily_duration: dailyDuration,
      hourly_performance: hourlyPerformance,
      operation_performance: operationPerformance,
      direction_performance: directionPerformance,
      throughput: throughput,
      worst_hours: worstHours
    });
  } catch (error) {
    console.error('Performance metrics error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Error handler
app.use((err, req, res, next) => {
  console.error('Admin server error:', err);
  res.status(500).json({ error: err.message });
});

// 404
app.use((req, res) => {
  res.status(404).render('404');
});

// Start server
async function startAdminServer() {
  try {
    // Initialize database
    await initializeDatabase();
    console.log('✅ Database initialized');

    // Set admin password if not set
    const existingPassword = await getSetting('admin_password');
    if (!existingPassword) {
      const defaultPassword = process.env.ADMIN_PASSWORD || 'admin123';
      const hashedPassword = await bcrypt.hash(defaultPassword, 10);
      await updateSetting('admin_password', hashedPassword);
      console.log(`⚠️  Admin password set to: ${defaultPassword} (change in settings!)`);
    }

    app.listen(ADMIN_PORT, () => {
      console.log(`🎛️  Admin dashboard running on http://localhost:${ADMIN_PORT}/admin/dashboard`);
      console.log(`📝 Login: admin / ${process.env.ADMIN_PASSWORD || 'admin123'}`);
    });
  } catch (error) {
    console.error('Failed to start admin server:', error);
    process.exit(1);
  }
}

// Export for testing
module.exports = { app, startAdminServer, ADMIN_PORT };

// Start if run directly
if (require.main === module) {
  startAdminServer();
}
