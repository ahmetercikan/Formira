const axios = require('axios');
const jiraService = require('./jiraService');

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
 * Create or update a request in Xurrent based on Jira issue
 */
exports.createOrUpdateRequest = async (jiraIssue, teamId) => {
  try {
    // Check if request already exists (by custom field reference)
    const existingRequest = await findRequestByJiraKey(jiraIssue.jiraKey);

    if (existingRequest && jiraIssue.event === 'jira:issue_updated') {
      // Update existing request
      return await updateRequest(existingRequest.id, jiraIssue);
    } else if (jiraIssue.event === 'jira:issue_created') {
      // Create new request
      return await createRequest(jiraIssue, teamId);
    } else if (jiraIssue.event === 'jira:issue_deleted') {
      // Archive or delete request
      return await archiveRequest(existingRequest.id);
    }

  } catch (error) {
    console.error('Xurrent API Error:', error.response?.data || error.message);
    throw error;
  }
};

/**
 * Create new request in Xurrent
 */
async function createRequest(jiraIssue, teamId) {
  const payload = {
    category: 'incident',
    impact: jiraService.mapPriority(jiraIssue.priority),
    subject: `[${jiraIssue.jiraKey}] ${jiraIssue.title}`,
    note: createDescription(jiraIssue),
    team: { id: teamId },
    requested_by: { email: jiraIssue.reporter },
    requested_for: { email: jiraIssue.reporter },
    member: jiraIssue.assignee ? { email: jiraIssue.assignee } : undefined,
    desired_completion_at: jiraIssue.dueDate,
    source: 'Jira',
    sourceID: jiraIssue.jiraKey
  };

  Object.keys(payload).forEach(key => payload[key] === undefined && delete payload[key]);

  console.log('📤 Creating Xurrent request:', jiraIssue.jiraKey);
  const response = await apiClient.post('/requests', payload);
  return response.data;
}

/**
 * Create request with mapped data (used by scheduler)
 */
exports.createRequest = async (mappedData) => {
  try {
    console.log('📤 Creating Xurrent request');
    const response = await apiClient.post('/requests', mappedData);
    return response.data;
  } catch (error) {
    console.error('Error creating request:', error.response?.data || error.message);
    throw error;
  }
};

/**
 * Update existing request in Xurrent
 */
async function updateRequest(requestId, jiraIssue) {
  const payload = {
    impact: jiraService.mapPriority(jiraIssue.priority),
    subject: `[${jiraIssue.jiraKey}] ${jiraIssue.title}`,
    desired_completion_at: jiraIssue.dueDate,
    member: jiraIssue.assignee ? { email: jiraIssue.assignee } : undefined
  };

  Object.keys(payload).forEach(key => payload[key] === undefined && delete payload[key]);

  console.log('🔄 Updating Xurrent request:', jiraIssue.jiraKey);
  const response = await apiClient.patch(`/requests/${requestId}`, payload);
  return response.data;
}

/**
 * Update request with mapped data (used by scheduler)
 */
exports.updateRequest = async (requestId, mappedData) => {
  try {
    console.log('🔄 Updating Xurrent request:', requestId);
    const response = await apiClient.patch(`/requests/${requestId}`, mappedData);
    return response.data;
  } catch (error) {
    console.error('Error updating request:', error.response?.data || error.message);
    throw error;
  }
};

/**
 * Archive request in Xurrent
 */
async function archiveRequest(requestId) {
  console.log('🗑️ Archiving Xurrent request:', requestId);
  const response = await apiClient.post(`/requests/${requestId}/archive`, {});
  return response.data;
}

/**
 * Find existing request by Jira key (using sourceID)
 */
async function findRequestByJiraKey(jiraKey) {
  try {
    const response = await apiClient.get('/requests', {
      params: {
        filter: `sourceID='${jiraKey}'`
      }
    });

    return response.data?.[0] || null;
  } catch (error) {
    console.warn('Could not find existing request:', error.message);
    return null;
  }
}

/**
 * Find existing request by source ID (Jira key)
 */
exports.findBySourceId = async (sourceId) => {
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
};

/**
 * Create detailed description from Jira issue
 */
function createDescription(jiraIssue) {
  let description = `${jiraIssue.description}\n\n`;
  description += `**Jira Details:**\n`;
  description += `- Key: ${jiraIssue.jiraKey}\n`;
  description += `- Type: ${jiraIssue.type}\n`;
  description += `- Status: ${jiraIssue.status}\n`;
  description += `- Reporter: ${jiraIssue.reporter}\n`;
  
  if (jiraIssue.labels.length > 0) {
    description += `- Labels: ${jiraIssue.labels.join(', ')}\n`;
  }

  return description;
}
