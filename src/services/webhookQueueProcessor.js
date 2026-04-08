/**
 * Webhook Queue Processor
 * Processes failed webhook deliveries with exponential backoff retry logic
 */

const db = require('./database');
const fetch = require('node-fetch');

class WebhookQueueProcessor {
  constructor(options = {}) {
    this.isRunning = false;
    this.interval = options.interval || 30000; // Check every 30 seconds
    this.maxConcurrent = options.maxConcurrent || 5;
    this.intervalId = null;
  }

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    console.log('🔄 Webhook Queue Processor started');
    this.process();
  }

  stop() {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
    }
    console.log('⏹️ Webhook Queue Processor stopped');
  }

  async process() {
    if (!this.isRunning) return;

    try {
      // Get pending retries that are ready
      const pendingRetries = await db.getPendingRetries(this.maxConcurrent);

      if (pendingRetries.length > 0) {
        console.log(`📦 Processing ${pendingRetries.length} pending webhook retries`);
        
        for (const queueItem of pendingRetries) {
          try {
            await this.processQueueItem(queueItem);
          } catch (error) {
            console.error(`❌ Error processing queue item ${queueItem.id}:`, error.message);
          }
        }
      }
    } catch (error) {
      console.error('❌ Error in webhook queue processor:', error.message);
    }

    // Schedule next run
    this.intervalId = setTimeout(() => {
      this.process();
    }, this.interval);
  }

  async processQueueItem(queueItem) {
    try {
      // Get webhook details
      const webhook = await db.getWebhook(queueItem.webhook_id);
      if (!webhook) {
        await db.moveToDeadLetter(queueItem.id, 'Webhook deleted');
        return;
      }

      if (webhook.status === 'inactive') {
        await db.moveToDeadLetter(queueItem.id, 'Webhook is inactive');
        return;
      }

      // Parse payload
      const payload = typeof queueItem.payload === 'string' 
        ? JSON.parse(queueItem.payload) 
        : queueItem.payload;

      const headers = webhook.headers ? JSON.parse(webhook.headers) : {};
      headers['Content-Type'] = 'application/json';

      // Attempt delivery
      console.log(`🚀 Retrying webhook delivery: ${webhook.name} (attempt ${queueItem.retry_count + 1})`);
      
      const response = await fetch(webhook.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        timeout: 10000
      });

      if (response.ok) {
        // Success! Update queue item status
        await db.updateQueuedWebhookRetry(queueItem.id, { success: true });
        console.log(`✅ Webhook delivered successfully: ${webhook.name}`);
        
        // Log success
        if (queueItem.log_id) {
          await db.createWebhookLog({
            tenant_id: queueItem.tenant_id,
            webhook_id: webhook.id,
            event: queueItem.event,
            status: 'success',
            request_payload: JSON.stringify(payload),
            response_status: response.status,
            response_body: null
          });
        }
      } else {
        // Failure - check if we should retry
        const errorMsg = `HTTP ${response.status}`;
        const resultBody = await response.text();
        
        if (queueItem.retry_count + 1 >= queueItem.max_retries) {
          // Max retries exceeded - move to dead letter
          await db.moveToDeadLetter(queueItem.id, `Failed after ${queueItem.max_retries} retries: ${errorMsg}`);
          console.log(`💀 Webhook moved to dead letter: ${webhook.name}`);
        } else {
          // Schedule retry
          await db.updateQueuedWebhookRetry(queueItem.id, { success: false, error: errorMsg });
          console.log(`⏳ Webhook retry scheduled: ${webhook.name} (next attempt in ${this.getBackoffDelay(queueItem.retry_count + 1)}ms)`);
        }
      }
    } catch (error) {
      // Network or parsing error
      const queueItem = await db.getQueuedWebhook(queueItem.id);
      
      if (queueItem.retry_count + 1 >= queueItem.max_retries) {
        await db.moveToDeadLetter(queueItem.id, `Error: ${error.message}`);
        console.log(`💀 Webhook moved to dead letter (error): ${queueItem.webhook_id}`);
      } else {
        await db.updateQueuedWebhookRetry(queueItem.id, { success: false, error: error.message });
        console.log(`⏳ Webhook retry scheduled after error: ${error.message}`);
      }
    }
  }

  getBackoffDelay(retryCount) {
    const baseDelay = 5000; // 5 seconds
    const multiplier = 2.0;
    return baseDelay * Math.pow(multiplier, retryCount);
  }
}

// Create and export processor instance
const processor = new WebhookQueueProcessor();

module.exports = processor;
