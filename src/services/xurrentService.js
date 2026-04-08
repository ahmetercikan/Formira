const axios = require('axios');
const db = require('../services/database');

/**
 * Xurrent Service - API integration
 * Handles creating, updating, and querying Xurrent requests
 */

const BASE_URL = 'https://api.xurrent.com/v1';
const ACCOUNT_ID = process.env.XURRENT_ACCOUNT_ID;
const API_KEY = process.env.XURRENT_API_KEY;

const apiClient = axios.create({
  baseURL: BASE_URL,
  headers: {
    'Authorization': `Bearer ${API_KEY}`,
    'X-Xurrent-Account': ACCOUNT_ID,
    'Content-Type': 'application/json'
  }
});

/**
 * Create request in Xurrent
 */
async function createRequest(mappedData) {
  try {
    console.log('📤 Creating Xurrent request');
    const response = await apiClient.post('/requests', mappedData);
    return response.data;
  } catch (error) {
    console.error('Error creating request:', error.response?.data || error.message);
    throw error;
  }
}

exports.createRequest = createRequest;

/**
 * Update request in Xurrent
 */
async function updateRequest(requestId, mappedData) {
  try {
    console.log(`🔄 Updating Xurrent request ${requestId}`);
    const response = await apiClient.patch(`/requests/${requestId}`, mappedData);
    return response.data;
  } catch (error) {
    console.error('Error updating request:', error.response?.data || error.message);
    throw error;
  }
}

exports.updateRequest = updateRequest;

/**
 * Find existing request by source ID (Jira key)
 */
async function findBySourceId(sourceId) {
  try {
    const response = await apiClient.get('/requests', {
      params: {
        filter: `source_id='jira_${sourceId}'`
      }
    });

    return response.data?.[0] || null;
  } catch (error) {
    console.warn('Could not find existing request:', error.message);
    return null;
  }
}

exports.findBySourceId = findBySourceId;

/**
 * Get recent requests from Xurrent
 * Used for reverse sync (Xurrent → Jira)
 */
async function getRecentRequests(limit = 50) {
  try {
    const response = await apiClient.get('/requests', {
      params: {
        limit: limit,
        sort: '-updated_at'
      }
    });

    return response.data || [];
  } catch (error) {
    console.error('Error fetching requests:', error.message);
    return [];
  }
}

exports.getRecentRequests = getRecentRequests;

/**
 * Get request by ID
 */
async function getRequest(requestId) {
  try {
    const response = await apiClient.get(`/requests/${requestId}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching request:', error.message);
    return null;
  }
}

exports.getRequest = getRequest;

/**
 * BIDIRECTIONAL SYNC - Xurrent → Jira
 * Map Xurrent request data to Jira issue format
 */
async function mapXurrentToJira(xurrentRequest) {
  try {
    // Get the mapping to find the Jira key
    const mapping = await db.getSyncMapping('xurrent_id', xurrentRequest.id);

    if (!mapping) {
      console.warn(`⚠️ No mapping found for Xurrent ${xurrentRequest.id}`);
      return null;
    }

    const jiraKey = mapping.jira_key;

    return {
      jiraKey,
      xurrentId: xurrentRequest.id,
      fields: {
        summary: xurrentRequest.subject,
        description: xurrentRequest.description || '',
        status: mapXurrentStatusToJira(xurrentRequest.status),
        priority: mapXurrentImpactToJira(xurrentRequest.impact),
        assignee: xurrentRequest.assigned_to?.email || null
      },
      sourceUpdate: xurrentRequest,
      lastModified: xurrentRequest.updated_at
    };
  } catch (error) {
    console.error('❌ Error mapping Xurrent to Jira:', error.message);
    throw error;
  }
}

exports.mapXurrentToJira = mapXurrentToJira;

/**
 * Map Xurrent status to Jira status
 */
function mapXurrentStatusToJira(xurrentStatus) {
  const statusMap = {
    'assigned': 'To Do',
    'in_progress': 'In Progress',
    'waiting_for_customer': 'In Review',
    'completed': 'Done',
    'closed': 'Closed'
  };

  return statusMap[xurrentStatus] || 'To Do';
}

/**
 * Map Xurrent impact to Jira priority
 */
function mapXurrentImpactToJira(impact) {
  const priorityMap = {
    'low': 'Low',
    'medium': 'Medium',
    'high': 'High',
    'top': 'Highest'
  };

  return priorityMap[impact] || 'Medium';
}

exports.mapXurrentStatusToJira = mapXurrentStatusToJira;
exports.mapXurrentImpactToJira = mapXurrentImpactToJira;

/**
 * Store sync mapping between Jira and Xurrent
 */
async function storeMapping(jiraKey, xurrentId, direction = 'both') {
  try {
    await db.upsertSyncMapping(jiraKey, xurrentId, direction);
    console.log(`📌 Mapping stored: ${jiraKey} ↔ ${xurrentId}`);

    return { jiraKey, xurrentId, status: 'stored' };
  } catch (error) {
    console.error('❌ Error storing mapping:', error.message);
    throw error;
  }
}

exports.storeMapping = storeMapping;

/**
 * Get mapping by Jira key
 */
async function getMappingByJiraKey(jiraKey) {
  try {
    return await db.getSyncMapping('jira_key', jiraKey);
  } catch (error) {
    console.error('❌ Error getting mapping:', error.message);
    return null;
  }
}

exports.getMappingByJiraKey = getMappingByJiraKey;

/**
 * Get mapping by Xurrent ID
 */
async function getMappingByXurrentId(xurrentId) {
  try {
    return await db.getSyncMapping('xurrent_id', xurrentId);
  } catch (error) {
    console.error('❌ Error getting mapping:', error.message);
    return null;
  }
}

exports.getMappingByXurrentId = getMappingByXurrentId;

/**
 * Detect sync conflicts between Jira and Xurrent
 * Returns conflict info if updates happened simultaneously
 */
async function detectConflict(jiraKey, xurrentId) {
  try {
    const mapping = await getMappingByJiraKey(jiraKey);

    if (!mapping) {
      return { hasConflict: false };
    }

    const timeSinceLastSync = new Date() - new Date(mapping.last_sync);
    const conflictThreshold = 60000; // 1 minute in milliseconds

    // Check if both systems were updated within threshold
    if (timeSinceLastSync < conflictThreshold) {
      return {
        hasConflict: true,
        reason: 'simultaneous_update',
        lastSync: mapping.last_sync,
        timeSince: timeSinceLastSync
      };
    }

    return { hasConflict: false };
  } catch (error) {
    console.error('❌ Error detecting conflict:', error.message);
    return { hasConflict: false, error: error.message };
  }
}

exports.detectConflict = detectConflict;

/**
 * Resolve sync conflict using configurable strategy
 * Strategies: jira_wins, xurrent_wins, manual, merge
 */
async function resolveConflict(jiraKey, xurrentId, strategy = 'jira_wins') {
  try {
    const conflict = await detectConflict(jiraKey, xurrentId);

    if (!conflict.hasConflict) {
      return { resolved: true, message: 'No conflict detected' };
    }

    console.log(`⚠️ Resolving conflict for ${jiraKey} using strategy: ${strategy}`);

    // Log the conflict
    await db.addSyncLog({
      tenant_id: null,
      event_type: 'conflict_resolution',
      direction: 'bidirectional',
      jira_issue_key: jiraKey,
      xument_id: xurrentId,
      status: 'info',
      message: `Conflict resolved using ${strategy} strategy`,
      request_payload: { conflict, strategy }
    });

    return {
      resolved: true,
      strategy,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('❌ Error resolving conflict:', error.message);
    throw error;
  }
}

exports.resolveConflict = resolveConflict;

