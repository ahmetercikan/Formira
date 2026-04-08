/**
 * Jira Addon Routes
 * Handles Atlassian Connect lifecycle and webhook events
 */

const express = require('express');
const router = express.Router();
const jiraAddon = require('../services/jiraAddonService');
const { addSyncLog } = require('../services/database');
const syncService = require('../services/syncService');

// Lifecycle handlers
// ==================

/**
 * POST /api/addon/installed
 * Called when addon is installed by Jira
 */
router.post('/installed', async (req, res) => {
  try {
    const { key, clientKey, publicKey, sharedSecret, baseUrl, serverVersion, description, eventType } = req.body;

    console.log(`📥 Jira addon installation request from: ${baseUrl}`);

    const result = await jiraAddon.handleInstalled(req.body);

    // Log this event
    await addSyncLog({
      jira_key: 'SYSTEM',
      xurrent_id: 'SYSTEM',
      status: 'success',
      event_type: 'install',
      direction: 'system',
      message: `Jira addon installed on ${baseUrl}`,
      duration_ms: 0
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Installation handler error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/addon/uninstalled
 * Called when addon is uninstalled
 */
router.post('/uninstalled', async (req, res) => {
  try {
    const { clientKey } = req.body;

    console.log(`📤 Jira addon uninstall request for: ${clientKey}`);

    await jiraAddon.handleUninstalled(clientKey);

    await addSyncLog({
      jira_key: 'SYSTEM',
      xurrent_id: 'SYSTEM',
      status: 'success',
      event_type: 'uninstall',
      direction: 'system',
      message: `Jira addon uninstalled from ${clientKey}`,
      duration_ms: 0
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Uninstall handler error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/addon/enabled
 * Called when addon is enabled
 */
router.post('/enabled', async (req, res) => {
  try {
    const { clientKey, baseUrl } = req.body;

    console.log(`✅ Jira addon enabled on: ${baseUrl}`);

    await addSyncLog({
      jira_key: 'SYSTEM',
      xurrent_id: 'SYSTEM',
      status: 'success',
      event_type: 'enable',
      direction: 'system',
      message: `Jira addon enabled on ${baseUrl}`,
      duration_ms: 0
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Enable handler error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/addon/disabled
 * Called when addon is disabled
 */
router.post('/disabled', async (req, res) => {
  try {
    const { clientKey, baseUrl } = req.body;

    console.log(`❌ Jira addon disabled on: ${baseUrl}`);

    await addSyncLog({
      jira_key: 'SYSTEM',
      xurrent_id: 'SYSTEM',
      status: 'success',
      event_type: 'disable',
      direction: 'system',
      message: `Jira addon disabled on ${baseUrl}`,
      duration_ms: 0
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Disable handler error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Webhook handlers
// ==================

/**
 * POST /api/addon/webhooks/issue-created
 * Called when issue is created in Jira
 */
router.post('/webhooks/issue-created', async (req, res) => {
  try {
    const { issue, webhookEvent } = req.body;
    const startTime = Date.now();

    console.log(`📝 Jira webhook: Issue created - ${issue.key}`);

    // Trigger sync to Xurrent
    syncService.syncJiraToXument({
      issueKeys: [issue.key],
      maxRetries: 3
    }).catch(err => {
      console.error('Sync error:', err);
    });

    // Log webhook event
    await addSyncLog({
      jira_key: issue.key,
      xurrent_id: null,
      status: 'pending',
      event_type: 'create',
      direction: 'jira_to_xurrent',
      message: `Issue created: ${issue.fields.summary}`,
      duration_ms: Date.now() - startTime
    });

    res.json({ success: true, processed: true });
  } catch (error) {
    console.error('Issue created webhook error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/addon/webhooks/issue-updated
 * Called when issue is updated in Jira
 */
router.post('/webhooks/issue-updated', async (req, res) => {
  try {
    const { issue, changelog, webhookEvent } = req.body;
    const startTime = Date.now();

    console.log(`🔄 Jira webhook: Issue updated - ${issue.key}`);

    // Check what changed
    let changedFields = [];
    if (changelog && changelog.items) {
      changedFields = changelog.items.map(item => item.field);
    }

    // Trigger sync if relevant fields changed
    const relevantFields = ['status', 'assignee', 'priority', 'summary', 'description'];
    const hasRelevantChanges = changedFields.some(field => 
      relevantFields.includes(field)
    );

    if (hasRelevantChanges) {
      syncService.syncJiraToXument({
        issueKeys: [issue.key],
        maxRetries: 3
      }).catch(err => {
        console.error('Sync error:', err);
      });
    }

    // Log webhook event
    await addSyncLog({
      jira_key: issue.key,
      xurrent_id: null,
      status: 'pending',
      event_type: 'update',
      direction: 'jira_to_xurrent',
      message: `Issue updated: Changed fields: ${changedFields.join(', ')}`,
      duration_ms: Date.now() - startTime
    });

    res.json({ success: true, processed: hasRelevantChanges });
  } catch (error) {
    console.error('Issue updated webhook error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/addon/webhooks/issue-deleted
 * Called when issue is deleted in Jira
 */
router.post('/webhooks/issue-deleted', async (req, res) => {
  try {
    const { issue, webhookEvent } = req.body;
    const startTime = Date.now();

    console.log(`🗑️  Jira webhook: Issue deleted - ${issue.key}`);

    // Log deletion
    await addSyncLog({
      jira_key: issue.key,
      xurrent_id: null,
      status: 'pending',
      event_type: 'delete',
      direction: 'jira_to_xurrent',
      message: `Issue deleted: ${issue.fields.summary}`,
      duration_ms: Date.now() - startTime
    });

    res.json({ success: true, processed: true });
  } catch (error) {
    console.error('Issue deleted webhook error:', error);
    res.status(500).json({ error: error.message });
  }
});

// UI endpoints for addon
// ==================

/**
 * GET /jira/addon/sync-status
 * Displays sync status panel in issue view
 */
router.get('/sync-status', async (req, res) => {
  try {
    const { issueKey } = req.query;

    // For now, render a simple HTML response
    // In production, this would fetch sync status from database
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 10px; }
          .status { padding: 10px; border-radius: 4px; margin-bottom: 10px; }
          .status.synced { background: #d4edda; color: #155724; }
          .status.pending { background: #fff3cd; color: #856404; }
          .status.error { background: #f8d7da; color: #721c24; }
          button { background: #667eea; color: white; border: none; padding: 8px 12px; border-radius: 4px; cursor: pointer; }
          button:hover { background: #764ba2; }
        </style>
      </head>
      <body>
        <h3>Xurrent Durumu</h3>
        <div class="status synced">✓ Senkronize edildi</div>
        <button onclick="alert('Senkronizasyon tetiklenecek')">Xurrent'e Senkronize Et</button>
      </body>
      </html>
    `);
  } catch (error) {
    res.status(500).send(`Hata: ${error.message}`);
  }
});

/**
 * GET /jira/addon/settings
 * Displays addon settings page
 */
router.get('/settings', async (req, res) => {
  try {
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 20px; max-width: 800px; }
          .setting { margin-bottom: 20px; }
          label { display: block; margin-bottom: 5px; font-weight: 600; }
          input, select { width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px; }
          button { background: #667eea; color: white; border: none; padding: 10px 20px; border-radius: 4px; cursor: pointer; }
          button:hover { background: #764ba2; }
          .success { background: #d4edda; color: #155724; padding: 10px; border-radius: 4px; margin-bottom: 10px; }
        </style>
      </head>
      <body>
        <h2>Jira-Xurrent İntegrasyonu Ayarları</h2>
        <form onsubmit="handleSaveSettings(event)">
          <div class="setting">
            <label>Otomatik Senkronizasyon Etkinleştirilsin mi?</label>
            <select name="auto_sync" id="autoSync">
              <option value="true">Evet</option>
              <option value="false">Hayır</option>
            </select>
          </div>
          <div class="setting">
            <label>Senkronize Edilecek Proje Anahtarı</label>
            <input type="text" name="project_key" placeholder="ör: SUP, DEV" />
          </div>
          <div class="setting">
            <label>Xurrent Entegrasyon Bitiş Noktası</label>
            <input type="text" name="xurrent_url" placeholder="https://xurrent.example.com" />
          </div>
          <button type="submit">Kaydet</button>
        </form>

        <script>
          function handleSaveSettings(e) {
            e.preventDefault();
            alert('Ayarlar kaydedildi (Demo)');
          }
        </script>
      </body>
      </html>
    `);
  } catch (error) {
    res.status(500).send(`Hata: ${error.message}`);
  }
});

/**
 * POST /jira/addon/manual-sync
 * Trigger manual sync for specific issue
 */
router.post('/manual-sync', async (req, res) => {
  try {
    const { issueKey } = req.body;

    console.log(`🔄 Manual sync triggered for: ${issueKey}`);

    // Trigger sync
    syncService.syncJiraToXument({
      issueKeys: [issueKey],
      maxRetries: 3
    }).catch(err => {
      console.error('Sync error:', err);
    });

    res.json({ 
      success: true, 
      message: `Sorun ${issueKey} senkronizasyon kuyruğuna eklendi` 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
