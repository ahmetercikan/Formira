# 🔗 Jira-Xurrent Integration Platform

**Version**: 1.0.0 | **Last Updated**: March 2, 2026

A comprehensive, production-ready integration platform that synchronizes Jira issues with Xurrent requests using webhooks, advanced error recovery, and real-time analytics.

## ✨ Key Features

### 🔄 Bidirectional Synchronization
- Real-time webhook-driven sync from Jira → Xurrent
- Framework ready for Xurrent → Jira reverse sync
- Smart field mapping (priority → impact, status mapping)
- Automatic issue creation and updates

### 🎯 Advanced Sync System
- Batch processing with configurable retries (1-10 attempts)
- Exponential backoff between retries
- 100+ issues per batch
- Detailed error tracking and recovery

### 📊 Comprehensive Dashboard
- **Web-based admin portal** (port 3001)
- Real-time statistics and KPIs
- Manual sync trigger
- Scheduler status monitoring
- Login authentication with bcrypt

### 📈 Advanced Analytics
- 6 interactive Chart.js visualizations
- Success/failure ratio analysis
- Operation type breakdown (create/update/delete)
- Data direction analytics (Jira↔Xurrent)
- 30-day trend analysis
- Hourly distribution heatmap
- Top errors tracking table

### ⚡ Performance Metrics
- Günlük ortalama senkronizasyon süresi trendi
- Saatlik performans karşılaştırması
- İşlem türü performans analizi
- Yön performansı (Jira→Xurrent vs Xurrent→Jira)
- İşlem hızı (issues/saat) metriği
- En sorunlu saatler belirleme

### 🎛️ Bulk Operations
- Sync all issues from a project
- Retry failed syncs by date range
- Sync specific issue keys
- Sync by date range with optional filters
- Real-time progress tracking

### 🔎 Advanced Logging & Filtering
- Full sync operation history
- 5-dimensional filtering:
  - Jira Key search
  - Status filter (success/error/pending)
  - Direction filter (jira→xurrent/xurrent→jira)
  - Event type filter (create/update/delete)
  - Date range selector (24h/7d/30d/90d)
- 25 items per page with pagination
- Color-coded status badges

### 🎨 Native Jira Addon
- **Atlassian Connect** integration
- Issue detail sync status panel
- Manual sync trigger in issue actions
- Admin settings page in Jira
- Webhook-based event handling
- JWT authentication

### 📋 Configuration Management
- 7 core settings (all editable in dashboard):
  - Enable/disable sync
  - Sync interval (minutes)
  - Max retries
  - Retry delay
  - Webhook enablement
  - Bidirectional sync option
  - Log retention days
- Real-time setting updates

### 🔐 Security Features
- Bcrypt password hashing
- Session-based authentication
- JWT validation for Jira addon
- CORS protection
- Input validation
- Error message sanitization

## 🚀 Quick Start

#### Lokal (Development)

```bash
npm run dev
```

Server başlayacak: `http://localhost:3000`

#### Docker ile (Production)

```bash
docker-compose up -d
```

### 4. Jira Webhook'u Ayarla

1. Jira Admin > System > Webhooks
2. Yeni webhook oluştur:
   - **URL:** `http://your-server:3000/api/webhooks/jira`
   - **Events:**
     - Issue Created
     - Issue Updated
     - Issue Deleted
   - **Active:** ✅

## API Endpoints

### Health Check
```bash
GET /health
```

Response:
```json
{
  "status": "OK",
  "timestamp": "2026-03-02T10:30:00.000Z"
}
```

### Jira Webhook
```bash
POST /api/webhooks/jira
```

Jira tarafından otomatik olarak çağrılır.

## Desteklenen Jira Events

- `jira:issue_created` → 4me'de yeni istek oluştur
- `jira:issue_updated` → 4me'de mevcut isteği güncelle
- `jira:issue_deleted` → 4me'de isteği arşivle

## Alan Eşlemesi

| Jira | Xurrent |
|------|-----|
| Summary | Subject |
| Description | Description |
| Priority | Urgency/Impact |
| Status | Status |
| Assignee | Assigned To |
| Reporter | Requested By |
| Due Date | Due At |
| Labels | Notes |

## Proje Eşlemesi Örneği

```env
PROJECT_MAPPING={
  "SUP":"14",
  "DEV":"22",
  "OPS":"33"
}
```

## Sorun Giderme

### Webhook testi
```bash
curl -X POST http://localhost:3000/api/webhooks/jira \
  -H "Content-Type: application/json" \
  -d @test-webhook.json
```

### Logları görüntüle
```bash
# Docker
docker-compose logs -f api

# Lokal
npm run dev
```

### API Authentication
- Jira: Email + API Token
- Xurrent: Personal Access Token (Bearer Token)

## Gelişmiş Yapılandırma

### Request Tracking
Jira issues, Xurrent'te `sourceID` field'ı kullanılarak trek edilir:
- `sourceID`: Jira issue key (e.g., "SUP-123")
- Bu sayede duplicate requests oluşturulmaz ve updates otomatik matching yapılır

### Event Filtering
`src/controllers/webhookController.js` dosyasındaki `supportedEvents` arrayını düzenle.

## Deployment Seçenekleri

- **Docker:** `docker-compose up -d`
- **Heroku:** `git push heroku main`
- **AWS Lambda:** SAM template ile
- **Azure:** App Service
- **Local Server:** PM2 ile process management

## Lisans

MIT

## Destek

Sorular için: [Xurrent Developer Docs](https://developer.xurrent.com/)
