/**
 * Jira REST API Adapter
 * Handles all Jira Cloud API interactions
 */

const axios = require('axios');
const crypto = require('crypto');

const BaseAdapter = require('./BaseAdapter');

class JiraAdapter extends BaseAdapter {
  constructor(config) {
    super(config);
    this.host = config.jira_host;
    this.email = config.jira_email;
    this.apiToken = config.jira_api_token;
    this.projectKey = config.jira_project_key;
    this.webhookSecret = config.jira_webhook_secret;
    let baseUrl = this.host;
    if (!baseUrl.startsWith('http')) {
      baseUrl = `https://${this.host}`;
    }
    // Remove trailing slash if present
    baseUrl = baseUrl.replace(/\/$/, '');

    this.client = axios.create({
      baseURL: `${baseUrl}/rest/api/3`,
      auth: {
        username: this.email,
        password: this.apiToken
      },
      headers: { 'Content-Type': 'application/json' }
    });
  }

  /**
   * Get single issue
   */
  async getIssue(issueKey) {
    try {
      const response = await this.client.get(`/issue/${issueKey}`, {
        params: { expand: 'changelog' }
      });
      return this.parseIssue(response.data);
    } catch (error) {
      throw new Error(`Jira: Failed to get issue ${issueKey}: ${error.message}`);
    }
  }

  /**
   * Query issues by JQL
   */
  async queryIssues(jql, startAt = 0, maxResults = 50) {
    try {
      console.log(`🔍 [DEBUG] Jira Search - BaseURL: ${this.client.defaults.baseURL}`);
      console.log(`🔍 [DEBUG] Jira Search - Full URL: ${this.client.defaults.baseURL}/search/jql`);
      console.log(`🔍 [DEBUG] Jira Search - JQL: ${jql}`);
      
      const response = await this.client.get('/search/jql', {
        params: { 
          jql, 
          startAt, 
          maxResults, 
          fields: '*all',
          expand: 'changelog' 
        }
      });
      return {
        total: response.data.total,
        issues: (response.data.issues || [])
          .map(issue => this.parseIssue(issue))
          .filter(issue => issue !== null)
      };
    } catch (error) {
      console.error(`❌ [DEBUG] Jira Query Failed: ${error.message}`);
      if (error.response) {
        console.error(`❌ [DEBUG] Response Data:`, error.response.data);
        console.error(`❌ [DEBUG] Response Status: ${error.response.status}`);
      }
      throw new Error(`Jira: JQL query failed: ${error.message}`);
    }
  }

  /**
   * Create new issue
   */
  async createIssue(projectKey, issueData) {
    try {
      const response = await this.client.post('/issues', {
        fields: {
          project: { key: projectKey },
          summary: issueData.summary,
          description: issueData.description,
          issuetype: { name: issueData.issueType || 'Bug' },
          priority: issueData.priority ? { name: issueData.priority } : undefined,
          assignee: issueData.assignee ? { name: issueData.assignee } : undefined,
          labels: issueData.labels || [],
          ...issueData.customFields
        }
      });
      return response.data.key;
    } catch (error) {
      throw new Error(`Jira: Failed to create issue: ${error.message}`);
    }
  }

  /**
   * Update issue
   */
  async updateIssue(issueKey, updates) {
    try {
      await this.client.put(`/issue/${issueKey}`, {
        fields: {
          summary: updates.summary,
          description: updates.description,
          priority: updates.priority ? { name: updates.priority } : undefined,
          assignee: updates.assignee ? { name: updates.assignee } : undefined,
          status: updates.status ? { name: updates.status } : undefined,
          labels: updates.labels,
          ...updates.customFields
        }
      });
      return true;
    } catch (error) {
      throw new Error(`Jira: Failed to update ${issueKey}: ${error.message}`);
    }
  }

  /**
   * Transition issue to a new status (Jira requires Transitions API)
   */
  async transitionIssue(issueKey, targetStatusNames) {
    try {
      // Allow passing a single string or an array
      const targets = Array.isArray(targetStatusNames) ? targetStatusNames.map(s => s.toLowerCase()) : [targetStatusNames.toLowerCase()];

      // Get available transitions
      const response = await this.client.get(`/issue/${issueKey}/transitions`);
      const transitions = response.data.transitions || [];

      // Find matching transition
      const transition = transitions.find(t => 
        targets.includes(t.name.toLowerCase()) || 
        targets.includes(t.to.name.toLowerCase())
      );

      if (!transition) {
        const available = transitions.map(t => `"${t.to.name}"`).join(', ');
        const wanted = targets.join(', ');
        console.warn(`⚠️ Jira: No transition to any of [${wanted}] for ${issueKey}. Available in workflow: ${available}`);
        return false;
      }

      // Execute transition
      await this.client.post(`/issue/${issueKey}/transitions`, {
        transition: { id: transition.id }
      });

      console.log(`✅ Jira: Transitioned ${issueKey} → "${transition.to.name}"`);
      return true;
    } catch (error) {
      console.warn(`⚠️ Jira: Failed to transition ${issueKey}: ${error.message}`);
      return false;
    }
  }

  /**
   * Add comment to issue
   */
  async addComment(issueKey, text) {
    try {
      await this.client.post(`/issue/${issueKey}/comment`, {
        body: {
          version: 1,
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text }]
            }
          ]
        }
      });
      return true;
    } catch (error) {
      console.warn(`Jira: Failed to add comment on ${issueKey}: ${error.message}`);
      return false;
    }
  }

  /**
   * Register webhook
   */
  async registerWebhook(callbackUrl) {
    try {
      const response = await this.client.post('/webhooks', {
        name: 'DGPays Integration',
        url: callbackUrl,
        events: [
          'jira:issue_created',
          'jira:issue_updated',
          'jira:issue_deleted'
        ]
      });
      return response.data.id;
    } catch (error) {
      throw new Error(`Jira: Failed to register webhook: ${error.message}`);
    }
  }

  /**
   * Validate webhook signature
   */
  validateSignature(body, signature) {
    const hash = crypto
      .createHmac('sha256', this.webhookSecret)
      .update(body)
      .digest('base64');
    return hash === signature;
  }

  /**
   * Parse Jira issue response
   */
  parseIssue(rawIssue) {
    if (!rawIssue || !rawIssue.fields) {
      console.warn(`⚠️ [DEBUG] Skipping malformed issue: ${rawIssue?.key || 'unknown'}`);
      return null;
    }
    
    return {
      key: rawIssue.key,
      id: rawIssue.id,
      summary: rawIssue.fields.summary || '',
      description: rawIssue.fields.description || '',
      issueType: rawIssue.fields.issuetype?.name || 'Hata',
      priority: rawIssue.fields.priority?.name || 'Medium',
      status: rawIssue.fields.status?.name,
      assignee: rawIssue.fields.assignee?.displayName,
      created: rawIssue.fields.created,
      updated: rawIssue.fields.updated,
      labels: rawIssue.fields.labels || [],
      customFields: this.extractCustomFields(rawIssue.fields)
    };
  }

  extractCustomFields(fields) {
    const custom = {};
    for (const [key, value] of Object.entries(fields)) {
      if (key.startsWith('customfield_')) {
        custom[key] = value;
      }
    }
    return custom;
  }
}

module.exports = JiraAdapter;
