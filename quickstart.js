#!/usr/bin/env node

/**
 * Quick Start Guide for Jira to Xurrent Integration
 * 
 * This script helps you quickly get started with the integration
 */

const fs = require('fs');
const path = require('path');

console.log(`
╔════════════════════════════════════════════════════════════════╗
║         Jira to Xurrent Integration - Quick Start             ║
╚════════════════════════════════════════════════════════════════╝

📋 Checklist - Lütfen aşağıdaki adımları tamamla:

Step 1️⃣  - Jira Kurulumu
  ☐ Jira API Token al (Profile → Security → API tokens)
  ☐ Jira Host URL'sini not et (https://your-company.atlassian.net)
  ☐ Email adresini not et

Step 2️⃣  - Xurrent Kurulumu  
  ☐ Personal Access Token oluştur (My Profile → Personal Access Tokens)
  ☐ Scope'ları seç: people, requests, teams (all)
  ☐ Account ID'ni bul (Settings → Account Overview)
  ☐ Team ID'leri not et (Settings → Teams)

Step 3️⃣  - .env Dosyasını Doldur
  ☐ .env dosyasını aç
  ☐ JIRA_HOST, JIRA_EMAIL, JIRA_API_TOKEN'ı gir
  ☐ XURRENT_API_KEY, XURRENT_ACCOUNT_ID'yi gir
  ☐ PROJECT_MAPPING'i doldur ({"SUP":"14","DEV":"22"})

Step 4️⃣  - Jira Webhook'u Ayarla
  ☐ Jira Admin → System → Webhooks
  ☐ Create webhook: http://your-server:3000/api/webhooks/jira
  ☐ Events: Issue Created, Updated, Deleted seç

Step 5️⃣  - Uygulamayı Test Et
  ☐ npm run dev ile start et
  ☐ Jira'da issue oluştur
  ☐ Xurrent'te otomatik request kontrolü

╔════════════════════════════════════════════════════════════════╗
║                    Quick Commands                              ║
╚════════════════════════════════════════════════════════════════╝

📖 Detaylı Rehber:
  \$ cat SETUP.md

🚀 Uygulamayı Başlat (Development):
  \$ npm run dev

🐳 Docker ile Çalıştır (Production):
  \$ docker-compose up -d

🏥 Health Check:
  \$ curl http://localhost:3000/health

📝 Dosyalar:
  ├── .env                    → Konfigürasyon (doldur!)
  ├── src/
  │   ├── server.js           → Express sunucusu
  │   ├── config.js           → Konfigürasyon
  │   ├── controllers/        → API handlers
  │   ├── routes/             → API routes
  │   └── services/           → Business logic
  ├── README.md               → Proje dokumentasyonu
  ├── SETUP.md                → Kurulum rehberi
  └── package.json            → Bağımlılıklar

╔════════════════════════════════════════════════════════════════╗
║                  Architecture Overview                         ║
╚════════════════════════════════════════════════════════════════╝

┌─────────────────┐
│   Jira Cloud    │
│   (webhook)     │
└────────┬────────┘
         │ POST /api/webhooks/jira
         │ (issue created/updated/deleted)
         ▼
┌─────────────────────────────────────┐
│  Jira to Xurrent Integration (Node) │
│                                     │
│  ┌──────────────────────────────┐  │
│  │ Webhook Controller           │  │
│  │ - Parse Jira event          │  │
│  │ - Validate               │  │
│  │ - Route to service          │  │
│  └──────────────────────────────┘  │
│  ┌──────────────────────────────┐  │
│  │ Jira Service                 │  │
│  │ - Parse issue to standard    │  │
│  │ - Map priority → impact      │  │
│  │ - Map status                 │  │
│  └──────────────────────────────┘  │
│  ┌──────────────────────────────┐  │
│  │ Xurrent Service              │  │
│  │ - Create request             │  │
│  │ - Update request             │  │
│  │ - Find duplicate (sourceID)  │  │
│  └──────────────────────────────┘  │
└─────────────────────────────────────┘
         │ POST /requests
         │ PATCH /requests/:id
         │ POST /requests/:id/archive
         ▼
┌──────────────────┐
│  Xurrent API     │
│  (api.xurrent    │
│   .com/v1)       │
└──────────────────┘

╔════════════════════════════════════════════════════════════════╗
║                  Support & Resources                           ║
╚════════════════════════════════════════════════════════════════╝

📚 Documentation:
  - Xurrent API: https://developer.xurrent.com/v1/requests/
  - Jira Webhooks: https://developer.atlassian.com/cloud/jira/webhooks/

🐛 Debug Logs:
  \$ npm run dev    # Development mode (console logs)

💾 Database:
  No database needed! Uses Jira & Xurrent as data source

🔐 Security:
  - API keys stored in .env (not in git)
  - HTTPS used for all API calls
  - Rate limiting handled by Xurrent

╔════════════════════════════════════════════════════════════════╗
║               Next Steps                                        ║
╚════════════════════════════════════════════════════════════════╝

1. Open SETUP.md for detailed instructions
2. Edit .env with your credentials
3. Run 'npm run dev' to start
4. Create a test issue in Jira
5. Watch the logs for integration

Questions? Check README.md or SETUP.md

Happy integrating! 🚀
`);

// Check if .env exists and has values
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf-8');
  const isEmpty = !envContent.includes('=') || envContent.split('=').length < 10;
  
  if (isEmpty) {
    console.log('WARNING: .env dosyası boş görünüyor. SETUP.md\'yi oku ve doldur!');
  } else {
    console.log('OK: .env dosyası bulundu. npm run dev ile başlayabilirsin!');
  }
}
