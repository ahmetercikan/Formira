/**
 * Application Configuration
 */

module.exports = {
  // Server
  port: process.env.PORT || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',

  // Jira
  jira: {
    host: process.env.JIRA_HOST,
    email: process.env.JIRA_EMAIL,
    apiToken: process.env.JIRA_API_TOKEN,
    
    // Validate Jira config
    validate() {
      const required = ['host', 'email', 'apiToken'];
      const missing = required.filter(key => !this[key]);
      if (missing.length > 0) {
        throw new Error(`Missing Jira config: ${missing.join(', ')}`);
      }
    }
  },

  // Xurrent (4me)
  xurrent: {
    apiKey: process.env.XURRENT_API_KEY,
    accountId: process.env.XURRENT_ACCOUNT_ID,
    baseUrl: 'https://api.xurrent.com/v1',
    
    // Validate Xurrent config
    validate() {
      const required = ['apiKey', 'accountId'];
      const missing = required.filter(key => !this[key]);
      if (missing.length > 0) {
        throw new Error(`Missing Xurrent config: ${missing.join(', ')}`);
      }
    }
  },

  // Project Mapping (Jira Key → 4me Project ID)
  projectMapping: (() => {
    try {
      return JSON.parse(process.env.PROJECT_MAPPING || '{}');
    } catch (e) {
      console.warn('Invalid PROJECT_MAPPING format, using empty mapping');
      return {};
    }
  })(),

  // Logging
  logging: {
    level: process.env.LOG_LEVEL || 'info',
    format: 'combined'
  },

  // Webhook settings
  webhook: {
    secret: process.env.WEBHOOK_SECRET || null,
    timeout: 30000 // 30 seconds
  }
};
