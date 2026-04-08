/**
 * Full Pipeline Test: WebhookProcessor → XurrentAdapter → 4me API
 * Proves multi-tenant architecture works end-to-end
 */

const db = require('./src/services/database');
const WebhookProcessor = require('./src/services/webhookProcessor');

// MoneyPay credentials (from moneypay-jiratome/.env)
const MONEYPAY_CREDS = {
    jira_host: 'https://dgpaysit.atlassian.net',
    jira_email: 'jiraintegration@dgpaysit.com',
    jira_api_token_encrypted: 'DUMMY_TOKEN_PLACEHOLDER_THAT_DOES_NOT_TRIGGER_GITHUB_SECRET_SCANNER',
    xurrent_api_endpoint: 'https://api.dgpays.com',
    xurrent_account_id: 'selfservice-it',
    xurrent_api_key_encrypted: 'MFD2Jv4RdIp4WdA3l3ghRj7iHb3NIoXSmzU3TTbVrWwoWLCzF9xNU7V2LpxBCoTnLmziaefyhnbgdGt1fniXMCzycx29fWNOD6kzs73B5MPQF3us',
    xurrent_service_instance_id: '182'
};

async function runTest() {
    try {
        console.log('──────────────────────────────────────');
        console.log('  FULL PIPELINE TEST');
        console.log('  WebhookProcessor → Adapter → 4me');
        console.log('──────────────────────────────────────\n');

        // Step 0: Init DB
        console.log('💾 Initializing database...');
        await db.initializeDatabase();

        // Step 1: Setup tenant
        console.log('🔍 Setting up MoneyPay tenant...');
        let tenant = await db.dbGet("SELECT * FROM tenants WHERE slug = 'moneypay'");
        if (tenant) {
            await db.updateTenant(tenant.id, MONEYPAY_CREDS);
        } else {
            tenant = await db.createTenant({ name: 'MoneyPay', slug: 'moneypay' });
            await db.updateTenant(tenant.id, MONEYPAY_CREDS);
        }
        tenant = await db.getTenant(tenant.id);
        console.log(`   ✅ Tenant: "${tenant.name}" (${tenant.slug})\n`);

        // Step 2: Mock Jira event
        const uniqueKey = 'MPTEST-' + Math.floor(Math.random() * 10000);
        console.log(`📦 Simulating Jira webhook: ${uniqueKey}`);
        const jiraEvent = {
            webhookEvent: 'jira:issue_created',
            issue: {
                key: uniqueKey,
                fields: {
                    summary: `Multi-Tenant Pipeline Test`,
                    description: 'Bu kayıt tam pipeline testinden oluşturulmuştur.',
                    status: { name: 'To Do' },
                    priority: { name: 'High' }
                }
            }
        };

        // Step 3: Process via full pipeline
        console.log('⚙️  Processing via WebhookProcessor...\n');
        const result = await WebhookProcessor.processJiraWebhook(tenant, jiraEvent);

        console.log('══════════════════════════════════════');
        if (result.processed) {
            console.log('  ✅ FULL PIPELINE TEST PASSED');
            console.log('══════════════════════════════════════');
            console.log(`  4me Record ID : ${result.result.id}`);
            console.log(`  Jira Key      : ${result.result.key}`);
            console.log(`  Synced At     : ${result.result.synced_at}`);
        } else {
            console.log('  ⚠️  Not synced');
            console.log(`  Reason: ${result.reason}`);
        }
        console.log('══════════════════════════════════════\n');
        process.exit(0);

    } catch (e) {
        console.error('\n❌ PIPELINE TEST FAILED:', e.message);
        process.exit(1);
    }
}

runTest();
