const assert = require('assert');
const axios = require('axios');

const baseURL = 'http://localhost:3000/api/v1';

describe('Webhook Management Tests', () => {
  let tenantId;
  let webhookId;
  let authToken;

  before(async () => {
    // Create test tenant
    const tenantRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/tenants/create`, {
      name: 'Webhook Test Tenant',
      email: 'webhook@test.com',
      plan: 'pro'
    });
    tenantId = tenantRes.data.id;

    // Get auth token (using default admin)
    const authRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/auth/login`, {
      email: process.env.ADMIN_EMAIL || 'admin@test.com',
      password: process.env.ADMIN_PASSWORD || 'admin123'
    });
    authToken = authRes.data.token;
  });

  describe('POST /api/v1/tenants/:tenantId/webhooks - Create Webhook', () => {
    it('should create a new webhook with valid data', async () => {
      const webhookData = {
        name: 'Slack Notifications',
        url: 'https://hooks.slack.com/services/abc123',
        events: ['sync', 'error'],
        headers: {
          'Authorization': 'Bearer token'
        },
        status: 'active'
      };

      const response = await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks`,
        webhookData,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(response.status, 201);
      assert(response.data.id);
      assert.strictEqual(response.data.name, webhookData.name);
      assert.strictEqual(response.data.url, webhookData.url);
      assert.deepStrictEqual(response.data.events, webhookData.events);

      webhookId = response.data.id;
    });

    it('should reject webhook creation without required fields', async () => {
      try {
        await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks`,
          {
            // Missing name, url, events
            status: 'active'
          },
          {
            headers: { 'Authorization': `Bearer ${authToken}` }
          }
        );
        assert.fail('Should have thrown validation error');
      } catch (error) {
        assert(error.response.status === 400);
      }
    });

    it('should reject webhook creation with invalid URL', async () => {
      try {
        await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks`,
          {
            name: 'Invalid Webhook',
            url: 'not-a-valid-url',
            events: ['sync'],
            status: 'active'
          },
          {
            headers: { 'Authorization': `Bearer ${authToken}` }
          }
        );
        assert.fail('Should have thrown validation error');
      } catch (error) {
        assert(error.response.status === 400);
      }
    });

    it('should reject webhook creation without permission', async () => {
      try {
        // Create user without webhooks.create permission
        const userRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/users/create`, {
          tenantId: tenantId,
          email: 'viewer@test.com',
          password: 'password',
          role: 'viewer'
        });

        await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks`,
          {
            name: 'Test',
            url: 'https://example.com',
            events: ['sync'],
            status: 'active'
          },
          {
            headers: { 'Authorization': `Bearer ${userRes.data.token}` }
          }
        );
        assert.fail('Should have thrown permission error');
      } catch (error) {
        assert.strictEqual(error.response.status, 403);
      }
    });
  });

  describe('GET /api/v1/tenants/:tenantId/webhooks - List Webhooks', () => {
    it('should list all active webhooks', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks`,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
      assert(response.data.length > 0);
      assert(response.data.some(w => w.id === webhookId));
    });

    it('should support pagination with limit and offset', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks?limit=1&offset=0`,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
      assert(response.data.length <= 1);
    });
  });

  describe('GET /api/v1/tenants/:tenantId/webhooks/:webhookId - Get Webhook', () => {
    it('should retrieve webhook details', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/${webhookId}`,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.data.id, webhookId);
      assert(response.data.name);
      assert(response.data.url);
      assert(Array.isArray(response.data.events));
    });

    it('should return 404 for non-existent webhook', async () => {
      try {
        await axios.get(
          `${baseURL}/tenants/${tenantId}/webhooks/invalid-id`,
          {
            headers: { 'Authorization': `Bearer ${authToken}` }
          }
        );
        assert.fail('Should have thrown 404 error');
      } catch (error) {
        assert.strictEqual(error.response.status, 404);
      }
    });
  });

  describe('PUT /api/v1/tenants/:tenantId/webhooks/:webhookId - Update Webhook', () => {
    it('should update webhook properties', async () => {
      const updateData = {
        name: 'Updated Slack Webhook',
        url: 'https://hooks.slack.com/services/xyz789',
        events: ['sync', 'error', 'conflict'],
        status: 'inactive'
      };

      const response = await axios.put(
        `${baseURL}/tenants/${tenantId}/webhooks/${webhookId}`,
        updateData,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(response.status, 200);

      // Verify update
      const getRes = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/${webhookId}`,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(getRes.data.name, updateData.name);
      assert.strictEqual(getRes.data.url, updateData.url);
      assert.deepStrictEqual(getRes.data.events, updateData.events);
      assert.strictEqual(getRes.data.status, updateData.status);
    });

    it('should reject update without permission', async () => {
      try {
        const userRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/users/create`, {
          tenantId: tenantId,
          email: 'user@test.com',
          password: 'password',
          role: 'user'
        });

        await axios.put(
          `${baseURL}/tenants/${tenantId}/webhooks/${webhookId}`,
          { name: 'Updated' },
          {
            headers: { 'Authorization': `Bearer ${userRes.data.token}` }
          }
        );
        assert.fail('Should have thrown permission error');
      } catch (error) {
        assert.strictEqual(error.response.status, 403);
      }
    });
  });

  describe('DELETE /api/v1/tenants/:tenantId/webhooks/:webhookId - Delete Webhook', () => {
    let deleteTestWebhookId;

    before(async () => {
      // Create webhook to delete
      const res = await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks`,
        {
          name: 'Delete Test Webhook',
          url: 'https://example.com/delete',
          events: ['sync'],
          status: 'active'
        },
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );
      deleteTestWebhookId = res.data.id;
    });

    it('should delete webhook (soft delete)', async () => {
      const response = await axios.delete(
        `${baseURL}/tenants/${tenantId}/webhooks/${deleteTestWebhookId}`,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(response.status, 200);

      // Verify soft delete - webhook should still exist but be inactive
      const getRes = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/${deleteTestWebhookId}`,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(getRes.data.status, 'deleted');
    });

    it('should reject delete without permission', async () => {
      try {
        const userRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/users/create`, {
          tenantId: tenantId,
          email: 'viewer2@test.com',
          password: 'password',
          role: 'viewer'
        });

        await axios.delete(
          `${baseURL}/tenants/${tenantId}/webhooks/${webhookId}`,
          {
            headers: { 'Authorization': `Bearer ${userRes.data.token}` }
          }
        );
        assert.fail('Should have thrown permission error');
      } catch (error) {
        assert.strictEqual(error.response.status, 403);
      }
    });
  });

  describe('GET /api/v1/tenants/:tenantId/webhooks/:webhookId/logs - Webhook Logs', () => {
    it('should retrieve webhook execution logs', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/${webhookId}/logs`,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
      // May be empty if no executions yet
    });

    it('should support pagination for logs', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/${webhookId}/logs?limit=5&offset=0`,
        {
          headers: { 'Authorization': `Bearer ${authToken}` }
        }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
    });

    it('should return 404 for non-existent webhook logs', async () => {
      try {
        await axios.get(
          `${baseURL}/tenants/${tenantId}/webhooks/invalid-id/logs`,
          {
            headers: { 'Authorization': `Bearer ${authToken}` }
          }
        );
        assert.fail('Should have thrown 404 error');
      } catch (error) {
        assert.strictEqual(error.response.status, 404);
      }
    });
  });

  describe('Webhook Permission Integration', () => {
    it('should enforce webhooks.create permission', async () => {
      const userRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/users/create`, {
        tenantId: tenantId,
        email: 'noperm@test.com',
        password: 'password',
        role: 'viewer' // Viewers cannot create webhooks
      });

      try {
        await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks`,
          {
            name: 'Unauthorized',
            url: 'https://example.com',
            events: ['sync'],
            status: 'active'
          },
          {
            headers: { 'Authorization': `Bearer ${userRes.data.token}` }
          }
        );
        assert.fail('Should have thrown permission error');
      } catch (error) {
        assert.strictEqual(error.response.status, 403);
      }
    });

    it('should enforce webhooks.update permission', async () => {
      const userRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/users/create`, {
        tenantId: tenantId,
        email: 'noedit@test.com',
        password: 'password',
        role: 'viewer'
      });

      try {
        await axios.put(
          `${baseURL}/tenants/${tenantId}/webhooks/${webhookId}`,
          { name: 'Unauthorized Update' },
          {
            headers: { 'Authorization': `Bearer ${userRes.data.token}` }
          }
        );
        assert.fail('Should have thrown permission error');
      } catch (error) {
        assert.strictEqual(error.response.status, 403);
      }
    });

    it('should enforce webhooks.delete permission', async () => {
      const userRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/users/create`, {
        tenantId: tenantId,
        email: 'nodelete@test.com',
        password: 'password',
        role: 'viewer'
      });

      try {
        // Create a webhook to delete
        const webhookRes = await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks`,
          {
            name: 'Delete Test',
            url: 'https://example.com',
            events: ['sync'],
            status: 'active'
          },
          {
            headers: { 'Authorization': `Bearer ${authToken}` }
          }
        );

        await axios.delete(
          `${baseURL}/tenants/${tenantId}/webhooks/${webhookRes.data.id}`,
          {
            headers: { 'Authorization': `Bearer ${userRes.data.token}` }
          }
        );
        assert.fail('Should have thrown permission error');
      } catch (error) {
        assert.strictEqual(error.response.status, 403);
      }
    });
  });

  after(async () => {
    // Cleanup - delete test tenant (optional)
    // await axios.delete(`${baseURL}/tenants/${tenantId}`);
  });
});
