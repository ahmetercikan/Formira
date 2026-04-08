/**
 * 4me/Xurrent REST API Adapter
 * Handles all 4me API interactions
 */

const axios = require('axios');
const crypto = require('crypto');

const BaseAdapter = require('./BaseAdapter');

class XurrentAdapter extends BaseAdapter {
  constructor(config) {
    super(config);
    this.apiKey = config.xurrent_api_key;
    this.accountId = config.xurrent_account_id;
    this.endpoint = config.xurrent_api_endpoint || 'https://api.xurrent.com';
    this.webhookSecret = config.xurrent_webhook_secret;

    // Detect if this is a standard cloud API (xurrent.com / 4me.com) or on-prem
    const isCloudApi = this.endpoint.includes('xurrent.com') || this.endpoint.includes('4me.com');
    const baseURL = isCloudApi ? `${this.endpoint}/v1` : this.endpoint;

    const https = require('https');
    this.client = axios.create({
      baseURL,
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'X-4me-Account': this.accountId,
        'Content-Type': 'application/json'
      },
      httpsAgent: new https.Agent({  
        rejectUnauthorized: false
      })
    });
  }

  /**
   * Get incident by ID
   */
  async getIncident(id) {
    try {
      const response = await this.client.get(`/incidents/${id}`);
      return response.data.incident || response.data;
    } catch (error) {
      throw new Error(`4me: Failed to get incident ${id}: ${error.message}`);
    }
  }

  /**
   * Query incidents
   */
  async queryIncidents(filter = {}, limit = 50) {
    try {
      const response = await this.client.get('/incidents', {
        params: { ...filter, limit }
      });
      return response.data.incidents || [];
    } catch (error) {
      throw new Error(`4me: Query failed: ${error.message}`);
    }
  }

  /**
   * Create incident (uses /requests endpoint for broader compatibility)
   */
  async createIncident(incidentData) {
    try {
      // Build payload compatible with both cloud and on-prem 4me
      const payload = {
        subject: incidentData.subject,
        category: 'incident',
        impact: incidentData.impact || 'medium'
      };

      // Use internal_note for description (on-prem 4me pattern)
      if (incidentData.description) {
        payload.internal_note = incidentData.description;
      }

      // Map sourceID for tracking (some 4me versions use supplier_requestID, others use literal sourceID)
      if (incidentData.sourceID) {
        payload.supplier_requestID = incidentData.sourceID;
        payload.sourceID = incidentData.sourceID;
        payload.source = "Formira"; // Required when providing sourceID
      }

      // Include service_instance if provided
      if (incidentData.service_instance_id) {
        payload.service_instance_id = incidentData.service_instance_id;
      }

      // Pass through any custom fields
      if (incidentData.customFields) {
        Object.assign(payload, incidentData.customFields);
      }

      const response = await this.client.post('/requests', payload);
      return response.data.request?.id || response.data.id || response.data;
    } catch (error) {
      const details = error.response?.data ? ` | Details: ${JSON.stringify(error.response.data)}` : '';
      throw new Error(`4me: Failed to create incident: ${error.message}${details}`);
    }
  }

  /**
   * Create service request
   */
  async createServiceRequest(requestData) {
    try {
      const response = await this.client.post('/requests', {
        request: {
          subject: requestData.subject,
          description: requestData.description,
          impact: requestData.impact || 'medium',
          urgency: requestData.urgency || 'medium',
          assignee_name: requestData.assignee_name,
          external_id: requestData.external_id,
          ...requestData.customFields
        }
      });
      return response.data.request?.id || response.data.id;
    } catch (error) {
      throw new Error(`4me: Failed to create service request: ${error.message}`);
    }
  }

  /**
   * Find incident by source ID (Jira Key)
   */
  async findBySourceId(sourceId) {
    try {
      const response = await this.client.get('/requests', {
        params: { supplier_requestID: sourceId }
      });
      const requests = response.data.requests || response.data;
      return Array.isArray(requests) && requests.length > 0 ? requests[0] : null;
    } catch (error) {
      console.warn(`4me: Find by source ID failed for ${sourceId}: ${error.message}`);
      return null;
    }
  }

  /**
   * Update incident
   */
  async updateIncident(id, updates) {
    try {
      const payload = {};
      
      if (updates.subject) payload.subject = updates.subject;
      if (updates.impact) payload.impact = updates.impact;
      if (updates.status) payload.status = updates.status;
      
      if (updates.description) {
        payload.internal_note = updates.description;
      }

      if (updates.sourceID) {
        payload.supplier_requestID = updates.sourceID;
        payload.sourceID = updates.sourceID;
        payload.source = "Formira";
      }

      if (updates.customFields) {
        Object.assign(payload, updates.customFields);
      }

      // Use requests endpoint as it's more universal in 4me
      await this.client.patch(`/requests/${id}`, payload);
      return true;
    } catch (error) {
      const details = error.response?.data ? ` | Details: ${JSON.stringify(error.response.data)}` : '';
      throw new Error(`4me: Failed to update incident ${id}: ${error.message}${details}`);
    }
  }

  /**
   * Add note to record
   */
  async addNote(recordId, recordType, noteText) {
    try {
      const resourceType = recordType === 'incident' ? 'request' : recordType;
      await this.client.patch(`${resourceType}s/${recordId}`, {
        internal_note: noteText
      });
      return true;
    } catch (error) {
      const details = error.response?.data ? ` | Details: ${JSON.stringify(error.response.data)}` : '';
      console.warn(`4me: Failed to add note: ${error.message}${details}`);
      return false;
    }
  }

  /**
   * Get note details from 4me
   */
  async getNote(noteId) {
    try {
      const response = await this.client.get(`notes/${noteId}`);
      return response.data;
    } catch (error) {
      console.warn(`4me: Failed to fetch note ${noteId}: ${error.message}`);
      return null;
    }
  }

  /**
   * Validate webhook signature
   */
  validateSignature(body, signature) {
    const hash = crypto
      .createHmac('sha256', this.webhookSecret)
      .update(body)
      .digest('hex');
    return hash === signature;
  }

  /**
   * Test API connectivity
   */
  async testConnection() {
    try {
      await this.client.get('/incidents', { params: { limit: 1 } });
      return { success: true, message: '4me API connected' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }
}

module.exports = XurrentAdapter;
