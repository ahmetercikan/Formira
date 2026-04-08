/**
 * Parse Jira webhook data into standardized format
 */
exports.parseJiraIssue = (webhookData) => {
  const issue = webhookData.issue;
  const fields = issue.fields;

  return {
    // Identifiers
    jiraKey: issue.key,
    jiraId: issue.id,
    projectKey: issue.fields.project.key,
    
    // Basic info
    title: fields.summary,
    description: fields.description || 'No description provided',
    type: fields.issuetype.name,
    
    // Priority and Status
    priority: fields.priority?.name || 'Medium',
    status: fields.status?.name || 'Open',
    
    // People
    reporter: fields.reporter?.emailAddress || fields.reporter?.name || 'Unknown',
    assignee: fields.assignee?.emailAddress || fields.assignee?.name || null,
    
    // Dates
    created: fields.created,
    updated: fields.updated,
    dueDate: fields.duedate,
    
    // Additional
    labels: fields.labels || [],
    components: fields.components?.map(c => c.name) || [],
    customFields: getCustomFields(fields),
    
    // Event info
    event: webhookData.webhookEvent,
    changelog: webhookData.changelog || null
  };
};

/**
 * Extract custom fields (filter out nulls and standard fields)
 */
function getCustomFields(fields) {
  const standardFields = [
    'summary', 'description', 'issuetype', 'priority', 'status',
    'reporter', 'assignee', 'created', 'updated', 'duedate',
    'labels', 'components', 'project'
  ];

  const customFields = {};
  Object.keys(fields).forEach(key => {
    if (!standardFields.includes(key) && fields[key] !== null && fields[key] !== undefined) {
      customFields[key] = fields[key];
    }
  });

  return customFields;
}

/**
 * Map Jira priority to 4me impact level
 */
exports.mapPriority = (jiraPriority) => {
  const priorityMap = {
    'Lowest': 'low',
    'Low': 'low',
    'Medium': 'medium',
    'High': 'high',
    'Highest': 'top'
  };
  return priorityMap[jiraPriority] || 'medium';
};

/**
 * Map Jira status to Xurrent request status
 */
exports.mapStatus = (jiraStatus) => {
  const statusMap = {
    'Open': 'assigned',
    'To Do': 'assigned',
    'In Progress': 'in_progress',
    'In Review': 'waiting_for_customer',
    'Done': 'completed',
    'Closed': 'completed'
  };
  return statusMap[jiraStatus] || 'assigned';
};

/**
 * Map Jira issue to Xurrent request format
 */
exports.mapToXurrent = (jiraIssue, jiraHost = null) => {
  // Handle both webhook format and API format
  const issue = jiraIssue.issue ? jiraIssue.issue : jiraIssue;
  const fields = issue.fields || issue;
  
  const host = jiraHost || process.env.JIRA_HOST || 'atlassian.net';
  const cleanHost = host.startsWith('http') ? host : `https://${host}`;

  return {
    subject: fields.summary || 'No subject',
    description: fields.description || 'No description',
    impact: exports.mapPriority(fields.priority?.name || fields.priority || 'Medium'),
    status: exports.mapStatus(fields.status?.name || fields.status || 'Open'),
    first_line_support_member: {
      name: fields.assignee?.displayName || fields.assignee?.name || 'Unassigned'
    },
    source_id: `jira_${issue.key}`,
    note: `Originally created in Jira as ${issue.key}`,
    custom_fields: {
      jira_key: issue.key,
      jira_id: issue.id,
      jira_url: `${cleanHost}/browse/${issue.key}`
    }
  };
};

/**
 * Query Jira for issues using JQL
 */
exports.queryJira = async (jql) => {
  const axios = require('axios');
  const auth = Buffer.from(
    `${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`
  ).toString('base64');

  try {
    const response = await axios.get(
      `${process.env.JIRA_HOST}/rest/api/3/search`,
      {
        params: {
          jql: jql,
          maxResults: 50
        },
        headers: {
          'Authorization': `Basic ${auth}`,
          'Accept': 'application/json'
        }
      }
    );

    return response.data;
  } catch (error) {
    console.error('Error querying Jira:', error.message);
    throw error;
  }
};
/**
 * BIDIRECTIONAL SYNC - Update Jira issue from Xurrent
 * Called when a request is updated in 4me/Xurrent
 */
exports.updateJiraIssue = async (issueKey, updateData) => {
  const axios = require('axios');
  const auth = Buffer.from(
    `${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`
  ).toString('base64');

  try {
    const url = `${process.env.JIRA_HOST}/rest/api/3/issues/${issueKey}`;

    const response = await axios.put(
      url,
      updateData,
      {
        headers: {
          'Authorization': `Basic ${auth}`,
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      }
    );

    console.log(`✅ Updated Jira issue ${issueKey} from Xurrent`);
    return response.data;
  } catch (error) {
    console.error(`❌ Error updating Jira issue ${issueKey}:`, error.message);
    throw error;
  }
};

/**
 * Get Jira issue by key (for comparison and conflict checking)
 */
exports.getJiraIssue = async (issueKey) => {
  const axios = require('axios');
  const auth = Buffer.from(
    `${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`
  ).toString('base64');

  try {
    const response = await axios.get(
      `${process.env.JIRA_HOST}/rest/api/3/issues/${issueKey}`,
      {
        headers: {
          'Authorization': `Basic ${auth}`,
          'Accept': 'application/json'
        }
      }
    );

    return response.data;
  } catch (error) {
    console.error(`❌ Error fetching Jira issue ${issueKey}:`, error.message);
    throw error;
  }
};

/**
 * Add comment to Jira issue (for sync notifications)
 */
exports.addJiraComment = async (issueKey, comment) => {
  const axios = require('axios');
  const auth = Buffer.from(
    `${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`
  ).toString('base64');

  try {
    const response = await axios.post(
      `${process.env.JIRA_HOST}/rest/api/3/issues/${issueKey}/comments`,
      {
        body: {
          version: 0,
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
      },
      {
        headers: {
          'Authorization': `Basic ${auth}`,
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      }
    );

    console.log(`💬 Added comment to Jira ${issueKey}`);
    return response.data;
  } catch (error) {
    console.error(`❌ Error adding comment to Jira ${issueKey}:`, error.message);
    // Don't throw - comment failure shouldn't block sync
    return null;
  }
};