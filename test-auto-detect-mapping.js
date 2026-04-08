const axios = require('axios');
const assert = require('assert');

const API_BASE = 'http://localhost:3001';
const API_ADMIN = 'http://localhost:3000';

describe('Field Mapping Auto-Detection Tests', () => {
  let tenantId;
  let autoDetector;

  before(async function() {
    this.timeout(10000);

    try {
      const tenantResponse = await axios.post(`${API_ADMIN}/api/v1/tenants`, {
        name: 'Auto Detect Test ' + Date.now(),
        slug: 'auto-detect-' + Date.now()
      });
      tenantId = tenantResponse.data.id;
      console.log('✅ Test tenant created:', tenantId);
    } catch (error) {
      console.error('Failed to create test tenant:', error.message);
      throw error;
    }
  });

  describe('GET /api/tenants/:tenantId/mappings/auto-detect/fields - Get Available Fields', () => {
    it('should return available Jira and 4me fields', async function() {
      this.timeout(5000);

      const response = await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/fields`);

      assert.ok(response.data.success, 'Should be successful');
      assert.ok(response.data.jiraFields, 'Should have jiraFields');
      assert.ok(response.data.xumentFields, 'Should have xumentFields');
      assert.ok(response.data.standardFieldCount, 'Should have field counts');

      // Check Jira standard fields
      assert.ok(response.data.jiraFields.summary, 'Should have summary field');
      assert.ok(response.data.jiraFields.description, 'Should have description field');
      assert.ok(response.data.jiraFields.priority, 'Should have priority field');

      // Check 4me standard fields
      assert.ok(response.data.xumentFields.subject, 'Should have subject field');
      assert.ok(response.data.xumentFields.urgency, 'Should have urgency field');

      console.log(`✅ Found ${response.data.standardFieldCount.jira} Jira fields and ${response.data.standardFieldCount.xument} 4me fields`);
    });
  });

  describe('POST /api/tenants/:tenantId/mappings/auto-detect/suggest - Generate Suggestions', () => {
    it('should generate field mapping suggestions for TASK→request', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'DGPAYS-TASK',
        xument_type: 'request',
        sync_direction: 'bidirectional'
      });

      assert.ok(response.data.success, 'Should be successful');
      assert.ok(response.data.suggestion, 'Should return suggestion');

      const suggestion = response.data.suggestion;
      assert.strictEqual(suggestion.jiraType, 'DGPAYS-TASK', 'Jira type should match');
      assert.strictEqual(suggestion.xumentType, 'request', 'Xument type should match');
      assert.ok(suggestion.fieldMappings, 'Should suggest field mappings');
      assert.ok(suggestion.suggestions, 'Should have detailed suggestions');
      assert.ok(suggestion.confidence, 'Should include confidence scores');

      console.log(`✅ Generated suggestions with ${Object.keys(suggestion.fieldMappings).length} field mappings (Confidence: ${suggestion.confidence.overall}%)`);
    });

    it('should suggest priority and status mappings', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'DGPAYS-BUG',
        xument_type: 'incident',
        sync_direction: 'jira_to_xument'
      });

      const suggestion = response.data.suggestion;

      assert.ok(suggestion.priorityMapping, 'Should have priority mapping');
      assert.ok(Object.keys(suggestion.priorityMapping).length > 0, 'Priority mapping should have entries');

      assert.ok(suggestion.statusMapping, 'Should have status mapping');
      assert.ok(Object.keys(suggestion.statusMapping).length > 0, 'Status mapping should have entries');

      console.log('✅ Priority and status mappings included in suggestions');
    });

    it('should handle different sync directions', async function() {
      this.timeout(5000);

      // Test jira_to_xument
      const response1 = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'TEST-1',
        xument_type: 'request',
        sync_direction: 'jira_to_xument'
      });

      assert.strictEqual(response1.data.suggestion.syncDirection, 'jira_to_xument', 'Should use jira_to_xument direction');

      // Test xument_to_jira
      const response2 = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'TEST-2',
        xument_type: 'request',
        sync_direction: 'xument_to_jira'
      });

      assert.strictEqual(response2.data.suggestion.syncDirection, 'xument_to_jira', 'Should use xument_to_jira direction');

      console.log('✅ Different sync directions handled correctly');
    });

    it('should calculate confidence scores', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'DGPAYS-TASK',
        xument_type: 'request'
      });

      const suggestion = response.data.suggestion;

      assert.ok(suggestion.confidence.overall !== undefined, 'Should have overall confidence');
      assert.ok(suggestion.confidence.perField !== undefined, 'Should have per-field confidence');
      assert.ok(suggestion.confidence.overall >= 0 && suggestion.confidence.overall <= 100, 'Confidence should be 0-100');

      // Check individual field confidence
      for (const [field, conf] of Object.entries(suggestion.confidence.perField)) {
        assert.ok(conf >= 0 && conf <= 100, `Field ${field} confidence should be 0-100`);
      }

      console.log(`✅ Confidence scores calculated: Overall ${suggestion.confidence.overall}%`);
    });

    it('should require jira_issue_type and xument_type', async function() {
      this.timeout(5000);

      try {
        await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
          sync_direction: 'bidirectional'
          // Missing required fields
        });
        throw new Error('Should have thrown error');
      } catch (error) {
        assert.strictEqual(error.response.status, 400, 'Should return 400');
        console.log('✅ Validation enforced for required fields');
      }
    });
  });

  describe('POST /api/tenants/:tenantId/mappings/auto-detect/apply - Apply Suggestions', () => {
    let suggestion;

    before(async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'APPLY-TEST',
        xument_type: 'request',
        sync_direction: 'bidirectional'
      });

      suggestion = response.data.suggestion;
    });

    it('should create mapping from suggestion', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/apply`, {
        suggestion: suggestion
      });

      assert.ok(response.data.success, 'Should be successful');
      assert.ok(response.data.mappingId, 'Should return mapping ID');
      assert.strictEqual(response.status, 201, 'Should return 201 Created');

      // Verify the created mapping
      const getMappingResponse = await axios.get(
        `${API_BASE}/api/tenants/${tenantId}/mappings/${response.data.mappingId}`
      );

      const mapping = getMappingResponse.data.mapping;
      assert.strictEqual(mapping.jira_issue_type, 'APPLY-TEST', 'Jira type should match');
      assert.strictEqual(mapping.xument_type, 'request', 'Xument type should match');
      assert.ok(Object.keys(mapping.field_mappings).length > 0, 'Should have field mappings');

      console.log(`✅ Mapping created from auto-detection: ${response.data.mappingId}`);
    });

    it('should include confidence in response', async function() {
      this.timeout(5000);

      const applyResponse = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/apply`, {
        suggestion: suggestion
      });

      assert.ok(applyResponse.data.confidence, 'Should include confidence in response');
      assert.ok(applyResponse.data.confidence.overall !== undefined, 'Should have overall confidence');

      console.log(`✅ Applied with confidence: ${applyResponse.data.confidence.overall}%`);
    });
  });

  describe('Auto-Detection Accuracy Tests', () => {
    it('should match summary/subject fields accurately', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'ACCURACY-TEST',
        xument_type: 'request'
      });

      const suggestion = response.data.suggestion;

      // Summary should likely map to subject
      if (suggestion.fieldMappings.summary) {
        assert.ok(
          ['subject', 'title', 'name'].includes(suggestion.fieldMappings.summary),
          'Summary should map to subject-like field'
        );
      }

      console.log('✅ Field name matching accuracy verified');
    });

    it('should suggest reasonable priority mappings', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'PRIORITY-TEST',
        xument_type: 'request',
        sync_direction: 'jira_to_xument'
      });

      const suggestion = response.data.suggestion;
      const priorityMap = suggestion.priorityMapping;

      // Check for common mappings
      assert.ok(priorityMap['High'] || priorityMap['Highest'], 'Should have high priority mapping');
      assert.ok(priorityMap['Low'] || priorityMap['Lowest'], 'Should have low priority mapping');

      console.log('✅ Priority mapping suggestions are reasonable');
    });

    it('should suggest reasonable status mappings', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'STATUS-TEST',
        xument_type: 'request',
        sync_direction: 'jira_to_xument'
      });

      const suggestion = response.data.suggestion;
      const statusMap = suggestion.statusMapping;

      // Check for status-related fields
      const hasStatusMappings = Object.keys(statusMap).length > 0;
      assert.ok(hasStatusMappings, 'Should suggest status mappings');

      console.log('✅ Status mapping suggestions are present');
    });
  });

  describe('Edge Cases', () => {
    it('should handle custom field names', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'CUSTOM-FIELDS-TYPE',
        xument_type: 'custom-request-type'
      });

      assert.ok(response.data.suggestion, 'Should handle custom type names');
      console.log('✅ Custom field names handled');
    });

    it('should handle similar field names', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'description_test',
        xument_type: 'describe_request'
      });

      assert.ok(response.data.suggestion, 'Should handle similar naming patterns');
      console.log('✅ Similar field names handled');
    });

    it('should handle no matching fields gracefully', async function() {
      this.timeout(5000);

      const response = await axios.post(`${API_BASE}/api/tenants/${tenantId}/mappings/auto-detect/suggest`, {
        jira_issue_type: 'zzz_xyzabc',
        xument_type: 'aaa_123456'
      });

      // Should still return a suggestion, potentially with low confidence
      assert.ok(response.data.suggestion, 'Should return suggestion even for non-matching types');
      assert.ok(response.data.suggestion.confidence.overall >= 0, 'Should provide confidence score');

      console.log('✅ Non-matching types handled gracefully');
    });
  });
});
