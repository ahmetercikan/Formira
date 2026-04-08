const db = require('./database');
const { v4: uuidv4 } = require('uuid');
const AdapterFactory = require('./adapters/AdapterFactory');
const jiraService = require('./jiraService');

/**
 * Advanced Sync Service
 * Handles batch synchronization with error recovery and retry logic
 * Multi-tenant aware: loops through all active tenants
 */
class SyncService {
  constructor() {
    this.batchId = null;
    this.stats = {
      total: 0,
      success: 0,
      failed: 0,
      retried: 0,
      skipped: 0
    };
  }

  /**
   * Main entry point for the scheduler: Sync all active tenants
   */
  async syncAllTenants(options = {}) {
    try {
      const tenants = await db.dbAll("SELECT * FROM tenants WHERE status = 'active' AND sync_enabled = 1");
      
      console.log(`\n🌍 Starting global sync for ${tenants.length} tenants`);
      
      const overallStats = {
        tenantsProcessed: 0,
        totalIssues: 0,
        totalSuccess: 0,
        totalFailed: 0
      };

      for (const tenant of tenants) {
        try {
          // Get decrypted tenant info for credentials
          const fullTenant = await db.getTenant(tenant.id);
          
          console.log(`\n🏢 Syncing tenant: ${fullTenant.name} (${fullTenant.id})`);
          
          const tenantStats = await this.syncJiraToXurrent(fullTenant.id, options);
          
          overallStats.tenantsProcessed++;
          overallStats.totalIssues += tenantStats.total;
          overallStats.totalSuccess += tenantStats.success;
          overallStats.totalFailed += tenantStats.failed;
        } catch (tenantError) {
          console.error(`❌ Error syncing tenant ${tenant.name}:`, tenantError.message);
        }
      }

      console.log(`\n✅ Global sync completed for ${overallStats.tenantsProcessed} tenants`);
      return overallStats;
    } catch (error) {
      console.error('💥 Fatal error in syncAllTenants:', error.message);
      throw error;
    }
  }

  /**
   * Sync issues from Jira to Xurrent for a specific tenant
   */
  async syncJiraToXurrent(tenantId, options = {}) {
    const maxIssues = options.maxIssues || 100;
    const maxRetries = options.maxRetries || 3;
    const retryDelayMs = options.retryDelayMs || 1000;

    this.batchId = uuidv4();
    this.stats = { total: 0, success: 0, failed: 0, retried: 0, skipped: 0 };

    try {
      const tenant = await db.getTenant(tenantId);
      if (!tenant) throw new Error('Tenant not found');

      // Initialize adapters for this tenant
      const jiraAdapter = AdapterFactory.getAdapter('jira', {
        jira_host: tenant.jira_host,
        jira_email: tenant.jira_email,
        jira_api_token: tenant.jira_api_token_encrypted,
        jira_project_key: tenant.jira_project_key
      });

      const xurrentAdapter = AdapterFactory.getAdapter('xurrent', {
        xurrent_api_key: tenant.xurrent_api_key_encrypted,
        xurrent_account_id: tenant.xurrent_account_id,
        xurrent_api_endpoint: tenant.xurrent_api_endpoint
      });

      // Fetch new/modified issues from Jira
      console.log(`📥 Fetching issues from Jira for ${tenant.name}...`);
      const jiraIssues = await this._getJiraIssues(jiraAdapter, tenant.jira_project_key, maxIssues);

      if (jiraIssues.length === 0) {
        console.log('ℹ️ No issues to sync');
        return this.stats;
      }

      console.log(`Found ${jiraIssues.length} issues to process\n`);
      this.stats.total = jiraIssues.length;

      // Process each issue
      for (const issue of jiraIssues) {
        const result = await this._processIssueWithRetry(
          tenant,
          issue,
          jiraAdapter,
          xurrentAdapter,
          maxRetries,
          retryDelayMs
        );

        if (result.status === 'success') this.stats.success++;
        else if (result.status === 'failed') this.stats.failed++;
        else if (result.status === 'skipped') this.stats.skipped++;
      }

      return this.stats;
    } catch (error) {
      console.error(`❌ Sync batch failed for tenant ${tenantId}:`, error.message);
      return this.stats;
    }
  }

  /**
   * Process a single issue with retry logic
   */
  async _processIssueWithRetry(tenant, issue, jiraAdapter, xurrentAdapter, maxRetries, retryDelayMs) {
    let lastError = null;
    let attempt = 0;

    while (attempt <= maxRetries) {
      try {
        attempt++;
        console.log(`Processing ${issue.key} (attempt ${attempt}/${maxRetries + 1})...`);

        // Use mapping logic from jiraService
        const mapped = jiraService.mapToXurrent(issue, tenant.jira_host);

        // Apply tenant-level overrides (Service instance, category, etc.)
        if (tenant.xurrent_service_instance_id) {
          mapped.service_instance_id = tenant.xurrent_service_instance_id;
        }

        // Apply advanced JSON overrides if available for this tenant
        try {
          const config = await db.dbGet('SELECT * FROM integration_configs WHERE tenant_id = ? LIMIT 1', [tenant.id]);
          if (config && config.field_mappings) {
            const overrides = JSON.parse(config.field_mappings);
            // Merge overrides into the mapped object
            Object.assign(mapped, overrides);
          }
        } catch (e) {
          // No advanced config found, continue with basics
        }

        // Check if already exists in sync_links table
        const syncLink = await db.getSyncLink(tenant.id, issue.key);

        let result;
        let action = 'create';

        // Build a safe update payload (only fields 4me accepts on PATCH)
        // Do NOT include: note, source_id, first_line_support_member, custom_fields, status
        const updatePayload = {};
        if (mapped.subject) updatePayload.subject = mapped.subject;
        if (mapped.impact) updatePayload.impact = mapped.impact;

        if (syncLink && syncLink.xument_id) {
          result = await xurrentAdapter.updateIncident(syncLink.xument_id, updatePayload);
          result = { id: syncLink.xument_id };
          action = 'update';
        } else {
          // If no link, also check by source_id in 4me to be safe
          const existingInXurrent = await xurrentAdapter.findBySourceId(issue.key);
          if (existingInXurrent) {
            result = await xurrentAdapter.updateIncident(existingInXurrent.id, updatePayload);
            result = { id: existingInXurrent.id };
            action = 'update';
            // Create the link since it was missing
            await db.createSyncLink(tenant.id, {
              jira_issue_key: issue.key,
              jira_issue_id: issue.id,
              xument_id: existingInXurrent.id
            });
          } else {
            const newId = await xurrentAdapter.createIncident(mapped);
            result = { id: newId };
            action = 'create';
            console.log(`✨ Created 4me record #${newId} for ${issue.key}`);

            await db.createSyncLink(tenant.id, {
              jira_issue_key: issue.key,
              jira_issue_id: issue.id,
              xument_id: newId
            });
          }
        }

        // WRITE 4ME ID BACK TO JIRA (works for both create and update)
        try {
          const jira4meField = tenant.jira_4me_id_field || process.env.JIRA_4ME_CUSTOM_FIELD_ID;
          if (jira4meField && result && result.id) {
            console.log(`✍️ Writing 4me ID #${result.id} back to Jira field ${jira4meField} for ${issue.key}`);
            await jiraAdapter.updateIssue(issue.key, {
              customFields: {
                [jira4meField]: String(result.id)
              }
            });
          }
        } catch (jiraErr) {
          console.warn(`⚠️ Failed to write 4me ID back to Jira: ${jiraErr.message}`);
        }

        // Log success
        await db.addSyncLog({
          tenant_id: tenant.id,
          event_type: action,
          direction: 'jira_to_xurrent',
          jira_issue_key: issue.key,
          xument_id: result.id,
          status: 'success',
          message: `Synced ${issue.key} to Xurrent (${action})`,
          request_payload: { attempt, mapped, result }
        });

        console.log(`✅ ${issue.key} synced (${action})`);
        return { issue: issue.key, status: 'success', action, result };

      } catch (error) {
        lastError = error;
        console.warn(`⚠️ Attempt ${attempt} failed for ${issue.key}: ${error.message}`);
        
        // Handle 404 - If target record in 4me doesn't exist, remove the broken link so next attempt can recreate
        if (error.message.includes('404')) {
          console.log(`🔎 [STALE ID DETECTED] Removing broken link for ${issue.key} from database...`);
          await db.deleteSyncLinkByJiraKey(tenant.id, issue.key);
          // Decrease attempt count slightly to effectively "retry" the same attempt immediately with the link gone
          attempt--; 
        } else {
          if (attempt <= maxRetries) await this._delay(retryDelayMs);
        }
      }
    }

    // All retries exhausted
    console.error(`❌ ${issue.key} failed after ${maxRetries + 1} attempts`);
    await db.addSyncError(issue.key, null, lastError.message, lastError.code, lastError.stack, tenant.id);

    return { issue: issue.key, status: 'failed', error: lastError.message };
  }

  /**
   * Get Jira issues using the provided adapter
   */
  async _getJiraIssues(jiraAdapter, projectKey, maxIssues) {
    try {
      const projectFilter = projectKey ? `project = "${projectKey}"` : '1=1';
      const jql = `${projectFilter} AND updated >= -24h ORDER BY updated DESC`;
      const response = await jiraAdapter.queryIssues(jql, 0, maxIssues);
      return response.issues || [];
    } catch (error) {
      console.error('Error fetching Jira issues:', error.message);
      return [];
    }
  }

  _delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = new SyncService();

