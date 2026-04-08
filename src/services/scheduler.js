const cron = require('node-cron');
const syncService = require('./syncService');
const db = require('./database');
const syncQueue = require('./syncQueue');

class SyncScheduler {
  constructor() {
    this.task = null;
    this.isRunning = false;
    this.lastRunTime = null;
  }

  /**
   * Start the automatic sync scheduler
   */
  async start(intervalMinutes = 5) {
    if (this.task) {
      console.log('Scheduler already running');
      return;
    }

    const validInterval = Math.max(1, Math.min(1440, intervalMinutes));
    const cronExpression = `*/${validInterval} * * * *`;

    this.task = cron.schedule(cronExpression, async () => {
      if (!this.isRunning) {
        await this.runSync();
      }
    });

    console.log(`✅ Sync scheduler started (every ${validInterval} minutes)`);
  }

  /**
   * Stop the scheduler
   */
  stop() {
    if (this.task) {
      this.task.stop();
      this.task = null;
      console.log('⏹ Sync scheduler stopped');
    }
  }

  /**
   * Manually trigger a sync operation
   */
  async runSync() {
    if (this.isRunning) {
      console.log('⚠ Sync already in progress, skipping');
      return;
    }

    try {
      const syncEnabled = await db.dbGet("SELECT value FROM settings WHERE key = 'sync_enabled' LIMIT 1").catch(() => null);
      if (syncEnabled && syncEnabled.value === 'false') {
        console.log('ℹ Sync is disabled in settings');
        return;
      }
    } catch (err) {
      // If settings table doesn't exist, continue with sync
      console.warn('Settings check skipped:', err.message);
    }

    this.isRunning = true;
    this.lastRunTime = new Date();

    try {
      console.log(`\n🔄 Starting scheduled sync at ${this.lastRunTime.toISOString()}`);

      // Process retry queue first
      console.log('⏳ Processing retry queue...');
      const queueStats = await syncQueue.processPendingQueue();
      if (queueStats.processed > 0) {
        console.log(`✅ Queue processed: ${queueStats.successful} successful, ${queueStats.failed} failed`);
      }

      // Get max retries from settings (with safe fallback)
      let maxRetries = 3;
      let retryDelaySeconds = 30;
      try {
        const maxRetriesSetting = await db.dbGet("SELECT value FROM settings WHERE key = 'max_retries' LIMIT 1").catch(() => null);
        const retryDelaySetting = await db.dbGet("SELECT value FROM settings WHERE key = 'retry_delay_seconds' LIMIT 1").catch(() => null);
        if (maxRetriesSetting) maxRetries = parseInt(maxRetriesSetting.value) || 3;
        if (retryDelaySetting) retryDelaySeconds = parseInt(retryDelaySetting.value) || 30;
      } catch (err) {
        // Use defaults
      }

      // Run sync with error handling
      const stats = await syncService.syncAllTenants({
        maxIssues: 100,
        maxRetries: maxRetries,
        retryDelayMs: retryDelaySeconds * 1000
      });

      // Clean up old queue records
      const cleaned = await syncQueue.cleanupOldRecords();
      if (cleaned > 0) {
        console.log(`🧹 Cleaned ${cleaned} old queue records`);
      }

      console.log(`✅ Scheduled sync completed`);

    } catch (err) {
      console.error('💥 Fatal error during scheduled sync:', err.message);
    } finally {
      this.isRunning = false;
    }
  }

  /**
   * Reschedule with new interval
   */
  async reconfigure(intervalMinutes) {
    this.stop();
    await new Promise(resolve => setTimeout(resolve, 1000));
    await this.start(intervalMinutes);
  }

  /**
   * Get scheduler status
   */
  getStatus() {
    return {
      running: this.isRunning || (this.task !== null),
      lastRunTime: this.lastRunTime,
      nextRunTime: this.task ? 'scheduled' : 'not scheduled'
    };
  }
}

module.exports = new SyncScheduler();
