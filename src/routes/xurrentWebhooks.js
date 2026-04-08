const express = require('express');
const router = express.Router();
const db = require('../services/database');
const jiraService = require('../services/jiraService');
const xurrentService = require('../services/xurrentService');

/**
 * Xurrent Webhook Handler
 * Receives events from Xurrent when requests are created, updated, or closed
 * Maps changes back to Jira issues (bidirectional sync)
 */

/**
 * Parse Xurrent webhook data
 */
function parseXurrentEvent(webhookData) {
  return {
    requestId: webhookData.id,
    subject: webhookData.subject,
    status: webhookData.status,
    impact: webhookData.impact,
    jiraKey: webhookData.source_id?.split('_')[1], // Extract from 'jira_SUP-123'
    sourceId: webhookData.source_id,
    member: webhookData.member,
    notes: webhookData.notes,
    updatedAt: webhookData.updated_at,
    event: webhookData.event_type
  };
}

/**
 * Map Xurrent status to Jira status
 */
function mapXurrentStatusToJira(xurrentStatus) {
  const statusMap = {
    'assigned': 'In Progress',
    'in_progress': 'In Progress',
    'waiting_for_customer': 'In Review',
    'waiting_for_customer_details': 'In Review',
    'waiting_for_team': 'In Progress',
    'completed': 'Done',
    'archived': 'Closed'
  };
  return statusMap[xurrentStatus] || 'To Do';
}

/**
 * Map Xurrent impact to Jira priority
 */
function mapXurrentImpactToJira(xurrentImpact) {
  const impactMap = {
    'low': 'Low',
    'medium': 'Medium',
    'high': 'High',
    'top': 'Highest'
  };
  return impactMap[xurrentImpact] || 'Medium';
}

/**
 * Handle Xurrent webhook - BIDIRECTIONAL SYNC (Xurrent → Jira)
 */
router.post('/', async (req, res) => {
  try {
    const webhookData = req.body;

    console.log(`\n📨 Xurrent webhook received: ${webhookData.id}`);

    // Check if bidirectional sync is enabled
    const biDirectional = await db.getSetting('bidirectional_sync');
    if (biDirectional !== 'true') {
      console.log('⏸️ Bidirectional sync disabled');
      return res.json({ success: false, message: 'Bidirectional sync disabled' });
    }

    // Parse event
    const event = parseXurrentEvent(webhookData);

    // Find mapping to get Jira key
    const mapping = await xurrentService.getMappingByXurrentId(webhookData.id);
    
    if (!mapping) {
      console.log(`⚠️ No mapping found for Xurrent ${webhookData.id}`);
      return res.json({ 
        success: false, 
        message: 'No mapping to Jira found' 
      });
    }

    const jiraKey = mapping.jira_key;
    console.log(`🔑 Syncing to Jira: ${jiraKey}`);

    try {
      // Detect conflicts
      const conflict = await xurrentService.detectConflict(jiraKey, webhookData.id);
      
      if (conflict.hasConflict) {
        console.log(`⚠️ Conflict detected! Strategy: ${mapping.conflict_resolution_strategy}`);
        
        // Resolve using configured strategy
        await xurrentService.resolveConflict(
          jiraKey, 
          webhookData.id, 
          mapping.conflict_resolution_strategy
        );
      }

      // Map Xurrent data to Jira format
      const jiraUpdate = {
        fields: {
          summary: webhookData.subject,
          description: webhookData.description || '',
          status: {
            name: mapXurrentStatusToJira(webhookData.status)
          },
          priority: {
            name: mapXurrentImpactToJira(webhookData.impact)
          }
        }
      };

      // Update Jira issue
      await jiraService.updateJiraIssue(jiraKey, jiraUpdate);

      // Add a comment notifying the sync
      const comment = `🔄 Synced from Xurrent (Request #${webhookData.id})\n` +
                     `Status: ${webhookData.status}\n` +
                     `Impact: ${webhookData.impact}`;
      await jiraService.addJiraComment(jiraKey, comment);

      // Update mapping
      const updateQuery = `
        UPDATE sync_mappings 
        SET last_sync = datetime('now'), 
            last_xurrent_update = datetime('now'),
            updated_at = datetime('now')
        WHERE jira_key = ?
      `;
      await db.run(updateQuery, [jiraKey]);

      // Log successful sync
      await db.addSyncLog(
        jiraKey,
        webhookData.id,
        'sync',
        'success',
        'xurrent_to_jira',
        `Synced Xurrent #${webhookData.id} → Jira ${jiraKey}`,
        { 
          event: webhookData.event_type,
          status: webhookData.status,
          impact: webhookData.impact
        }
      );

      console.log(`✅ Successfully synced ${webhookData.id} → ${jiraKey}`);

      res.json({
        status: 'success',
        message: 'Synced to Jira',
        jiraKey,
        xurrentId: webhookData.id
      });

    } catch (syncError) {
      console.error(`❌ Sync error for ${jiraKey}:`, syncError.message);

      // Log error
      await db.addSyncLog(
        jiraKey,
        webhookData.id,
        'sync',
        'error',
        'xurrent_to_jira',
        `Failed to sync: ${syncError.message}`,
        { error: syncError.message }
      );

      res.status(202).json({
        status: 'error',
        message: 'Sync failed (queued for manual review)',
        jiraKey,
        error: syncError.message
      });
    }

  } catch (error) {
    console.error('❌ Webhook error:', error.message);

    try {
      await db.addSyncLog(
        'unknown',
        undefined,
        'webhook',
        'error',
        'xurrent_to_jira',
        `Webhook error: ${error.message}`,
        { error: error.message }
      );
    } catch (dbErr) {
      console.error('Could not log error:', dbErr.message);
    }

    res.status(500).json({
      status: 'error',
      message: error.message
    });
  }
});

/**
 * Health check for Xurrent webhook
 */
router.get('/health', (req, res) => {
  res.json({
    status: 'OK',
    endpoint: '/api/webhooks/xurrent',
    message: 'Xurrent webhook listener is running',
    bidirectionalSync: 'Check dashboard settings'
  });
});

module.exports = router;
