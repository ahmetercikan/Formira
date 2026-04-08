const jiraService = require('../services/jiraService');
const xurrentService = require('../services/xurrentService');
const db = require('../services/database');
const webhookValidator = require('../services/webhookValidator');
const syncQueue = require('../services/syncQueue');

exports.handleJiraWebhook = async (req, res) => {
  try {
    const webhookData = req.body;
    const signature = req.headers['x-atlassian-webhook-signature'];
    const sourceIp = req.ip;

    // Rate limiting check
    if (!webhookValidator.checkRateLimit(sourceIp)) {
      return res.status(429).json({ 
        status: 'error',
        message: 'Rate limit exceeded' 
      });
    }

    // Validate payload structure
    const validation = webhookValidator.validatePayload(webhookData);
    if (!validation.isValid) {
      return res.status(400).json({ 
        status: 'error',
        message: 'Invalid webhook payload',
        errors: validation.errors
      });
    }

    const eventType = webhookData.webhookEvent;

    console.log(`\n📨 Jira webhook: ${eventType}`);
    console.log(`🔑 Issue: ${webhookData.issue?.key}`);
    
    // Supported events
    const supportedEvents = [
      'jira:issue_created',
      'jira:issue_updated',
      'jira:issue_deleted'
    ];

    if (!supportedEvents.includes(eventType)) {
      return res.json({ 
        status: 'ignored', 
        message: `Event ${eventType} not processed` 
      });
    }

    // Check if webhooks enabled
    const webhookEnabled = await db.getSetting('webhook_enabled');
    if (webhookEnabled === 'false') {
      console.log('⏸️ Webhooks disabled');
      return res.json({ success: false, message: 'Webhooks disabled' });
    }

    // Parse the Jira issue
    const parsedIssue = jiraService.parseJiraIssue(webhookData);
    
    // Map to Xurrent format
    const mappedData = jiraService.mapToXurrent(parsedIssue);

    // Check if already exists in Xurrent
    const existingRequest = await xurrentService.findBySourceId(parsedIssue.jiraKey);

    let result;
    let action = 'create';

    try {
      if (existingRequest && eventType !== 'jira:issue_created') {
        // Update existing
        result = await xurrentService.updateRequest(existingRequest.id, mappedData);
        action = 'update';
        console.log(`✏️ Updated Xurrent request ${existingRequest.id}`);
      } else if (eventType === 'jira:issue_created' || !existingRequest) {
        // Create new
        result = await xurrentService.createRequest(mappedData);
        action = 'create';
        console.log(`✅ Created Xurrent request ${result.id}`);
      }

      // Log successful sync
      await db.addSyncLog(
        parsedIssue.jiraKey,
        result?.id,
        action,
        'success',
        'jira_to_xurrent',
        `Synced ${parsedIssue.jiraKey} to Xurrent`,
        { event: eventType, payload: mappedData }
      );

      res.json({
        status: 'success',
        message: `${action === 'create' ? 'Created' : 'Updated'} Xurrent request`,
        requestId: result?.id
      });

    } catch (syncErr) {
      console.error('❌ Sync error:', syncErr.message);

      // Add to retry queue for later processing
      await syncQueue.addToQueue(
        parsedIssue.jiraKey,
        mappedData,
        syncErr.message,
        0
      );

      // Log sync error
      await db.addSyncLog(
        parsedIssue.jiraKey,
        undefined,
        action,
        'error',
        'jira_to_xurrent',
        `Failed to sync (queued for retry): ${syncErr.message}`,
        { event: eventType, error: syncErr.message, retryable: true }
      );

      res.status(202).json({
        status: 'queued',
        message: 'Sync failed, queued for retry',
        jiraKey: parsedIssue.jiraKey
      });
    }

  } catch (error) {
    console.error('❌ Webhook error:', error.message);

    // Log webhook error
    try {
      await db.addSyncLog(
        'unknown',
        undefined,
        'webhook',
        'error',
        'jira_to_xurrent',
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
};
