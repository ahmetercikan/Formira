/**
 * Jira Addon Service
 * Handles Jira-Xurrent integration via Atlassian Connect
 */

const axios = require('axios');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { getSetting, updateSetting } = require('./database');

// Installed Jira instances storage
const installedInstances = new Map();

/**
 * Validate JWT token from Jira
 */
async function validateJiraJWT(token, method, path) {
  try {
    // Get the secret from installed instances
    // For now, using a placeholder - in production, store per instance
    const secret = process.env.JIRA_ADDON_SECRET || 'default-secret-change-in-prod';
    
    const decoded = jwt.verify(token, secret, {
      algorithms: ['HS256']
    });

    return decoded;
  } catch (error) {
    console.error('JWT validation error:', error);
    return null;
  }
}

/**
 * Handle addon installation
 */
async function handleInstalled(payload) {
  try {
    const {
      key,
      clientKey,
      publicKey,
      sharedSecret,
      baseUrl,
      serverVersion,
      description,
      eventType
    } = payload;

    console.log(`✅ Addon installed on: ${baseUrl}`);
    console.log(`🔑 Client Key: ${clientKey}`);

    // Store installation details
    installedInstances.set(clientKey, {
      baseUrl,
      sharedSecret,
      publicKey,
      serverVersion,
      description,
      installedAt: new Date(),
      addonKey: key
    });

    // Save to database for persistence
    await updateSetting('jira_instances', JSON.stringify(Array.from(installedInstances.entries())));

    return {
      success: true,
      message: 'Addon successfully installed',
      clientKey
    };
  } catch (error) {
    console.error('Installation error:', error);
    throw error;
  }
}

/**
 * Handle addon uninstall
 */
async function handleUninstalled(clientKey) {
  try {
    installedInstances.delete(clientKey);
    await updateSetting('jira_instances', JSON.stringify(Array.from(installedInstances.entries())));

    console.log(`🗑️  Addon uninstalled from: ${clientKey}`);

    return {
      success: true,
      message: 'Addon successfully uninstalled'
    };
  } catch (error) {
    console.error('Uninstall error:', error);
    throw error;
  }
}

/**
 * Get Jira instance by client key
 */
function getJiraInstance(clientKey) {
  return installedInstances.get(clientKey);
}

/**
 * Make authenticated request to Jira REST API
 */
async function makeJiraRequest(clientKey, method, endpoint, data = null) {
  try {
    const instance = getJiraInstance(clientKey);
    if (!instance) {
      throw new Error(`Jira instance not found: ${clientKey}`);
    }

    const url = `${instance.baseUrl}/rest/api/3${endpoint}`;
    
    // Create JWT token for this request
    const token = jwt.sign(
      {
        sub: process.env.JIRA_ADDON_KEY || 'com.integration.jira-xurrent-sync',
        iss: process.env.JIRA_ADDON_KEY || 'com.integration.jira-xurrent-sync',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 180,
        qsh: crypto
          .createHash('sha256')
          .update(`${method}|${endpoint}|`)
          .digest('base64')
      },
      instance.sharedSecret,
      { algorithm: 'HS256' }
    );

    const config = {
      method,
      url,
      headers: {
        'Authorization': `JWT ${token}`,
        'Content-Type': 'application/json'
      }
    };

    if (data) {
      config.data = data;
    }

    const response = await axios(config);
    return response.data;
  } catch (error) {
    console.error(`Jira API error (${method} ${endpoint}):`, error.message);
    throw error;
  }
}

/**
 * Get issue details from Jira
 */
async function getJiraIssue(clientKey, issueKey) {
  try {
    return await makeJiraRequest(
      clientKey,
      'GET',
      `/issues/${issueKey}?expand=changelog&fields=*all`
    );
  } catch (error) {
    console.error(`Failed to get issue ${issueKey}:`, error);
    throw error;
  }
}

/**
 * Update issue in Jira
 */
async function updateJiraIssue(clientKey, issueKey, updateData) {
  try {
    return await makeJiraRequest(
      clientKey,
      'PUT',
      `/issues/${issueKey}`,
      updateData
    );
  } catch (error) {
    console.error(`Failed to update issue ${issueKey}:`, error);
    throw error;
  }
}

/**
 * Add comment to Jira issue
 */
async function addJiraComment(clientKey, issueKey, comment) {
  try {
    return await makeJiraRequest(
      clientKey,
      'POST',
      `/issues/${issueKey}/comments`,
      {
        body: {
          version: 3,
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: comment
                }
              ]
            }
          ]
        }
      }
    );
  } catch (error) {
    console.error(`Failed to add comment to ${issueKey}:`, error);
    throw error;
  }
}

/**
 * Transition issue status
 */
async function transitionJiraIssue(clientKey, issueKey, transitionId) {
  try {
    return await makeJiraRequest(
      clientKey,
      'POST',
      `/issues/${issueKey}/transitions`,
      {
        transition: {
          id: transitionId
        }
      }
    );
  } catch (error) {
    console.error(`Failed to transition issue ${issueKey}:`, error);
    throw error;
  }
}

/**
 * Get available transitions for issue
 */
async function getJiraTransitions(clientKey, issueKey) {
  try {
    const response = await makeJiraRequest(
      clientKey,
      'GET',
      `/issues/${issueKey}/transitions`
    );
    return response.transitions || [];
  } catch (error) {
    console.error(`Failed to get transitions for ${issueKey}:`, error);
    throw error;
  }
}

/**
 * Create issue in Jira
 */
async function createJiraIssue(clientKey, issueData) {
  try {
    return await makeJiraRequest(
      clientKey,
      'POST',
      '/issues',
      {
        fields: issueData
      }
    );
  } catch (error) {
    console.error('Failed to create issue:', error);
    throw error;
  }
}

/**
 * Get project info
 */
async function getProjectInfo(clientKey, projectKey) {
  try {
    return await makeJiraRequest(
      clientKey,
      'GET',
      `/projects/${projectKey}?expand=lead`
    );
  } catch (error) {
    console.error(`Failed to get project ${projectKey}:`, error);
    throw error;
  }
}

/**
 * Search issues using JQL
 */
async function searchJiraIssues(clientKey, jql, maxResults = 50) {
  try {
    return await makeJiraRequest(
      clientKey,
      'GET',
      `/search?jql=${encodeURIComponent(jql)}&maxResults=${maxResults}&expand=changelog&fields=*all`
    );
  } catch (error) {
    console.error('Failed to search issues:', error);
    throw error;
  }
}

/**
 * Get custom field information
 */
async function getCustomFields(clientKey) {
  try {
    return await makeJiraRequest(clientKey, 'GET', '/fields');
  } catch (error) {
    console.error('Failed to get custom fields:', error);
    throw error;
  }
}

module.exports = {
  validateJiraJWT,
  handleInstalled,
  handleUninstalled,
  getJiraInstance,
  makeJiraRequest,
  getJiraIssue,
  updateJiraIssue,
  addJiraComment,
  transitionJiraIssue,
  getJiraTransitions,
  createJiraIssue,
  getProjectInfo,
  searchJiraIssues,
  getCustomFields,
  installedInstances
};
