/**
 * Webhook Processor Service
 * Handles incoming webhooks from Jira and 4me, validates them, and triggers syncs
 */

const crypto = require('crypto');
const db = require('./database');
const AdapterFactory = require('./adapters/AdapterFactory');
const EncryptionService = require('./encryptionService');

class WebhookProcessor {
  /**
   * Validate Jira webhook signature
   * Jira uses HMAC-SHA256 with the webhook secret
   */
  static validateJiraSignature(payload, signature, secret) {
    if (!secret) return true; // Allow if no secret configured (for testing)
    if (!signature) return false;

    const hash = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(payload))
      .digest('hex');

    try {
      const sigBuffer = Buffer.from(signature, 'utf8');
      const hashBuffer = Buffer.from(hash, 'utf8');
      if (sigBuffer.length !== hashBuffer.length) return false;
      return crypto.timingSafeEqual(sigBuffer, hashBuffer);
    } catch {
      return false;
    }
  }

  /**
   * Validate 4me webhook signature
   * 4me uses HMAC-SHA256 with Authorization header
   */
  static validate4meSignature(payload, authHeader, secret) {
    if (!secret || !authHeader) return true; // Allow if no secret configured

    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(payload))
      .digest('hex');

    try {
      const authToken = authHeader.replace('Token token=', '');
      const authBuffer = Buffer.from(authToken, 'utf8');
      const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
      if (authBuffer.length !== expectedBuffer.length) return false;
      return crypto.timingSafeEqual(authBuffer, expectedBuffer);
    } catch {
      return false;
    }
  }

  /**
   * Process Jira webhook event and trigger sync
   */
  static async processJiraWebhook(tenant, event) {
    let logId = null;
    try {
      const { webhookEvent, issue, user, changelog } = event;

      if (!issue || !issue.key) {
        throw new Error('Invalid Jira webhook: missing issue.key');
      }

      const issueKey = issue.key;

      // Loop Prevention (Anti-Ping-Pong)
      if (this.isEchoUpdate('jira', issueKey)) {
        console.log(`🛡️ Loop Prevention: Ignored Jira webhook for ${issueKey} (caused by our own sync)`);
        return { processed: false, reason: 'loop_prevention' };
      }

      const eventType = webhookEvent || 'issue_updated';

      // Log webhook received
      logId = await db.addSyncLog({
        tenant_id: tenant.id,
        event_type: 'webhook_received',
        direction: 'jira_to_xument',
        jira_issue_key: issueKey,
        status: 'processing',
        message: `Jira webhook event: ${eventType}`,
        request_payload: JSON.stringify(event)
      });

      // Check if there's a sync link for this issue
      let syncLink = await db.getSyncLinkByIssue(tenant.id, issueKey, 'jira');

      if (!syncLink) {
        if (eventType === 'jira:issue_created' || !event.changelog) {
          // Auto-create sync link for new issues
          const { v4: uuidv4 } = require('uuid');
          await db.createSyncLink(tenant.id, {
            id: uuidv4(),
            jira_issue_key: issueKey,
            sync_status: 'pending'
          });
          syncLink = await db.getSyncLinkByIssue(tenant.id, issueKey, 'jira');
        } else {
          // No sync link exists and not a creation event - log as skipped
          await db.updateSyncLog(logId, {
            status: 'skipped',
            message: 'No sync link found for this issue'
          });
          return { processed: false, reason: 'no_sync_link' };
        }
      }

      // Decrypt encrypted API keys
      let decryptedJiraToken = tenant.jira_api_token_encrypted;
      let decryptedXurrentKey = tenant.xurrent_api_key_encrypted;
      try {
        if (decryptedJiraToken && decryptedJiraToken.includes(':')) {
          decryptedJiraToken = EncryptionService.decrypt(decryptedJiraToken);
        }
      } catch (e) { console.warn('Could not decrypt Jira token, using as-is'); }
      try {
        if (decryptedXurrentKey && decryptedXurrentKey.includes(':')) {
          decryptedXurrentKey = EncryptionService.decrypt(decryptedXurrentKey);
        }
      } catch (e) { console.warn('Could not decrypt Xurrent key, using as-is'); }

      // Use the webhook payload issue data directly (no need to re-fetch from Jira API)
      const fullIssue = issue;

      // Get adapters via Factory
      const jiraAdapter = AdapterFactory.getAdapter('jira', {
        jira_host: tenant.jira_host,
        jira_email: tenant.jira_email,
        jira_api_token: decryptedJiraToken,
        jira_project_key: tenant.jira_project_key,
        jira_webhook_secret: tenant.jira_webhook_secret_encrypted
      });

      const xurrentAdapter = AdapterFactory.getAdapter('xurrent', {
        xurrent_api_key: decryptedXurrentKey,
        xurrent_account_id: tenant.xurrent_account_id,
        xurrent_api_endpoint: tenant.xurrent_api_endpoint,
        xurrent_webhook_secret: tenant.xurrent_webhook_secret_encrypted
      });

      // Sync to 4me
      const result = await this.syncJiraTo4me(
        jiraAdapter,
        xurrentAdapter,
        fullIssue,
        syncLink,
        tenant
      );

      // Update log with success
      await db.updateSyncLog(logId, {
        status: 'success',
        message: `Successfully synced ${issueKey} to 4me`,
        xument_id: result.id
      });

      return { processed: true, result };
    } catch (error) {
      console.error('Jira webhook processing error:', error);
      // Log error to database
      try {
        if (logId) {
          await db.updateSyncLog(logId, {
            status: 'error',
            message: `Error: ${error.message}`,
            error_message: error.message
          });
        }
      } catch (logErr) { console.error('Failed to update sync log:', logErr); }
      throw error;
    }
  }

  // Anti-loop Memory Cache (Set of recently updated records)
  static recentUpdates = new Set();

  /**
   * Tracks an update to prevent ping-pong loops
   */
  static markAsRecentlyUpdated(system, id) {
    const key = `${system}_${id}`;
    this.recentUpdates.add(key);
    // Remove from cache after 5 seconds
    setTimeout(() => this.recentUpdates.delete(key), 5000);
  }

  /**
   * Checks if an update was caused by our own sync
   */
  static isEchoUpdate(system, id) {
    return this.recentUpdates.has(`${system}_${id}`);
  }

  /**
   * Process 4me webhook event and trigger sync
   */
  static async process4meWebhook(tenant, event) {
    try {
      const { id, title, description } = event;

      if (!id) {
        throw new Error('Invalid 4me webhook: missing id');
      }

      // Loop Prevention (Anti-Ping-Pong)
      if (this.isEchoUpdate('4me', id)) {
        console.log(`🛡️ Loop Prevention: Ignored 4me webhook for #${id} (caused by our own sync)`);
        return { processed: false, reason: 'loop_prevention' };
      }

      // Log webhook received
      const logId = await db.addSyncLog({
        tenant_id: tenant.id,
        event_type: 'webhook_received',
        direction: 'xument_to_jira',
        xument_id: id,
        status: 'processing',
        message: `4me webhook event received for ${id}`,
        request_payload: JSON.stringify(event)
      });

      // Check if there's a sync link for this record
      let syncLink = await db.getSyncLinkByRecord(tenant.id, id, '4me');

      // Fallback: If automation rule sent a Jira key (sourceID/ticketnumber), use that
      if (!syncLink && event.sourceID) {
        console.log(`🔍 No sync link by 4me ID ${id}, trying Jira key: ${event.sourceID}`);
        syncLink = await db.getSyncLinkByIssue(tenant.id, event.sourceID, 'jira');
      }

      if (!syncLink) {
        await db.updateSyncLog(logId, {
          status: 'skipped',
          message: 'No sync link found for this record'
        });
        return { processed: false, reason: 'no_sync_link' };
      }

      // Get adapters via Factory
      const xurrentAdapter = AdapterFactory.getAdapter('xurrent', {
        xurrent_api_key: tenant.xurrent_api_key_encrypted,
        xurrent_account_id: tenant.xurrent_account_id,
        xurrent_api_endpoint: tenant.xurrent_api_endpoint,
        xurrent_webhook_secret: tenant.xurrent_webhook_secret_encrypted
      });

      const jiraAdapter = AdapterFactory.getAdapter('jira', {
        jira_host: tenant.jira_host,
        jira_email: tenant.jira_email,
        jira_api_token: tenant.jira_api_token_encrypted,
        jira_project_key: tenant.jira_project_key,
        jira_webhook_secret: tenant.jira_webhook_secret_encrypted
      });

      // Update log
      await db.updateSyncLog(logId, {
        status: 'processing',
        message: `Syncing 4me record ${id} to Jira`
      });

      // If webhook only provided a note_id but no text, fetch the note text
      if (event.note_id && !event.note) {
        console.log(`💬 Fetching text for 4me note #${event.note_id}...`);
        const noteDetails = await xurrentAdapter.getNote(event.note_id);
        if (noteDetails && noteDetails.text) {
          event.note = noteDetails.text;
        } else if (noteDetails && noteDetails.internal_note) {
          event.note = noteDetails.internal_note;
        }
      }

      // Sync to Jira
      const result = await this.sync4meToJira(
        xurrentAdapter,
        jiraAdapter,
        event,
        syncLink
      );

      // Update log with success
      await db.updateSyncLog(logId, {
        status: 'success',
        message: `Successfully synced ${id} to Jira`,
        jira_issue_key: result.key
      });

      return { processed: true, result };
    } catch (error) {
      console.error('4me webhook processing error:', error);
      throw error;
    }
  }

  /**
   * Sync Jira issue to 4me
   */
  static async syncJiraTo4me(jiraAdapter, xurrentAdapter, issue, syncLink, tenant = {}) {
    try {
      // Transform Jira issue to 4me format (matches moneypay-jiratome payload)
      const mappedData = {
        subject: `[Jira ${issue.key}] ${issue.fields?.summary || issue.key}`,
        description: `Jira'dan yeni kayıt açıldı.\n\nAçıklama:\n${issue.fields?.description || ''}\n\nDurum: ${issue.fields?.status?.name || ''}`,
        sourceID: issue.key
      };

      // Include service_instance_id if configured on tenant
      if (tenant.xurrent_service_instance_id) {
        mappedData.service_instance_id = parseInt(tenant.xurrent_service_instance_id);
      }

      // Map priority to impact
      const priorityMap = {
        'Highest': 'top', 'High': 'high', 'Medium': 'medium', 'Low': 'low', 'Lowest': 'low'
      };
      if (issue.fields?.priority?.name) {
        mappedData.impact = priorityMap[issue.fields.priority.name] || 'medium';
      }

      // Map Jira status to 4me status
      if (issue.fields?.status?.name) {
        const jiraStatus = issue.fields.status.name.toLowerCase();
        const statusMap = {
          'to do': 'assigned',
          'open': 'assigned',
          'in progress': 'in_progress',
          'in review': 'waiting_for',
          'done': 'completed',
          'resolved': 'completed',
          'closed': 'completed',
          'canceled': 'declined'
        };
        
        if (statusMap[jiraStatus]) {
          mappedData.status = statusMap[jiraStatus];
        }
      }

      let result;
      if (syncLink.xument_id) {
        // Mark 4me record as "we are updating it" to prevent echo
        this.markAsRecentlyUpdated('4me', syncLink.xument_id);
        // Update existing 4me record
        await xurrentAdapter.updateIncident(syncLink.xument_id, mappedData);
        result = { id: syncLink.xument_id };
      } else {
        // Create new 4me record
        const newId = await xurrentAdapter.createIncident(mappedData);
        result = { id: newId };
        // Mark 4me record as "we created it" to prevent echo
        this.markAsRecentlyUpdated('4me', newId);
        // Update sync link with new xurrent_id
        if (result && result.id) {
          await db.updateSyncLink(syncLink.id, { xument_id: result.id, sync_status: 'synced', last_sync_at: new Date().toISOString() });
          
          // Anında Jira'ya 4me numarasını yaz (Webhook senkronizasyonunda)
          try {
            const customFieldId = tenant.jira_4me_id_field || process.env.JIRA_4ME_CUSTOM_FIELD_ID || 'customfield_10251';
            this.markAsRecentlyUpdated('jira', issue.key);
            await jiraAdapter.updateIssue(issue.key, { 
              customFields: {
                [customFieldId]: String(result.id) 
              }
            });
            console.log(`✍️ (Webhook) Wrote 4me ID #${result.id} back to Jira for ${issue.key}`);
          } catch (writeBackErr) {
            console.warn(`⚠️ Failed to write 4me ID back to Jira: ${writeBackErr.message}`);
          }
        }
      }

      // Add a note notifying the sync
      const note = `🔄 Synced from Jira (Issue ${issue.key})\n` +
                   `Status: ${issue.fields?.status?.name || 'Updated'}\n` +
                   `Priority: ${issue.fields?.priority?.name || 'Unknown'}`;
      this.markAsRecentlyUpdated('4me', result?.id || syncLink.xument_id);
      await xurrentAdapter.addNote(result?.id || syncLink.xument_id, 'incident', note);

      // Log success to DB
      await db.addSyncLog({
        tenant_id: tenant.id || tenant.slug,
        event_type: 'issue_updated',
        direction: 'jira_to_xument',
        jira_issue_key: issue.key,
        xument_id: result?.id || syncLink.xument_id,
        status: 'success',
        message: `Successfully synced Jira issue ${issue.key} to 4me incident #${result?.id || syncLink.xument_id}`
      });

      return {
        id: result?.id || syncLink.xument_id,
        key: issue.key,
        synced_at: new Date().toISOString()
      };
    } catch (error) {
      console.error(`Error syncing ${issue.key} to 4me:`, error.message);
      try {
        await db.addSyncLog({
          tenant_id: tenant.id || tenant.slug,
          event_type: 'issue_updated',
          direction: 'jira_to_xument',
          jira_issue_key: issue?.key,
          status: 'error',
          message: `Sync failed: ${error.message}`
        });
      } catch (logErr) {}
      throw error;
    }
  }

  /**
   * Sync 4me record to Jira
   */
  static async sync4meToJira(xurrentAdapter, jiraAdapter, record, syncLink) {
    try {
      // Transform 4me record to Jira format
      const jiraData = {
        fields: {
          summary: record.subject || record.title || 'Synced from 4me',
          description: record.description || ''
        }
      };

      // Map impact to priority
      const impactMap = {
        'top': 'Highest', 'high': 'High', 'medium': 'Medium', 'low': 'Low'
      };
      if (record.impact) {
        jiraData.fields.priority = { name: impactMap[record.impact] || 'Medium' };
      }

      let result;
      const issueKey = syncLink.jira_issue_key;

      // CASE 1: Note-only event — just forward the comment, don't touch the issue
      if (record.note && !record.subject && !record.title && !record.status) {
        if (record.is_internal) {
          console.log(`🔒 Skipping internal 4me note for #${record.id} -> Jira ${issueKey}`);
        } else if (!record.note.includes('🔄 Synced from')) {
          console.log(`💬 Forwarding 4me external note for #${record.id} to Jira ${issueKey}`);
          this.markAsRecentlyUpdated('jira', issueKey);
          await jiraAdapter.addComment(issueKey, `[4me] ${record.note}`);
        }
        return {
          key: issueKey,
          id: record.id,
          synced_at: new Date().toISOString()
        };
      }

      // CASE 2: Status change — transition the Jira issue
      if (record.status) {
        // Fallback strategy: checks English standard first, then Turkish custom names
        const statusMap4meToJira = {
          'assigned': ['To Do', 'Yapılacaklar'],
          'accepted': ['To Do', 'Yapılacaklar'],
          'in_progress': ['In Progress', 'Devam Ediyor'],
          'waiting_for': ['In Review', 'Devam Ediyor', 'In Progress'],
          'waiting_for_customer': ['In Review', 'Devam Ediyor', 'In Progress'],
          'completed': ['Done', 'Bitti', 'Tamamlandı', 'Çözümlendi'],
          'declined': ['Done', 'İPTAL EDİLDİ', 'Canceled', 'Bitti']
        };

        const jiraStatuses = statusMap4meToJira[record.status];
        if (jiraStatuses) {
          console.log(`🔀 Status sync: 4me "${record.status}" → Jira possibilities: [${jiraStatuses.join(', ')}] for ${issueKey}`);
          this.markAsRecentlyUpdated('jira', issueKey);
          await jiraAdapter.transitionIssue(issueKey, jiraStatuses);
        } else {
          console.warn(`⚠️ Unknown 4me status: "${record.status}" — skipping transition`);
        }

        // Also forward the note if present alongside status
        if (record.note && !record.note.includes('🔄 Synced from')) {
          if (record.is_internal) {
            console.log(`🔒 Skipping internal 4me note (with status) for #${record.id} -> Jira ${issueKey}`);
          } else {
            console.log(`💬 Forwarding 4me external note (with status) for #${record.id} to Jira ${issueKey}`);
            this.markAsRecentlyUpdated('jira', issueKey);
            await jiraAdapter.addComment(issueKey, `[4me] ${record.note}`);
          }
        }

        return {
          key: issueKey,
          id: record.id,
          synced_at: new Date().toISOString()
        };
      }

      // CASE 2: Full update — update the Jira issue fields
      if (issueKey) {
        this.markAsRecentlyUpdated('jira', issueKey);
        try {
          await jiraAdapter.updateIssue(issueKey, {
            summary: record.subject || record.title,
            description: record.description
          });
        } catch (updateErr) {
          console.warn(`⚠️ Jira issue update failed for ${issueKey}: ${updateErr.message}`);
          // Don't throw — still try to add the note
        }
        result = { key: issueKey };

        // Also forward any note
        if (record.note && !record.note.includes('🔄 Synced from')) {
          console.log(`💬 Forwarding 4me note for #${record.id} to Jira ${issueKey}`);
          await jiraAdapter.addComment(issueKey, `[4me] ${record.note}`);
        }
      } else {
        // Create new Jira issue
        result = await jiraAdapter.createIssue(jiraData);
        if (result && result.key) {
          await db.updateSyncLink(syncLink.id, { jira_issue_key: result.key, sync_status: 'synced', last_sync_at: new Date().toISOString() });
          if (record.note && !record.note.includes('🔄 Synced from')) {
            await jiraAdapter.addComment(result.key, `[4me] ${record.note}`);
          }
        }
      }

      // Notification comment only if no real note was forwarded
      if (!record.note) {
        const comment = `🔄 Synced from 4me (Request #${record.id})\n` +
                       `Status: ${record.status || 'Updated'}\n` +
                       `Impact: ${record.impact || 'Unknown'}`;
        await jiraAdapter.addComment(result?.key || issueKey, comment);
      }

      // Log success to DB
      await db.addSyncLog({
        tenant_id: tenant.id || tenant.slug,
        event_type: 'incident_updated',
        direction: 'xument_to_jira',
        jira_issue_key: result?.key || issueKey,
        xument_id: record.id,
        status: 'success',
        message: `Successfully synced 4me incident #${record.id} to Jira issue ${result?.key || issueKey}`
      });

      return {
        key: result?.key || issueKey,
        id: record.id,
        synced_at: new Date().toISOString()
      };
    } catch (error) {
      console.error(`Error syncing 4me record ${record.id} to Jira:`, error.message);
      try {
        await db.addSyncLog({
          tenant_id: tenant.id || tenant.slug,
          event_type: 'incident_updated',
          direction: 'xument_to_jira',
          xument_id: record?.id,
          status: 'error',
          message: `Sync failed: ${error.message}`
        });
      } catch (logErr) {}
      throw error;
    }
  }

  /**
   * Generate webhook URL for tenant
   */
  static generateWebhookUrl(baseUrl, tenantId, webhookType) {
    return `${baseUrl}/api/webhooks/${webhookType}/${tenantId}`;
  }

  /**
   * Generate webhook secret
   */
  static generateWebhookSecret() {
    return crypto.randomBytes(32).toString('hex');
  }
}

module.exports = WebhookProcessor;
