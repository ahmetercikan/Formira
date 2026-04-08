const axios = require('axios');
const assert = require('assert');

const API_BASE = 'http://localhost:3001';

describe('Custom Mapping Editor Tests', () => {
  let tenantId;
  let mappingId;
  let adminToken;

  before(async function() {
    this.timeout(10000);

    // Create a test tenant
    try {
      const tenantResponse = await axios.post(`http://localhost:3000/api/v1/tenants`, {
        name: 'Test Mapping Tenant ' + Date.now(),
        slug: 'test-mapping-' + Date.now()
      });
      tenantId = tenantResponse.data.id;
      console.log('✅ Test tenant created:', tenantId);
    } catch (error) {
      console.error('Failed to create test tenant:', error.message);
      throw error;
    }
  });

  describe('POST /api/tenants/:tenantId/mappings - Create Mapping', () => {
    it('should create a new field mapping', async function() {
      this.timeout(5000);
      
      const mappingData = {
        jira_issue_type: 'DGPAYS-TASK',
        xument_type: 'request',
        sync_direction: 'bidirectional',
        field_mappings: {
          'customfield_10000': 'subject',
          'customfield_10001': 'description',
          'priority': 'urgency'
        }
      };

      const response = await axios.post(
        `http://localhost:3000/api/tenants/${tenantId}/mappings`,
        mappingData
      );

      assert.strictEqual(response.status, 201, 'Status should be 201');
      assert.ok(response.data.config_id, 'Should return config_id');
      assert.strictEqual(response.data.tenant_id, tenantId, 'Tenant ID should match');

      mappingId = response.data.config_id;
      console.log('✅ Mapping created:', mappingId);
    });

    it('should reject mapping without required fields', async function() {
      this.timeout(5000);

      try {
        await axios.post(`http://localhost:3000/api/tenants/${tenantId}/mappings`, {
          jira_issue_type: 'TEST'
          // Missing xument_type
        });
        throw new Error('Should have rejected');
      } catch (error) {
        assert.strictEqual(error.response.status, 400, 'Should return 400');
        console.log('✅ Properly rejected incomplete mapping');
      }
    });
  });

  describe('GET /api/tenants/:tenantId/mappings - List Mappings', () => {
    it('should list all mappings for tenant', async function() {
      this.timeout(5000);

      const response = await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings`);

      assert.ok(Array.isArray(response.data.mappings), 'Should return array of mappings');
      assert.ok(response.data.mappings.length > 0, 'Should have at least one mapping');
      assert.ok(response.data.total !== undefined, 'Should include total count');

      const mapping = response.data.mappings[0];
      assert.ok(mapping.id, 'Mapping should have ID');
      assert.ok(mapping.jira_issue_type, 'Mapping should have jira_issue_type');
      assert.ok(mapping.field_mappings !== undefined, 'Should have field_mappings');

      console.log('✅ Listed mappings:', response.data.mappings.length);
    });

    it('should support pagination', async function() {
      this.timeout(5000);

      const response = await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings?limit=1&offset=0`);

      assert.strictEqual(response.data.mappings.length, 1, 'Should return 1 mapping');
      assert.strictEqual(response.data.limit, 1, 'Limit should be 1');
      assert.strictEqual(response.data.offset, 0, 'Offset should be 0');

      console.log('✅ Pagination working correctly');
    });

    it('should filter by jira_type', async function() {
      this.timeout(5000);

      const response = await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings?jira_type=DGPAYS`);

      assert.ok(response.data.mappings.length > 0, 'Should find mappings with jira type filter');
      assert.ok(
        response.data.mappings.every(m => m.jira_issue_type.includes('DGPAYS')),
        'All results should match filter'
      );

      console.log('✅ Filter by jira_type working');
    });
  });

  describe('GET /api/tenants/:tenantId/mappings/:mappingId - Get Specific Mapping', () => {
    it('should retrieve specific mapping by ID', async function() {
      this.timeout(5000);

      const response = await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings/${mappingId}`);

      assert.ok(response.data.mapping, 'Should return mapping');
      assert.strictEqual(response.data.mapping.id, mappingId, 'ID should match');
      assert.ok(response.data.mapping.field_mappings, 'Should have field_mappings parsed');

      console.log('✅ Retrieved specific mapping');
    });

    it('should return 404 for non-existent mapping', async function() {
      this.timeout(5000);

      try {
        await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings/nonexistent`);
        throw new Error('Should have thrown 404');
      } catch (error) {
        assert.strictEqual(error.response.status, 404, 'Should return 404');
        console.log('✅ Non-existent mapping returns 404');
      }
    });
  });

  describe('PUT /api/tenants/:tenantId/mappings/:mappingId - Update Mapping', () => {
    it('should update field mapping', async function() {
      this.timeout(5000);

      const updateData = {
        field_mappings: {
          'customfield_10000': 'subject',
          'customfield_10001': 'description',
          'customfield_10002': 'notes'
        },
        jira_issue_type: 'UPDATED-TASK'
      };

      const response = await axios.put(
        `${API_BASE}/api/tenants/${tenantId}/mappings/${mappingId}`,
        updateData
      );

      assert.ok(response.data.success, 'Should indicate success');
      assert.strictEqual(response.data.mapping.jira_issue_type, 'UPDATED-TASK', 'jira_issue_type should be updated');
      assert.ok(Object.keys(response.data.mapping.field_mappings).length === 3, 'Should have 3 field mappings');

      console.log('✅ Mapping updated successfully');
    });

    it('should update mapping with priority mapping', async function() {
      this.timeout(5000);

      const updateData = {
        priority_mapping: {
          'Highest': 'critical',
          'High': 'high',
          'Medium': 'medium',
          'Low': 'low'
        }
      };

      const response = await axios.put(
        `${API_BASE}/api/tenants/${tenantId}/mappings/${mappingId}`,
        updateData
      );

      assert.ok(response.data.success, 'Should succeed');
      assert.ok(Object.keys(response.data.mapping.priority_mapping).length === 4, 'Should have priority mappings');

      console.log('✅ Priority mapping added');
    });

    it('should update sync direction', async function() {
      this.timeout(5000);

      const updateData = {
        sync_direction: 'jira_to_xument'
      };

      const response = await axios.put(
        `${API_BASE}/api/tenants/${tenantId}/mappings/${mappingId}`,
        updateData
      );

      assert.strictEqual(response.data.mapping.sync_direction, 'jira_to_xument', 'Sync direction should be updated');

      console.log('✅ Sync direction updated');
    });

    it('should toggle auto_sync_enabled', async function() {
      this.timeout(5000);

      const updateData = {
        auto_sync_enabled: false
      };

      const response = await axios.put(
        `${API_BASE}/api/tenants/${tenantId}/mappings/${mappingId}`,
        updateData
      );

      assert.strictEqual(response.data.mapping.auto_sync_enabled, 0, 'auto_sync_enabled should be disabled');

      console.log('✅ Auto sync toggled');
    });
  });

  describe('DELETE /api/tenants/:tenantId/mappings/:mappingId - Delete Mapping', () => {
    it('should delete a mapping', async function() {
      this.timeout(5000);

      // First create a mapping to delete
      const createResponse = await axios.post(
        `http://localhost:3000/api/tenants/${tenantId}/mappings`,
        {
          jira_issue_type: 'DELETE-TEST',
          xument_type: 'request',
          sync_direction: 'bidirectional',
          field_mappings: {}
        }
      );

      const deleteId = createResponse.data.config_id;

      const response = await axios.delete(`${API_BASE}/api/tenants/${tenantId}/mappings/${deleteId}`);

      assert.ok(response.data.success, 'Should indicate success');

      // Verify it's deleted
      try {
        await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings/${deleteId}`);
        throw new Error('Should have thrown 404');
      } catch (error) {
        assert.strictEqual(error.response.status, 404, 'Mapping should be deleted');
      }

      console.log('✅ Mapping deleted successfully');
    });

    it('should return 404 when deleting non-existent mapping', async function() {
      this.timeout(5000);

      try {
        await axios.delete(`${API_BASE}/api/tenants/${tenantId}/mappings/nonexistent`);
        throw new Error('Should have thrown 404');
      } catch (error) {
        assert.strictEqual(error.response.status, 404, 'Should return 404');
        console.log('✅ Delete non-existent returns 404');
      }
    });
  });

  describe('GET /mappings/:tenantId - Mappings UI Page', () => {
    it('should render mappings editor page', async function() {
      this.timeout(5000);

      const response = await axios.get(`${API_BASE}/mappings/${tenantId}`);

      assert.ok(response.data.includes('Custom Field Mapping'), 'Should contain page title');
      assert.ok(response.data.includes('Alan Haritalaması'), 'Should contain Turkish labels');
      assert.ok(response.data.includes('mappingForm'), 'Should contain mapping form');

      console.log('✅ Mappings page renders correctly');
    });
  });

  // Edge case tests
  describe('Field Mapping Edge Cases', () => {
    it('should handle empty field mappings', async function() {
      this.timeout(5000);

      const response = await axios.post(
        `http://localhost:3000/api/tenants/${tenantId}/mappings`,
        {
          jira_issue_type: 'EMPTY-MAPPING',
          xument_type: 'request',
          sync_direction: 'jira_to_xument',
          field_mappings: {}
        }
      );

      assert.ok(response.data.config_id, 'Should accept empty field mappings');

      console.log('✅ Empty field mappings handled');
    });

    it('should handle special characters in field names', async function() {
      this.timeout(5000);

      const createResponse = await axios.post(
        `http://localhost:3000/api/tenants/${tenantId}/mappings`,
        {
          jira_issue_type: 'SPECIAL-CHARS',
          xument_type: 'request-item',
          field_mappings: {
            'field_with_underscore': 'field-with-dash',
            'field.with.dots': 'field_name'
          }
        }
      );

      const id = createResponse.data.config_id;
      const getResponse = await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings/${id}`);

      assert.ok(getResponse.data.mapping.field_mappings['field_with_underscore'], 'Should preserve special chars');

      console.log('✅ Special characters handled correctly');
    });

    it('should handle complex JSON mappings', async function() {
      this.timeout(5000);

      const createResponse = await axios.post(
        `http://localhost:3000/api/tenants/${tenantId}/mappings`,
        {
          jira_issue_type: 'COMPLEX-JSON',
          xument_type: 'request',
          field_mappings: {
            'customfield_10000': 'subject'
          },
          priority_mapping: {
            'Blocker': 'critical',
            'Critical': 'critical',
            'Major': 'high',
            'Minor': 'medium',
            'Trivial': 'low'
          },
          status_mapping: {
            'To Do': 'reported',
            'In Progress': 'assigned',
            'Review': 'waiting_for_customer',
            'Done': 'resolved'
          }
        }
      );

      const id = createResponse.data.config_id;
      const getResponse = await axios.get(`${API_BASE}/api/tenants/${tenantId}/mappings/${id}`);
      const mapping = getResponse.data.mapping;

      assert.strictEqual(Object.keys(mapping.priority_mapping).length, 5, 'Priority mapping should have 5 entries');
      assert.strictEqual(Object.keys(mapping.status_mapping).length, 4, 'Status mapping should have 4 entries');

      console.log('✅ Complex JSON mappings handled');
    });
  });
});
