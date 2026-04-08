/**
 * Sync Queue & Retry System
 * Handles failed syncs with exponential backoff retry logic
 */

const db = require('./database');
const xurrentService = require('./xurrentService');

class SyncQueue {
  /**
   * Add failed sync to retry queue
   * @param {string} jiraKey - Jira issue key
   * @param {object} payload - Sync payload
   * @param {string} errorMessage - Error message
   * @param {number} retryCount - Current retry attempt
   * @returns {Promise<object>} - Queue record
   */
  static async addToQueue(jiraKey, payload, errorMessage, retryCount = 0) {
    try {
      const nextRetryTime = this.calculateNextRetryTime(retryCount);

      const query = `
        INSERT INTO sync_queue 
        (jira_key, payload, error_message, retry_count, next_retry_time, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      `;

      const values = [
        jiraKey,
        JSON.stringify(payload),
        errorMessage,
        retryCount,
        nextRetryTime,
        'pending'
      ];

      const result = await db.dbRun(query, values);

      console.log(`📦 Added ${jiraKey} to retry queue (attempt ${retryCount + 1})`);

      return { id: result.lastID, retryCount, nextRetryTime };
    } catch (error) {
      console.error('❌ Failed to add to queue:', error.message);
      throw error;
    }
  }

  /**
   * Calculate exponential backoff retry time
   * Retry pattern: 1min, 5min, 15min, 1hour, 4hours, 24hours
   * @param {number} retryCount - Current retry attempt (0-based)
   * @returns {Date} - Next retry timestamp
   */
  static calculateNextRetryTime(retryCount) {
    const delays = [
      60,        // 1 minute
      300,       // 5 minutes
      900,       // 15 minutes
      3600,      // 1 hour
      14400,     // 4 hours
      86400      // 24 hours
    ];

    const delaySeconds = delays[Math.min(retryCount, delays.length - 1)];
    const nextTime = new Date(Date.now() + delaySeconds * 1000);

    return nextTime.toISOString();
  }

  /**
   * Process pending queue items
   * Runs periodically to retry failed syncs
   * @returns {Promise<object>} - Summary of processed items
   */
  static async processPendingQueue() {
    try {
      // Find items ready for retry
      const query = `
        SELECT * FROM sync_queue 
        WHERE status = 'pending' 
        AND next_retry_time <= datetime('now')
        AND retry_count < 6
        LIMIT 10
      `;

      const items = await db.dbAll(query);

      if (items.length === 0) {
        return { processed: 0, successful: 0, failed: 0 };
      }

      console.log(`⏳ Processing ${items.length} pending sync items...`);

      let successful = 0;
      let failed = 0;

      for (const item of items) {
        try {
          const payload = JSON.parse(item.payload);

          // Try to sync again
          const result = await xurrentService.createRequest(payload);

          // Mark as successful
          await db.dbRun(
            `UPDATE sync_queue SET status = 'success', updated_at = datetime('now') WHERE id = ?`,
            [item.id]
          );

          await db.addSyncLog({
            tenant_id: null,
            event_type: 'retry_success',
            direction: 'jira_to_xurrent',
            jira_issue_key: item.jira_key,
            xument_id: result.id,
            status: 'success',
            message: `Retry successful after ${item.retry_count} attempts`,
            request_payload: { retryAttempt: item.retry_count }
          });

          console.log(`✅ ${item.jira_key}: Retry successful (attempt ${item.retry_count + 1})`);
          successful++;

        } catch (error) {
          // Check if we should retry again
          if (item.retry_count < 5) {
            const nextRetryTime = this.calculateNextRetryTime(item.retry_count + 1);

            await db.dbRun(
              `UPDATE sync_queue SET retry_count = ?, next_retry_time = ?, error_message = ?, updated_at = datetime('now') WHERE id = ?`,
              [item.retry_count + 1, nextRetryTime, error.message, item.id]
            );

            console.log(`⚠️ ${item.jira_key}: Retry failed, scheduled next attempt (${item.retry_count + 2}/${6})`);
          } else {
            // Max retries exceeded
            await db.dbRun(
              `UPDATE sync_queue SET status = 'failed', error_message = ?, updated_at = datetime('now') WHERE id = ?`,
              [error.message, item.id]
            );

            await db.addSyncLog({
              tenant_id: null,
              event_type: 'retry_exhausted',
              direction: 'jira_to_xurrent',
              jira_issue_key: item.jira_key,
              status: 'error',
              message: `Sync failed after 6 retry attempts: ${error.message}`,
              request_payload: { maxAttemptsExceeded: true }
            });

            console.error(`❌ ${item.jira_key}: Max retry attempts exceeded`);
          }

          failed++;
        }
      }

      return {
        processed: items.length,
        successful,
        failed,
        timestamp: new Date().toISOString()
      };

    } catch (error) {
      console.error('❌ Error processing queue:', error.message);
      return { processed: 0, successful: 0, failed: 0, error: error.message };
    }
  }

  /**
   * Get queue statistics
   * @returns {Promise<object>} - Queue stats
   */
  static async getQueueStats() {
    try {
      const stats = await db.dbGet(`
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
          SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as successful,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
          AVG(retry_count) as avg_retry_count
        FROM sync_queue
      `);

      return stats;
    } catch (error) {
      console.error('❌ Error getting queue stats:', error.message);
      return { total: 0, pending: 0, successful: 0, failed: 0 };
    }
  }

  /**
   * Clear old successful queue items (older than 7 days)
   * @returns {Promise<number>} - Number of records deleted
   */
  static async cleanupOldRecords() {
    try {
      const result = await db.dbRun(`
        DELETE FROM sync_queue 
        WHERE status = 'success' 
        AND updated_at < datetime('now', '-7 days')
      `);

      if (result.changes > 0) {
        console.log(`🧹 Cleaned up ${result.changes} old queue records`);
      }

      return result.changes;
    } catch (error) {
      console.error('❌ Error cleaning up queue:', error.message);
      return 0;
    }
  }
}

module.exports = SyncQueue;
