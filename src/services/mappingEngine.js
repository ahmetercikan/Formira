/**
 * Integration Mapping Engine
 * Field and status transformation between Jira and 4me
 */

class MappingEngine {
  /**
   * Transform Jira issue to 4me incident format
   */
  static async jiraToXurrent(jiraIssue, config) {
    return {
      subject: jiraIssue.fields.summary,
      description: jiraIssue.fields.description || 'No description',
      impact: this.mapPriority(jiraIssue.fields.priority?.name, config.priority_mapping),
      urgency: config.default_urgency || 'medium',
      status: this.mapStatus(jiraIssue.fields.status.name, config.status_mapping, 'jira_to_xument'),
      assignee_name: jiraIssue.fields.assignee?.displayName,
      external_id: jiraIssue.key,
      labels: (jiraIssue.fields.labels || []).join(','),
      created_at: jiraIssue.fields.created,
      updated_at: jiraIssue.fields.updated
    };
  }

  /**
   * Transform 4me incident to Jira issue format
   */
  static async xurrentToJira(xurrentIncident, config) {
    return {
      summary: xurrentIncident.subject,
      description: xurrentIncident.description,
      priority: { name: this.mapImpactToJiraPriority(xurrentIncident.impact, config.priority_mapping) },
      assignee: xurrentIncident.assignee_name,
      labels: (xurrentIncident.labels || '').split(',').filter(l => l)
    };
  }

  /**
   * Priority mapping (Jira → 4me)
   */
  static mapPriority(jiraPriority, mapping) {
    if (!mapping || !jiraPriority) return 'medium';
    return mapping[jiraPriority] || 'medium';
  }

  /**
   * Impact mapping (4me → Jira)
   */
  static mapImpactToJiraPriority(impact, mapping) {
    if (!mapping) {
      const defaults = { low: 'Lowest', medium: 'Medium', high: 'High', critical: 'Highest' };
      return defaults[impact] || 'Medium';
    }
    // Reverse mapping
    for (const [jira, xument] of Object.entries(mapping)) {
      if (xument === impact) return jira;
    }
    return 'Medium';
  }

  /**
   * Status mapping with direction
   */
  static mapStatus(status, mapping, direction) {
    if (!mapping) return status;
    
    if (direction === 'jira_to_xument') {
      return mapping[status] || 'assigned';
    } else {
      // Reverse mapping
      for (const [key, value] of Object.entries(mapping)) {
        if (value === status) return key;
      }
      return 'To Do';
    }
  }

  /**
   * Validate transformation
   */
  static async validate(data, requiredFields) {
    const errors = [];
    for (const field of requiredFields) {
      if (!data[field]) {
        errors.push(`Missing required field: ${field}`);
      }
    }
    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Apply custom field mappings
   */
  static applyFieldMappings(sourceData, fieldMappings) {
    const mapped = {};
    for (const [sourceField, targetField] of Object.entries(fieldMappings || {})) {
      if (sourceData[sourceField]) {
        mapped[targetField] = sourceData[sourceField];
      }
    }
    return mapped;
  }
}

module.exports = MappingEngine;
