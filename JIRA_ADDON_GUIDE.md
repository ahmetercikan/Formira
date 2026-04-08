# Jira Addon Installation & Configuration Guide

## 📋 Overview

The Jira-Xurrent Integration addon enables seamless synchronization between Jira issues and Xurrent requests. This addon uses Atlassian Connect to integrate natively with Jira Cloud.

## 🚀 Installation Steps

### 1. Deploy to Production Server

The addon needs to be accessible from the internet. Deploy to a server with a public domain (e.g., `integration.example.com`).

```bash
# Build and deploy
npm run build
npm start
```

### 2. Create Atlassian App in Developer Console

1. Go to [Atlassian Developer Console](https://developer.atlassian.com/console/myapps)
2. Click **Create app**
3. Select **Jira Cloud** integration
4. Fill in:
   - **App name**: `Jira-Xurrent Integration`
   - **Description**: `Automatically sync Jira issues with Xurrent requests`
   - **App Type**: `Atlassian Connect`

### 3. Configure App URL

1. In app settings, set **Atlassian Connect URL** to:
   ```
   https://integration.example.com/jira-addon/atlassian-connect.json
   ```

2. Generate and save OAuth credentials:
   - **Client ID**: Keep safe
   - **Client Secret**: Keep safe

### 4. Configure Webhook Signing Secret

1. Set environment variable for addon secret:
   ```env
   JIRA_ADDON_SECRET=your-generated-secret
   JIRA_ADDON_KEY=com.integration.jira-xurrent-sync
   ```

### 5. Install Addon in Jira Cloud

1. Go to your **Jira Cloud instance**
2. Navigate to **Apps > Find new apps** (or **Manage apps**)
3. Search for **Jira-Xurrent Integration**
4. Click **Install**
5. Grant required permissions:
   - Read issue data
   - Write issue updates
   - Read issue comments
   - Create comments

### 6. Verify Installation

After installation, check the admin logs:

```bash
# Check logs
tail -f logs/integration.log

# Look for:
# ✅ Addon installed on: https://your-instance.atlassian.net
# 🔑 Client Key: xxx
```

## 🔧 Configuration

### Installed Instances

The addon automatically tracks installed Jira Cloud instances in the database.

View installed instances:
```bash
npm run admin
# Navigate to: http://localhost:3001/admin/settings
```

### Addon Settings

Access addon settings in Jira:

**Path**: Administration > Apps > Jira-Xurrent Integration

**Available Settings**:

| Setting | Description | Default |
|---------|-------------|---------|
| `Auto Sync` | Automatically sync issues on creation/update | Enabled |
| `Project Keys` | Comma-separated list of projects to sync | All |
| `Sync Direction` | One-way (Jira→Xurrent) or bidirectional | One-way |
| `Update Interval` | Check for updates every N minutes | 5 |

## 📡 Webhook Events

The addon listens to the following Jira events:

### 1. Issue Created
**Event**: `jira:issue_created`  
**Endpoint**: `/api/addon/webhooks/issue-created`  
**Action**: Automatically creates corresponding Xurrent request

```json
{
  "issue": {
    "key": "SUP-123",
    "fields": {
      "summary": "Your issue title",
      "description": "Issue description",
      "priority": { "name": "High" },
      "assignee": { "emailAddress": "user@example.com" }
    }
  }
}
```

### 2. Issue Updated
**Event**: `jira:issue_updated`  
**Endpoint**: `/api/addon/webhooks/issue-updated`  
**Tracked Fields**:
- Status
- Assignee
- Priority
- Summary
- Description

```json
{
  "issue": { "key": "SUP-123" },
  "changelog": {
    "items": [
      {
        "field": "status",
        "fromString": "Open",
        "toString": "In Progress"
      }
    ]
  }
}
```

### 3. Issue Deleted
**Event**: `jira:issue_deleted`  
**Endpoint**: `/api/addon/webhooks/issue-deleted`  
**Action**: Tracks deletion for audit trail

## 🎨 UI Components

### 1. Sync Status Panel

**Location**: Issue detail view (right sidebar)  
**URL**: `/jira/addon/sync-status?issueKey=SUP-123`

Features:
- Shows sync status (Synced/Pending/Error)
- Manual sync trigger button
- Last sync timestamp
- Xurrent request link

### 2. Settings Page

**Location**: **Administration > Apps > Jira-Xurrent Integration**  
**URL**: `/jira/addon/settings`

Features:
- Enable/disable auto-sync
- Configure project filters
- Set sync direction
- View connection status

### 3. Action Button

**Location**: Issue actions menu  
**Text**: "Sync with Xurrent"  
**URL**: `/jira/addon/manual-sync?issueKey=SUP-123`

Action: Manually trigger synchronization of an issue

## 🔄 Lifecycle Events

The addon emits lifecycle events that are captured in the audit log:

| Event | Endpoint | Description |
|-------|----------|-------------|
| Installed | `/api/addon/installed` | Addon first installed |
| Enabled | `/api/addon/enabled` | Addon re-enabled |
| Disabled | `/api/addon/disabled` | Addon temporarily disabled |
| Uninstalled | `/api/addon/uninstalled` | Addon removed |

## 🛡️ Security

### JWT Authentication

All webhook requests from Jira are signed with JWT tokens:

```javascript
// Header
Authorization: JWT <token>

// Token claims
{
  "iss": "com.integration.jira-xurrent-sync",
  "sub": "com.integration.jira-xurrent-sync",
  "iat": 1234567890,
  "exp": 1234568070,
  "qsh": "base64(sha256(...))"
}
```

### Required Permissions

The addon requires these **OAuth scopes**:

- `read:jira-work` - Read issues, comments
- `write:jira-work` - Update issues, create links
- `read:jira-user` - Read user information

## 📊 Monitoring

### View Addon Status

```bash
# Dashboard
http://localhost:3001/admin/dashboard

# Check recent sync logs
http://localhost:3001/admin/logs?direction=jira_to_xurrent
```

### Health Check

```bash
curl https://integration.example.com/health

# Response:
{
  "status": "OK",
  "timestamp": "2026-03-02T10:30:00Z"
}
```

### Check Installed Instances

In database or via admin panel:

```sql
SELECT * FROM sync_logs 
WHERE event_type IN ('install', 'enable', 'disable', 'uninstall')
ORDER BY created_at DESC;
```

## 🐛 Troubleshooting

### Addon Not Appearing in Jira

1. Check URL is publicly accessible
2. Verify `atlassian-connect.json` is served correctly:
   ```bash
   curl https://integration.example.com/jira-addon/atlassian-connect.json
   ```
3. Check authentication credentials

### Webhooks Not Firing

1. Verify addon is enabled in Jira
2. Check installation logs for errors
3. Verify firewall allows inbound Jira requests
4. Test webhook manually:
   ```bash
   curl -X POST http://localhost:3000/api/addon/webhooks/issue-created \
     -H "Content-Type: application/json" \
     -d @test-issue.json
   ```

### Sync Status Shows "Error"

Check the sync logs:
```bash
curl http://localhost:3001/admin/logs?status=error
```

Look for:
- Jira API authentication errors
- Xurrent API connectivity issues
- Data mapping errors

## 🚀 Deployment Checklist

- [ ] Server has public domain (HTTPS)
- [ ] Environment variables configured:
  - [ ] `JIRA_ADDON_SECRET`
  - [ ] `JIRA_ADDON_KEY`
  - [ ] `XURRENT_API_URL`
  - [ ] `XURRENT_API_KEY`
- [ ] Database initialized and migrated
- [ ] Atlassian app created in Developer Console
- [ ] App URL configured in Developer Console
- [ ] Addon installed in Jira Cloud instance
- [ ] Webhooks receiving test events
- [ ] Admin dashboard accessible
- [ ] SSL certificate valid (HTTPS)

## 📚 API Reference

### GET `/api/addon/installed`
Get list of installed Jira instances

**Response**:
```json
{
  "instances": [
    {
      "clientKey": "xxx",
      "baseUrl": "https://instance.atlassian.net",
      "installedAt": "2026-03-02T10:00:00Z"
    }
  ]
}
```

### POST `/api/addon/webhooks/issue-created`
Handle issue creation

**Request**:
```json
{
  "issue": {
    "key": "SUP-123",
    "fields": { ... }
  }
}
```

**Response**:
```json
{
  "success": true,
  "processed": true,
  "syncId": "batch-123"
}
```

### POST `/jira/addon/manual-sync`
Trigger manual sync for an issue

**Request**:
```json
{
  "issueKey": "SUP-123"
}
```

**Response**:
```json
{
  "success": true,
  "message": "Issue SUP-123 added to sync queue"
}
```

## 🤝 Support

For issues or questions:
1. Check logs: `http://localhost:3001/admin/logs`
2. Review this guide
3. Check Jira addon status in Administration > Apps
4. Contact integration support team

---

**Last Updated**: March 2, 2026  
**Addon Version**: 1.0.0  
**Jira Cloud Compatibility**: 2024+
