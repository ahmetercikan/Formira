# 🔗 Webhook Integration Guide

## Overview

The DGPays Jira ↔ 4me Integration Platform supports bi-directional webhooks to trigger automatic syncs when issues/requests are updated in either system.

## Webhook Architecture

```
Jira                          4me/Xurrent
  │                               │
  ├─→ Webhook Event           ◄──┤
  │   /api/webhooks/jira      /api/webhooks/xurrent
  │   (Process & Sync)        (Process & Sync)
  │   ↓                        ↓
  Platform Processes Events & Triggers Sync
```

## Setting Up Jira Webhooks

### 1. Find Your Webhook URL

Navigate to the Webhooks management page for your tenant:
- **Admin Panel**: http://localhost:3001/webhooks/{tenantId}
- Copy the **Jira Webhook URL**

### 2. Configure in Jira

1. Go to Jira Admin Console (`https://your-domain.atlassian.net/secure/admin/`)
2. Navigate to **System** → **Webhooks**
3. Click **Create a webhook**
4. Fill in the form:
   - **Name**: "DGPays Integration"
   - **URL**: Paste your Jira webhook URL
   - **Events**: Select "Issue updated" (and other relevant events)
5. Click **Create**

### 3. Configure Webhook Secret (Optional)

- Generate a secret in the admin panel: `🔑 Secret Yenile`
- For enhanced security, also add this secret to your Jira webhook configuration

## Setting Up 4me/Xurrent Webhooks

### 1. Find Your Webhook URL

Navigate to the Webhooks management page for your tenant:
- **Admin Panel**: http://localhost:3001/webhooks/{tenantId}
- Copy the **4me Webhook URL**

### 2. Configure in 4me

1. Log into your 4me account
2. Go to **Settings** → **Webhooks**
3. Click **New Webhook**
4. Fill in the form:
   - **Name**: "DGPays Integration"
   - **URL**: Paste your 4me webhook URL
   - **Events**: Select "Request created" and "Request updated"
   - **Authorization**: Add the secret (if using signature verification)
5. Click **Create**

### 3. Configure Webhook Secret (Optional)

- Generate a secret in the admin panel: `🔑 Secret Yenile`
- Update the secret in your 4me webhook settings

## Webhook Event Flow

### When a Jira Issue is Updated

```
1. Jira sends POST to /api/webhooks/jira/{tenantId}
2. Platform receives and validates signature
3. Extracts issue key and event details
4. Logs the webhook event
5. Checks for existing sync link (jira_issue_key ↔ xument_id)
6. If sync link exists:
   - Fetches full issue from Jira
   - Transforms issue using field mappings
   - Syncs to 4me/Xurrent
   - Logs sync result
7. Returns 202 Accepted to Jira
```

### When a 4me Record is Updated

```
1. 4me sends POST to /api/webhooks/xurrent/{tenantId}
2. Platform receives and validates signature
3. Extracts record ID and event details
4. Logs the webhook event
5. Checks for existing sync link (xument_id ↔ jira_issue_key)
6. If sync link exists:
   - Fetches full record from 4me
   - Transforms record using field mappings
   - Syncs to Jira
   - Logs sync result
7. Returns 202 Accepted to 4me
```

## API Endpoints

### Receive Webhooks

**Jira Webhooks**
```
POST /api/webhooks/jira/{tenantId}
Headers: X-Hub-Signature-256: sha256=<signature>
Body: Jira webhook payload
Response: 202 Accepted (or 401 if signature invalid)
```

**4me Webhooks**
```
POST /api/webhooks/xurrent/{tenantId}
Headers: Authorization: Token token=<signature>
Body: 4me webhook payload
Response: 202 Accepted (or 401 if signature invalid)
```

### Webhook Management

**Get Webhook Information**
```
GET /api/tenants/{tenantId}/webhooks
Response: {
  jira: {
    url: "http://platform/api/webhooks/jira/{tenantId}",
    secret_configured: boolean,
    last_event: timestamp or null
  },
  xurrent: {
    url: "http://platform/api/webhooks/xurrent/{tenantId}",
    secret_configured: boolean,
    last_event: timestamp or null
  }
}
```

**Regenerate Webhook Secret**
```
POST /api/tenants/{tenantId}/webhooks/{platform}/regenerate-secret
Parameters: platform = "jira" or "xurrent"
Response: {
  success: true,
  message: "secret regenerated",
  secret: "new-secret-hash"
}
```

**Test Webhook**
```
POST /api/tenants/{tenantId}/webhooks/{platform}/test
Parameters: platform = "jira" or "xurrent"
Response: {
  success: true,
  message: "Test webhook sent",
  payload: { ... }
}
```

## Database Schema

### Webhook Events Logging

Events are logged in the `sync_logs` table:

```sql
CREATE TABLE sync_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  event_type TEXT,          -- 'webhook_received', 'webhook_test', etc.
  direction TEXT,           -- 'jira_to_xument', 'xument_to_jira'
  jira_issue_key TEXT,
  xument_id TEXT,
  status TEXT,              -- 'pending', 'processing', 'success', 'failed', 'skipped'
  message TEXT,
  error_message TEXT,
  request_payload TEXT,     -- JSON payload received
  response_payload TEXT,    -- JSON response sent
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
```

## Security Considerations

### Webhook Signature Validation

**Jira**:
- Uses HMAC-SHA256 signature
- Header: `X-Hub-Signature-256`
- Format: `sha256=<hex_hash>`

**4me**:
- Uses HMAC-SHA256 signature
- Header: `Authorization`
- Format: `Token token=<hex_hash>`

### Secret Management

1. **Generate Strong Secrets**: Click `🔑 Secret Yenile` to generate cryptographically secure secrets
2. **Rotate Regularly**: Regenerate secrets periodically for security
3. **Protect URLs**: Webhook URLs contain tenant IDs - don't share publicly
4. **HTTPS Only**: Always use HTTPS for webhook URLs in production

## Webhook Processing Flow

```
Webhook Received
    ↓
┌─────────────────────────────────┐
│ 1. Validate Signature           │
│    - Check secret if configured │
│    - Return 401 if invalid      │
└─────────────────────────────────┘
    ↓
┌─────────────────────────────────┐
│ 2. Parse Payload                │
│    - Extract issue/record ID    │
│    - Validate format            │
│    - Return 400 if invalid      │
└─────────────────────────────────┘
    ↓
┌─────────────────────────────────┐
│ 3. Log Event                    │
│    - Record in sync_logs        │
│    - Store full payload         │
└─────────────────────────────────┘
    ↓
┌─────────────────────────────────┐
│ 4. Find Sync Link               │
│    - Query sync_links table     │
│    - Match issue ↔ record       │
└─────────────────────────────────┘
    ↓
┌─────────────────────────────────┐
│ 5. Trigger Sync (Async)         │
│    - Fetch full data            │
│    - Apply field mappings       │
│    - Update target system       │
│    - Log result                 │
└─────────────────────────────────┘
    ↓
Return 202 Accepted
```

## Testing Webhooks

### Using the Admin Panel

1. Go to Webhooks page: `/webhooks/{tenantId}`
2. Click `🧪 Test Webhook` button
3. Platform sends sample payload
4. Check logs for processing result

### Manual Testing with cURL

**Jira Webhook**:
```bash
curl -X POST http://localhost:3000/api/webhooks/jira/{tenantId} \
  -H "Content-Type: application/json" \
  -H "X-Hub-Signature-256: sha256=invalid" \
  -d '{
    "webhookEvent": "jira:issue_updated",
    "issue": {
      "key": "TEST-1",
      "fields": {
        "summary": "Test Issue"
      }
    }
  }'
```

**4me Webhook**:
```bash
curl -X POST http://localhost:3000/api/webhooks/xurrent/{tenantId} \
  -H "Content-Type: application/json" \
  -d '{
    "id": "test-request-1",
    "type": "Request",
    "title": "Test Request"
  }'
```

## Troubleshooting

### "Invalid webhook signature" Error

- **Cause**: Webhook secret doesn't match
- **Solution**: 
  1. Regenerate secret in admin panel
  2. Update secret in Jira/4me webhook settings
  3. Test again

### "No sync link found" (Skipped)

- **Cause**: Webhook received but no sync link exists for this issue/record
- **Solution**:
  1. Create a sync link between the issue and record
  2. Or check if the issue key/record ID is correct

### Webhook Not Triggering

- **Cause**: Webhook may not be configured or events not enabled
- **Solution**:
  1. Verify webhook URL is correct
  2. Check event filters in Jira/4me
  3. Test webhook from admin panel
  4. Check server logs for errors

## Advanced Configuration

### Async Processing

Webhooks are processed asynchronously (202 response sent immediately):
- Event is logged and queued
- Processing happens in the background
- Check logs for final result

### Retry Logic

Failed webhook processing:
- Logged to `sync_logs` with status='failed'
- Can be manually retried
- Automatic retry queue available (see `retry_queue` table)

### Rate Limiting

Webhooks should be rate-limited in production:
- Configure Jira/4me to send max 1 webhook per second per system
- Platform queues excess requests
- Process them in order

## Best Practices

1. **Enable Signature Verification**: Always use webhook secrets
2. **Monitor Logs**: Regularly check sync_logs for errors
3. **Test Before Production**: Use test webhooks first
4. **Update Field Mappings**: Ensure webhook events trigger correct syncs
5. **Rotate Secrets**: Change secrets monthly
6. **Document Custom Events**: If using custom Jira/4me events, document them

## Webhook Events Reference

### Jira Events

```
jira:issue_updated
- Triggered when: Issue fields change, status changes, assignee changes
- Contains: Issue key, fields, changelog

jira:issue_created
- Triggered when: New issue created
- Contains: Issue key, fields, metadata
```

### 4me Events

```
REQUEST_CREATED
- Triggered when: New request created
- Contains: Request ID, title, description, fields

REQUEST_UPDATED
- Triggered when: Request fields change, status changes
- Contains: Request ID, updated fields, changelog
```

## Related Documentation

- [Field Mapping Guide](./FIELD_MAPPINGS.md)
- [Sync Configuration](./SYNC_CONFIG.md)
- [Installation Guide](./INSTALLATION.md)
