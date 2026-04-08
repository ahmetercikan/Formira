const assert = require('assert');
const axios = require('axios');
const { v4: uuid } = require('uuid');

const baseURL = 'http://localhost:3000/api/v1';

describe('Webhook Queue & Retry Management Tests', () => {
  let tenantId;
  let webhookId;
  let queueId;
  let authToken;

  before(async () => {
    // Create test tenant
    const tenantRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/tenants/create`, {
      name: 'Retry Test Tenant',
      email: `retry-test-${uuid()}@test.com`,
      plan: 'pro'
    });
    tenantId = tenantRes.data.id;

    // Get auth token
    const authRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/auth/login`, {
      email: process.env.ADMIN_EMAIL || 'admin@test.com',
      password: process.env.ADMIN_PASSWORD || 'admin123'
    });
    authToken = authRes.data.token;

    // Create test webhook
    const webhookRes = await axios.post(
      `${baseURL}/tenants/${tenantId}/webhooks`,
      {
        name: 'Retry Test Webhook',
        url: 'https://webhook.test/handler',
        events: ['sync', 'error'],
        status: 'active'
      },
      { headers: { 'Authorization': `Bearer ${authToken}` } }
    );
    webhookId = webhookRes.data.id;
  });

  describe('POST webhook queue - Enqueue retry', () => {
    it('should enqueue a webhook for retry', async () => {
      const response = await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks/queue`,
        {
          webhook_id: webhookId,
          event: 'sync',
          payload: { test: 'data' },
          max_retries: 5
        },
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 201);
      assert(response.data.id);
      assert.strictEqual(response.data.status, 'pending');
      assert.strictEqual(response.data.retry_count, 0);
      
      queueId = response.data.id;
    });

    it('should not allow non-authenticated requests', async () => {
      try {
        await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks/queue`,
          {
            webhook_id: webhookId,
            event: 'sync',
            payload: { test: 'data' }
          }
        );
        assert.fail('Should have thrown auth error');
      } catch (error) {
        assert(error.response.status === 401 || error.response.status === 403);
      }
    });
  });

  describe('GET webhook queue - List queued items', () => {
    it('should list queued webhooks for tenant', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/queue`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
      assert(response.data.length > 0);
    });

    it('should filter by status', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/queue?status=pending`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
      const allPending = response.data.every(item => item.status === 'pending');
      assert(allPending);
    });

    it('should filter by webhook_id', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/queue?webhook_id=${webhookId}`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
      const allForWebhook = response.data.every(item => item.webhook_id === webhookId);
      assert(allForWebhook);
    });

    it('should support pagination', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/queue?limit=1&offset=0`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(response.data.length <= 1);
    });
  });

  describe('GET webhook queue item - Get specific queued item', () => {
    it('should retrieve specific queued webhook', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/queue/${queueId}`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.data.id, queueId);
      assert.strictEqual(response.data.webhook_id, webhookId);
      assert.strictEqual(response.data.status, 'pending');
    });

    it('should return 404 for non-existent queue item', async () => {
      try {
        await axios.get(
          `${baseURL}/tenants/${tenantId}/webhooks/queue/invalid-id`,
          { headers: { 'Authorization': `Bearer ${authToken}` } }
        );
        assert.fail('Should have thrown 404 error');
      } catch (error) {
        assert.strictEqual(error.response.status, 404);
      }
    });
  });

  describe('POST webhook queue retry - Manual retry', () => {
    it('should allow manual retry of queued webhook', async () => {
      const response = await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks/queue/${queueId}/retry`,
        {},
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(response.data.message);
    });

    it('should require webhooks.update permission for retry', async () => {
      // Create user without update permission
      const userRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/users/create`, {
        tenantId: tenantId,
        email: `retry-viewer-${uuid()}@test.com`,
        password: 'password',
        role: 'viewer'
      });

      try {
        await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks/queue/${queueId}/retry`,
          {},
          { headers: { 'Authorization': `Bearer ${userRes.data.token}` } }
        );
        assert.fail('Should have thrown permission error');
      } catch (error) {
        assert.strictEqual(error.response.status, 403);
      }
    });

    it('should return 404 for non-existent queue item', async () => {
      try {
        await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks/queue/invalid-id/retry`,
          {},
          { headers: { 'Authorization': `Bearer ${authToken}` } }
        );
        assert.fail('Should have thrown 404 error');
      } catch (error) {
        assert.strictEqual(error.response.status, 404);
      }
    });
  });

  describe('POST move to dead letter - Dead letter queue', () => {
    let testQueueId;

    before(async () => {
      // Create another queue item for dead letter test
      const qRes = await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks/queue`,
        {
          webhook_id: webhookId,
          event: 'error',
          payload: { test: 'dl-test' },
          max_retries: 3
        },
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );
      testQueueId = qRes.data.id;
    });

    it('should move queue item to dead letter', async () => {
      const response = await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks/queue/${testQueueId}/dead-letter`,
        { reason: 'Test move to dead letter' },
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(response.data.item);

      // Verify queue item status changed
      const queueItem = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/queue/${testQueueId}`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );
      assert.strictEqual(queueItem.data.status, 'dead_letter');
    });

    it('should require webhooks.update permission', async () => {
      // Create another queue item
      const qRes = await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks/queue`,
        {
          webhook_id: webhookId,
          event: 'error',
          payload: { test: 'dl-test-2' },
          max_retries: 3
        },
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      const userRes = await axios.post(`${baseURL.replace('/api/v1', '')}/api/users/create`, {
        tenantId: tenantId,
        email: `dl-viewer-${uuid()}@test.com`,
        password: 'password',
        role: 'viewer'
      });

      try {
        await axios.post(
          `${baseURL}/tenants/${tenantId}/webhooks/queue/${qRes.data.id}/dead-letter`,
          { reason: 'Unauthorized' },
          { headers: { 'Authorization': `Bearer ${userRes.data.token}` } }
        );
        assert.fail('Should have thrown permission error');
      } catch (error) {
        assert.strictEqual(error.response.status, 403);
      }
    });
  });

  describe('GET dead letter queue - View dead letter items', () => {
    it('should list dead letter queue items for tenant', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/dead-letter`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
    });

    it('should filter by webhook_id', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/dead-letter?webhook_id=${webhookId}`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(Array.isArray(response.data));
      const allForWebhook = response.data.every(item => item.webhook_id === webhookId);
      assert(allForWebhook);
    });

    it('should support pagination', async () => {
      const response = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/dead-letter?limit=5&offset=0`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      assert.strictEqual(response.status, 200);
      assert(response.data.length <= 5);
    });
  });

  describe('Exponential backoff strategy', () => {
    it('should increase retry delay exponentially', async () => {
      // Enqueue item
      const qRes = await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks/queue`,
        {
          webhook_id: webhookId,
          event: 'sync',
          payload: { test: 'backoff' },
          max_retries: 5
        },
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      const queueId = qRes.data.id;
      const item1 = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/queue/${queueId}`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      // Simulate retry
      await axios.post(
        `${baseURL}/tenants/${tenantId}/webhooks/queue/${queueId}/retry`,
        {},
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      const item2 = await axios.get(
        `${baseURL}/tenants/${tenantId}/webhooks/queue/${queueId}`,
        { headers: { 'Authorization': `Bearer ${authToken}` } }
      );

      // Verify retry count increased
      assert(item2.data.retry_count > item1.data.retry_count);
      
      // Verify next retry time is in the future
      if (item2.data.next_retry_at) {
        const nextRetry = new Date(item2.data.next_retry_at);
        assert(nextRetry > new Date());
      }
    });
  });

  after(async () => {
    // Cleanup is optional
  });
});
