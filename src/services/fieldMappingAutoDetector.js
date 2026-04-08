/**
 * Field Mapping Auto-Detection Service
 * Analyzes Jira and 4me field schemas to suggest intelligent field mappings
 */

class FieldMappingAutoDetector {
  constructor() {
    // Common Jira fields
    this.jiraStandardFields = {
      'summary': { type: 'string', labels: ['title', 'name', 'subject', 'summary'] },
      'description': { type: 'text', labels: ['description', 'details', 'body', 'content'] },
      'priority': { type: 'select', labels: ['priority', 'urgency', 'severity'] },
      'status': { type: 'select', labels: ['status', 'state', 'condition'] },
      'assignee': { type: 'user', labels: ['assignee', 'assigned_to', 'owner', 'person'] },
      'reporter': { type: 'user', labels: ['reporter', 'created_by', 'originator'] },
      'created': { type: 'date', labels: ['created', 'created_at', 'date_created'] },
      'updated': { type: 'date', labels: ['updated', 'updated_at', 'last_modified'] },
      'duedate': { type: 'date', labels: ['duedate', 'due_date', 'deadline', 'target_date'] },
      'labels': { type: 'array', labels: ['labels', 'tags', 'keywords'] },
      'resolution': { type: 'select', labels: ['resolution', 'outcome'] },
      'components': { type: 'array', labels: ['components', 'modules', 'sections'] }
    };

    // Common 4me fields (assuming xument/request structure)
    this.xumentStandardFields = {
      'subject': { type: 'string', labels: ['subject', 'title', 'name', 'summary'] },
      'description': { type: 'text', labels: ['description', 'details', 'body', 'notes'] },
      'urgency': { type: 'select', labels: ['urgency', 'time', 'speed', 'level'] },
      'status': { type: 'select', labels: ['status', 'state', 'condition', 'stage'] },
      'assigned_to': { type: 'user', labels: ['assigned_to', 'assignee', 'owner', 'person'] },
      'created_at': { type: 'date', labels: ['created_at', 'created', 'date_created', 'created_date'] },
      'updated_at': { type: 'date', labels: ['updated_at', 'updated', 'last_modified', 'modified_date'] },
      'target_date': { type: 'date', labels: ['target_date', 'due_date', 'duedate', 'deadline'] },
      'category': { type: 'select', labels: ['category', 'type', 'kind', 'area'] },
      'impact': { type: 'select', labels: ['impact', 'priority', 'severity', 'reach', 'scope'] },
      'notes': { type: 'text', labels: ['notes', 'comments', 'remarks', 'description'] }
    };

    // Priority mapping presets
    this.priorityPresets = {
      'jira_to_xument': {
        'Highest': 'critical',
        'High': 'high',
        'Medium': 'medium',
        'Low': 'low',
        'Lowest': 'low'
      },
      'xument_to_jira': {
        'critical': 'Highest',
        'high': 'High',
        'medium': 'Medium',
        'low': 'Low'
      }
    };

    // Status mapping presets
    this.statusPresets = {
      'jira_to_xument': {
        'To Do': 'reported',
        'In Progress': 'assigned',
        'In Review': 'waiting_for_customer',
        'Done': 'resolved',
        'Closed': 'resolved',
        'Cancelled': 'cancelled'
      },
      'xument_to_jira': {
        'reported': 'To Do',
        'assigned': 'In Progress',
        'waiting_for_customer': 'In Review',
        'resolved': 'Done',
        'cancelled': 'Closed'
      }
    };
  }

  /**
   * Calculate similarity score between two strings (0-1)
   */
  calculateSimilarity(str1, str2) {
    const s1 = str1.toLowerCase().replace(/[_-]/g, ' ');
    const s2 = str2.toLowerCase().replace(/[_-]/g, ' ');

    // Exact match
    if (s1 === s2) return 1.0;

    // Substring match
    if (s1.includes(s2) || s2.includes(s1)) return 0.8;

    // Levenshtein distance
    const shorter = s1.length < s2.length ? s1 : s2;
    const longer = s1.length >= s2.length ? s1 : s2;

    const cost = this.levenshteinDistance(shorter, longer);
    const maxLen = longer.length;
    const similarity = 1 - (cost / maxLen);

    return Math.max(0, similarity);
  }

  /**
   * Calculate Levenshtein distance between two strings
   */
  levenshteinDistance(s1, s2) {
    const matrix = [];

    for (let i = 0; i <= s2.length; i++) {
      matrix[i] = [i];
    }

    for (let j = 0; j <= s1.length; j++) {
      matrix[0][j] = j;
    }

    for (let i = 1; i <= s2.length; i++) {
      for (let j = 1; j <= s1.length; j++) {
        if (s2.charAt(i - 1) === s1.charAt(j - 1)) {
          matrix[i][j] = matrix[i - 1][j - 1];
        } else {
          matrix[i][j] = Math.min(
            matrix[i - 1][j - 1] + 1,
            matrix[i][j - 1] + 1,
            matrix[i - 1][j] + 1
          );
        }
      }
    }

    return matrix[s2.length][s1.length];
  }

  /**
   * Auto-detect field mapping suggestions
   */
  detectFieldMappings(jiraFields, xumentFields) {
    const suggestions = {};
    const confidence = {};

    // For each Jira field, find best 4me match
    for (const [jiraFieldName, jiraFieldData] of Object.entries(jiraFields)) {
      let bestMatch = null;
      let bestScore = 0;

      for (const [xumentFieldName, xumentFieldData] of Object.entries(xumentFields)) {
        let score = 0;

        // Direct label match scoring
        const jiraLabels = jiraFieldData.labels || [jiraFieldName];
        const xumentLabels = xumentFieldData.labels || [xumentFieldName];

        for (const jiraLabel of jiraLabels) {
          for (const xumentLabel of xumentLabels) {
            const similarity = this.calculateSimilarity(jiraLabel, xumentLabel);
            score = Math.max(score, similarity);
          }
        }

        // Type compatibility scoring
        if (jiraFieldData.type === xumentFieldData.type) {
          score *= 1.2; // Boost if types match
        } else if (this.areTypesCompatible(jiraFieldData.type, xumentFieldData.type)) {
          score *= 1.1; // Slight boost if types are compatible
        }

        if (score > bestScore) {
          bestScore = score;
          bestMatch = xumentFieldName;
        }
      }

      if (bestMatch && bestScore > 0.4) {
        suggestions[jiraFieldName] = bestMatch;
        confidence[jiraFieldName] = Math.round(bestScore * 100);
      }
    }

    return {
      fieldMappings: suggestions,
      confidence: confidence,
      suggestions: this.rankSuggestions(jiraFields, xumentFields, suggestions, confidence)
    };
  }

  /**
   * Check if two field types are compatible
   */
  areTypesCompatible(type1, type2) {
    const typeGroups = {
      text: ['string', 'text'],
      user: ['user', 'assignee'],
      date: ['date', 'datetime', 'timestamp'],
      select: ['select', 'option', 'choice', 'status']
    };

    for (const [group, types] of Object.entries(typeGroups)) {
      if (types.includes(type1) && types.includes(type2)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Rank and provide detailed suggestions
   */
  rankSuggestions(jiraFields, xumentFields, mappings, confidence) {
    const suggestions = [];

    for (const [jiraField, xumentField] of Object.entries(mappings)) {
      const conf = confidence[jiraField];
      suggestions.push({
        jiraField,
        xumentField,
        confidence: conf,
        jiraType: jiraFields[jiraField]?.type || 'unknown',
        xumentType: xumentFields[xumentField]?.type || 'unknown',
        recommended: conf >= 75,
        reasoning: this.generateReasoning(jiraField, xumentField, conf)
      });
    }

    return suggestions.sort((a, b) => b.confidence - a.confidence);
  }

  /**
   * Generate human-readable reasoning for a suggestion
   */
  generateReasoning(jiraField, xumentField, confidence) {
    if (confidence >= 95) {
      return 'Exact or near-exact match based on field naming';
    } else if (confidence >= 75) {
      return 'Strong match based on similar names and types';
    } else if (confidence >= 60) {
      return 'Reasonable match with some naming similarity';
    } else {
      return 'Potential match - review and confirm manually';
    }
  }

  /**
   * Get smart priority mapping based on detected fields
   */
  getPriorityMapping(syncDirection = 'jira_to_xument') {
    return this.priorityPresets[syncDirection] || {};
  }

  /**
   * Get smart status mapping based on detected fields
   */
  getStatusMapping(syncDirection = 'jira_to_xument') {
    return this.statusPresets[syncDirection] || {};
  }

  /**
   * Generate complete auto-detected mapping configuration
   */
  generateCompleteMapping(jiraFields, xumentFields, jiraType, xumentType, syncDirection = 'bidirectional') {
    const detectionResult = this.detectFieldMappings(jiraFields, xumentFields);

    return {
      jiraType,
      xumentType,
      syncDirection,
      detectedAt: new Date().toISOString(),
      fieldMappings: detectionResult.fieldMappings,
      priorityMapping: this.getPriorityMapping(syncDirection),
      statusMapping: this.getStatusMapping(syncDirection),
      suggestions: detectionResult.suggestions,
      confidence: {
        overall: this.calculateOverallConfidence(detectionResult.confidence),
        perField: detectionResult.confidence
      }
    };
  }

  /**
   * Calculate overall confidence of the auto-detection
   */
  calculateOverallConfidence(confidenceMap) {
    const values = Object.values(confidenceMap);
    if (values.length === 0) return 0;

    const sum = values.reduce((a, b) => a + b, 0);
    return Math.round(sum / values.length);
  }

  /**
   * Get available standard fields for Jira
   */
  getJiraStandardFields() {
    return this.jiraStandardFields;
  }

  /**
   * Get available standard fields for 4me
   */
  getXumentStandardFields() {
    return this.xumentStandardFields;
  }

  /**
   * Merge custom fields with standard fields
   */
  mergeCustomFields(standardFields, customFields) {
    const merged = { ...standardFields };

    for (const field of customFields) {
      if (!merged[field.id]) {
        merged[field.id] = {
          type: field.type || 'string',
          labels: [field.name, field.id]
        };
      }
    }

    return merged;
  }

  /**
   * Validate detected mapping
   */
  validateMapping(jiraFields, xumentFields, mapping) {
    const issues = [];

    for (const [jiraField, xumentField] of Object.entries(mapping)) {
      if (!jiraFields[jiraField]) {
        issues.push(`Jira field "${jiraField}" not found`);
      }
      if (!xumentFields[xumentField]) {
        issues.push(`4me field "${xumentField}" not found`);
      }
    }

    return {
      valid: issues.length === 0,
      issues
    };
  }
}

module.exports = FieldMappingAutoDetector;
