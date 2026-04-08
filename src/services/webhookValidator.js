/**
 * Webhook Signature Validation
 * Validates incoming Jira webhooks using HMAC-SHA256
 */

const crypto = require('crypto');

class WebhookValidator {
  /**
   * Validate Jira webhook signature
   * @param {string} requestBody - Raw request body
   * @param {string} signature - X-Atlassian-Webhook-Signature header
   * @param {string} webhookSecret - Webhook secret from Jira
   * @returns {boolean} - Is valid
   */
  static validateJiraSignature(requestBody, signature, webhookSecret) {
    if (!signature || !webhookSecret) {
      console.warn('⚠️ Missing signature or webhook secret');
      return false;
    }

    try {
      // Jira uses: HMAC SHA256 of the request body
      const hash = crypto
        .createHmac('sha256', webhookSecret)
        .update(requestBody)
        .digest('base64');

      const expectedSignature = `sha256=${hash}`;
      
      // Constant-time comparison to prevent timing attacks
      return crypto.timingSafeEqual(
        Buffer.from(signature),
        Buffer.from(expectedSignature)
      );
    } catch (error) {
      console.error('❌ Signature validation error:', error.message);
      return false;
    }
  }

  /**
   * Validate webhook payload structure
   * @param {object} payload - Webhook payload
   * @returns {object} - Validation result
   */
  static validatePayload(payload) {
    const errors = [];

    if (!payload.webhookEvent) {
      errors.push('Missing webhookEvent');
    }

    if (!payload.issue) {
      errors.push('Missing issue object');
    }

    if (payload.issue && !payload.issue.key) {
      errors.push('Missing issue.key');
    }

    if (payload.issue && !payload.issue.fields) {
      errors.push('Missing issue.fields');
    }

    return {
      isValid: errors.length === 0,
      errors
    };
  }

  /**
   * Rate limiting check (simple in-memory)
   * @param {string} sourceIp - Source IP address
   * @param {number} maxPerMinute - Max requests per minute
   * @returns {boolean} - Is allowed
   */
  static checkRateLimit(sourceIp, maxPerMinute = 100) {
    if (!this.rateLimitMap) {
      this.rateLimitMap = new Map();
    }

    const now = Date.now();
    const oneMinuteAgo = now - 60000;

    let records = this.rateLimitMap.get(sourceIp) || [];
    records = records.filter(timestamp => timestamp > oneMinuteAgo);

    if (records.length >= maxPerMinute) {
      console.warn(`⚠️ Rate limit exceeded for ${sourceIp}`);
      return false;
    }

    records.push(now);
    this.rateLimitMap.set(sourceIp, records);

    return true;
  }
}

module.exports = WebhookValidator;
