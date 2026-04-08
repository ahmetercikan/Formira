# Phase 2: Advanced Sync System - Implementation Guide

## Overview

Phase 2 introduces advanced synchronization capabilities with error recovery, retry logic, and bidirectional webhook support. The system can now handle complex sync scenarios with automatic error handling and monitoring.

## New Components

### 1. Sync Service (`src/services/syncService.js`)

**Purpose**: Advanced batch synchronization with error recovery

**Key Features**:
- **Batch Processing**: Sync up to 100 issues per batch
- **Retry Logic**: Automatic retry with exponential backoff
- **Error Tracking**: Failed syncs stored for later retry
- **Statistics**: Real-time sync metrics and success rates
- **Jira → Xurrent**: Forward sync from Jira to Xurrent
- **Reverse Sync**: Xurrent → Jira (placeholder for future)

**Usage**:
```javascript
const syncService = require('./services/syncService');

// Manual sync with options
const stats = await syncService.syncJiraToXurrent({
  maxIssues: 100,        // Max issues to process
  maxRetries: 3,         // Retry attempts per issue
  retryDelayMs: 1000     // Delay between retries (ms)
});

// Returns statistics
console.log(stats);
// {
//   total: 50,
//   success: 48,
//   failed: 2,
//   skipped: 0,
//   retried: 5
// }
```

### 2. Xurrent Webhook Routes (`src/routes/xurrentWebhooks.js`)

**Purpose**: Listen for changes from Xurrent and sync back to Jira

**Features**:
- **Bidirectional Sync**: Receive updates from Xurrent
- **Status Mapping**: Convert Xurrent statuses to Jira
- **Impact Mapping**: Convert Xurrent impact to Jira priority
- **Link Verification**: Only sync if linked to Jira issue
- **Event Logging**: Track all incoming events

**Webhook Endpoint**: `POST /api/webhooks/xurrent`

**Xurrent Setup**:
In Xurrent portal:
1. Settings → Webhooks → New Webhook
2. URL: `http://your-server:3000/api/webhooks/xurrent`
3. Events: Select "Request Updated", "Request Completed"
4. Test webhook before saving

**Status Mapping**:
```
Xurrent         → Jira
assigned        → In Progress
in_progress     → In Progress
waiting_*       → In Review
completed       → Done
archived        → Closed
```

**Impact Mapping**:
```
Xurrent         → Jira
low             → Low
medium          → Medium
high            → High
top             → Highest
```

### 3. Xurrent Service (`src/services/xurrentService.js`)

**Purpose**: Core Xurrent API operations

**Available Methods**:
- `createRequest(mappedData)` - Create new request
- `updateRequest(requestId, mappedData)` - Update existing request
- `findBySourceId(sourceId)` - Find by Jira key
- `getRecentRequests(limit)` - Get recent requests for reverse sync
- `getRequest(requestId)` - Get single request

### 4. Scheduler Integration

**Updated**: Scheduler now uses SyncService for advanced processing

**Scheduler Features**:
- Runs configured sync every X minutes
- Respects max_retries setting
- Uses retry_delay_seconds from settings
- Tracks sync statistics
- Prevents concurrent syncs

**Configuration via Dashboard Settings**:
- `sync_enabled`: Enable/disable automatic sync
- `sync_interval_minutes`: How often to sync (1-1440)
- `max_retries`: Retry attempts per issue (0-10)
- `retry_delay_seconds`: Delay between retries (5-300)

## Workflow: Complete Sync Cycle

### 1. Jira Issue Created
```
User creates issue in Jira (SUP-123)
    ↓
Jira sends webhook to /api/webhooks/jira
    ↓
Webhook Controller parses data
    ↓
Maps to Xurrent format
    ↓
Creates request in Xurrent
    ↓
Logs success in database
```

### 2. Scheduled Sync (Every X minutes)
```
Scheduler triggers at configured interval
    ↓
Fetches recent Jira issues (last 60 minutes)
    ↓
For each issue:
    - Map to Xurrent format
    - Check if already exists (by source_id)
    - Create or update in Xurrent
    - Log result
    - Retry on failure (up to max_retries)
    ↓
Generate statistics
```

### 3. Xurrent Update (Bidirectional)
```
User updates request in Xurrent
    ↓
Xurrent sends webhook to /api/webhooks/xurrent
    ↓
Webhook verifies Jira link
    ↓
Maps Xurrent fields to Jira
    ↓
Updates Jira issue (when implemented)
    ↓
Logs bidirectional sync
```

## Error Handling & Recovery

### Automatic Retry Logic
1. **Issue syncs**, Xurrent API times out
2. **Scheduler logs error**, stores in sync_errors table
3. **Waits retry_delay_seconds**
4. **Retries** (up to max_retries times)
5. **If all retries fail**: Logged in errors table, flagged for manual review

### Manual Error Recovery
Dashboard → Logs → Filter by Status: Error
- Review failed syncs
- Check error messages
- Fix configuration issues
- Trigger manual sync to retry

### Error Tracking Database
```sql
-- sync_errors table tracks failed issues
SELECT * FROM sync_errors 
  WHERE jira_key = 'SUP-123'
  AND retry_count < max_retries
```

## Dashboard Enhancements

### Manual Sync Button
- **Location**: Dashboard → "Trigger Sync" button
- **Action**: Runs full batch sync immediately
- **Parameters**: 100 issues, 3 retries, 1s delay
- **Real-time**: Updates logs in real-time

### Sync Statistics
```
Dashboard shows:
- Total syncs (last 7 days)
- Successful syncs ✅
- Failed syncs ❌
- Success rate percentage
- Recent logs (last 10)
```

### Logs View Filters
Filter by:
- **Status**: Success / Error / Pending
- **Direction**: Jira→Xurrent / Xurrent→Jira
- **Jira Key**: Search by issue key
- **Pagination**: 25 items per page

## Testing Sync Processes

### Test 1: Webhook Sync
```bash
# Create issue in Jira
curl -X POST http://jira-instance/rest/api/3/issues \
  -H "Authorization: Basic ..." \
  -d '{"fields":{"summary":"Test","project":{"key":"SUP"}}}'

# Monitor dashboard logs
# Should see new sync log with status: success
```

### Test 2: Scheduled Sync
```bash
# Wait for scheduler interval
# Or trigger manually from dashboard
# Check logs → Should show batch processing

# Verify in Xurrent
# New requests should appear with source_id: jira_SUP-###
```

### Test 3: Error Handling
```bash
# Temporarily break Xurrent API key
# Trigger sync → Should retry 3 times
# Check logs → Should show error with retry count
# Fix API key
# Trigger sync again → Should recover
```

### Test 4: Bidirectional Sync
```bash
# Update request status in Xurrent
# Xurrent sends webhook
# Dashboard shows pending sync
# (Actual sync not yet implemented)
```

## Performance Considerations

### Request Volume
- **Small** (< 10 issues/day): Sync every 60 minutes
- **Medium** (10-100 issues/day): Sync every 15-30 minutes
- **Large** (> 100 issues/day): Custom sync service with pagination

### Retry Strategy
- **Fast Retries**: 3 attempts, 1-second delay (quick failures)
- **Medium Retries**: 5 attempts, 5-second delay (network issues)
- **Slow Retries**: 2 attempts, 30-second delay (API limits)

### Database Performance
```sql
-- Index recommendations for large deployments
CREATE INDEX idx_sync_logs_jira_key ON sync_logs(jira_key);
CREATE INDEX idx_sync_logs_status ON sync_logs(status);
CREATE INDEX idx_sync_logs_created ON sync_logs(created_at DESC);
CREATE INDEX idx_sync_errors_retry ON sync_errors(retry_count);
```

## API Endpoints Added

### Admin Endpoints
```
POST   /api/admin/sync
       Trigger manual sync batch
       Returns: { success: true, batchId: "uuid" }

GET    /api/admin/scheduler-status
       Get scheduler status
       Returns: { running: true, lastRunTime: ..., nextRunTime: ... }
```

### Webhook Endpoints
```
POST   /api/webhooks/jira
       Receive Jira webhook
       Required: Issue created/updated/deleted

POST   /api/webhooks/xurrent
       Receive Xurrent webhook
       Required: Request updated/completed

GET    /api/webhooks/xurrent/health
       Health check for Xurrent integration
```

## Next Steps: Phase 3

**Phase 3** will include:
1. **Analytics Dashboard**: Charts and trend analysis
2. **Advanced Filtering**: Filter by project, team, status
3. **Bulk Operations**: Sync entire project at once
4. **Jira Addon**: Native integration from Jira UI
5. **Performance Monitoring**: Response times and throughput

## Troubleshooting

### Issue: "Sync already in progress"
- **Cause**: Previous sync still running
- **Fix**: Wait for previous sync to complete, or increase `sync_interval_minutes`

### Issue: "Connection refused" errors
- **Cause**: Xurrent API unreachable
- **Fix**: Check `XURRENT_API_KEY` and `XURRENT_ACCOUNT_ID` in .env
- Check firewall/network connectivity

### Issue: "High retry counts"
- **Cause**: API tokens or project mapping incorrect
- **Fix**: Verify credentials, check PROJECT_MAPPING configuration
- Test with curl directly to API endpoints

### Issue: Bidirectional sync not working
- **Cause**: Not enabled or webhook not configured
- **Fix**: Check dashboard settings for `bidirectional_sync = true`
- Configure Xurrent webhook in UI

## Example: Custom Sync Handler

To create custom sync logic, extend the SyncService:

```javascript
const syncService = require('./services/syncService');

// Custom sync with different parameters
async function customSync() {
  const stats = await syncService.syncJiraToXurrent({
    maxIssues: 50,      // Only process 50 at a time
    maxRetries: 5,      // More aggressive retry
    retryDelayMs: 2000  // Longer delay between retries
  });

  console.log(`Synced: ${stats.success}/${stats.total}`);
  
  // Do something with results
  if (stats.failed > 0) {
    // Notify admin about failures
    await notifyAdmin(`${stats.failed} issues failed to sync`);
  }
}

customSync().catch(err => console.error(err));
```

---

**Status**: Phase 2 ✅ Complete and Ready for Testing
