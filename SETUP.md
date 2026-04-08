# 🔧 Jira to Xurrent Entegrasyon Kurulum Rehberi

## Adım 1: Jira API Token'ı Al

1. **Jira'ya Login Yap**
   - https://your-jira-instance.atlassian.net adresine git
   - Sağ üstteki profilini tıkla

2. **API Token Oluştur**
   - "Profile" → "Security" → "API tokens"
   - "Create API token" butonuna tıkla
   - Token'ı kopyala ve güvenli bir yerde sakla
   - Bu token bir daha gösterilmeyecek!

3. **Jira Host URL**
   - Jira instance'ının URL'si: `https://your-company.atlassian.net`

## Adım 2: Xurrent Personal Access Token'ı Al

1. **Xurrent'e Login Yap**
   - https://your-account.xurrent.com adresine git
   - Sağ üstteki avatar'ına tıkla

2. **Personal Access Token Oluştur**
   - "My Profile" → "Personal Access Tokens"
   - "Generate token" butonuna tıkla
   - Scope'lar:
     - **people - All** (kişi bilgisi oku/yaz)
     - **requests - All** (request oluştur/güncelle)
     - **teams - All** (team bilgisi oku)
   - "Generate" tıkla
   - **Token'ı hemen kopyala** (sadece bu kez gösterilir!)

3. **Account ID'nı Bul**
   - Settings → Account Overview
   - "Account" sekmesine bak
   - Account ID'ni not al (örn: "my-account-12345")

## Adım 3: Xurrent Team ID'leri Bul

1. **Team'leri Listele**
   - Settings → Teams
   - Jira'daki her project için Xurrent'te bir team seç

2. **Team ID'leri Kaydet**
   - Örnek mapping:
     ```
     SUP → Team ID: 14 (Support Team)
     DEV → Team ID: 22 (Development Team)
     OPS → Team ID: 33 (Operations Team)
     ```

## Adım 4: .env Dosyasını Doldur

`.env` dosyasını aç ve şu değerleri gir:

```env
# Jira Configuration
JIRA_HOST=https://your-company.atlassian.net
JIRA_EMAIL=your-email@company.com
JIRA_API_TOKEN=ABcDefGhIjKlMnOpQrStUvWxYz  # Jira'dan aldığın token

# Xurrent (4me) Configuration
XURRENT_API_KEY=your_personal_access_token_here  # Xurrent'ten aldığın token
XURRENT_ACCOUNT_ID=my-account-12345  # Account ID

# Server Configuration
PORT=3000
NODE_ENV=development

# Jira Project Key → Xurrent Team ID eşlemesi
PROJECT_MAPPING={"SUP":"14","DEV":"22","OPS":"33"}
```

**⚠️ ÖNEMLİ:** `.env` dosyasını asla git'e commit etme! (`.gitignore` zaten ayarlı)

## Adım 5: Jira Webhook'u Ayarla

1. **Jira Admin Console'a Git**
   - Settings → System → Webhooks

2. **Yeni Webhook Oluştur**
   - "Create a webhook" tıkla
   - **Name:** `Xurrent Integration`
   - **URL:** `http://your-server:3000/api/webhooks/jira`
     - Local test için: `http://localhost:3000/api/webhooks/jira`
     - Production için: `https://your-domain.com/api/webhooks/jira`
   - **Events seç:**
     - ☑ Issue Created
     - ☑ Issue Updated
     - ☑ Issue Deleted
   - "Create" tıkla

3. **Webhook'u Test Et**
   - Bir jira issue oluştur/güncelle
   - Xurrent'te issue otomatik olarak request olarak görünmeli

## Adım 6: Uygulamayı Başlat

### Development Mode

```bash
# İlk kez kurulum
npm install

# Uygulamayı başlat
npm run dev
```

Konsolda şunu görmen gerekir:
```
🚀 Integration server running on port 3000
📡 Webhook endpoint: http://localhost:3000/api/webhooks/jira
🏥 Health check: http://localhost:3000/health
```

### Production Mode (Docker)

```bash
# Docker ile başlat
docker-compose up -d

# Logları görüntüle
docker-compose logs -f api

# Dur
docker-compose down
```

## Adım 7: Test

### Health Check
```bash
curl http://localhost:3000/health
```

Beklenen response:
```json
{
  "status": "OK",
  "timestamp": "2026-03-02T10:30:00.000Z"
}
```

### Webhook Test (elle)

```bash
curl -X POST http://localhost:3000/api/webhooks/jira \
  -H "Content-Type: application/json" \
  -d @test-webhook.json
```

Response:
```json
{
  "status": "success",
  "message": "Issue processed successfully",
  "fourMeId": 12345
}
```

## Sorun Giderme

### ❌ "Missing Jira config"
- ✅ JIRA_HOST, JIRA_EMAIL, JIRA_API_TOKEN var mı kontrol et

### ❌ "Missing Xurrent config"
- ✅ XURRENT_API_KEY, XURRENT_ACCOUNT_ID var mı kontrol et

### ❌ "No project mapping configured"
- ✅ PROJECT_MAPPING env variable'ı kontrol et
- ✅ Jira issue'nuzun project key'i mapping'de var mı?

### ❌ Webhook'dan response 401 Unauthorized
- ✅ XURRENT_API_KEY doğru mu?
- ✅ Token hala geçerli mi? (Token expire olmuş olabilir)

### ❌ Webhook'dan response 403 Forbidden
- ✅ Personal Access Token scope'ları tam mı?
- ✅ Token'ın people, requests, teams permission'ları var mı?

### ❌ Jira'ya "Invalid API token" hatası
- ✅ JIRA_API_TOKEN doğru mu?
- ✅ JIRA_EMAIL doğru email mi?

## Logs

```bash
# Development mode - konsol'da otomatik
npm run dev

# Docker logs
docker-compose logs -f api

# Spesifik bir log ara
docker-compose logs api | grep "error"
```

Loglar şu bilgileri içerir:
- 📨 Jira webhook event'leri
- 📤 Xurrent'e gönderilen istekler
- 🔄 Update işlemleri
- ❌ Hatalar ve uyarılar

## Neleri Eşleştiriebilirim?

Jira → Xurrent mapping örnekleri:

| Jira Field | Xurrent Field | Not |
|-----------|---------------|-----|
| Issue Key | sourceID | Duplicate prevention |
| Summary | subject | Max 255 karakter |
| Description | note | Detaylı açıklama |
| Priority | impact | low/medium/high/top |
| Type | category | incident olarak set |
| Reporter | requested_by | Email adresi |
| Assignee | member | Kiş email adresi |
| Due Date | desired_completion_at | Deadline |

## Desteklenen Jira Events

- ✅ **Issue Created** → Xurrent'te yeni request oluştur
- ✅ **Issue Updated** → Xurrent'te mevcut request'i güncelle  
- ✅ **Issue Deleted** → Xurrent'te request'i arşivle

## Sonraki Adımlar

1. ✅ Dependencies kur: `npm install`
2. ✅ .env dosyasını doldur
3. ✅ Jira webhook'u ayarla
4. ✅ Lokal test et: `npm run dev`
5. ✅ Production'a deploy et

## Kaynaklar

- [Xurrent API Docs](https://developer.xurrent.com/v1/requests/)
- [Jira Webhook Docs](https://developer.atlassian.com/cloud/jira/platform/webhooks/)
- [Bu Proje GitHub](.)

## Sorular?

Herhangi bir sorun olursa logları kontrol et:
```bash
npm run dev
# Webhook tetikle (Jira'da issue oluştur)
# Loggarda hata mesajlarını oku
```

Başarılar! 🚀
