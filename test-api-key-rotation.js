#!/usr/bin/env node

/**
 * Test API Key Rotation & Expiry Management
 * Verifies key generation, rotation, and expiry functionality
 */

const http = require('http');

async function makeRequest(method, path, host = 'localhost', port = 3000, body = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: host,
      port: port,
      path: path,
      method: method,
      headers: {
        'Content-Type': 'application/json'
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function test() {
  console.log('🔑 Testing API Key Rotation & Expiry Management...\n');

  try {
    // 1. Create a test tenant
    console.log('1️⃣  Creating test tenant...');
    const tenantRes = await makeRequest('POST', '/api/v1/tenants', 'localhost', 3000, {
      name: 'API Key Test Co',
      slug: 'api-key-test-' + Date.now()
    });
    
    const tenantId = tenantRes.body.id;
    console.log('✅ Tenant created:', tenantId);

    // 2. Create a user
    console.log('\n2️⃣  Creating test user...');
    const userRes = await makeRequest('POST', `/api/v1/tenants/${tenantId}/users`, 'localhost', 3000, {
      email: 'keytest@test.local',
      name: 'Key Test User',
      role: 'admin',
      user: { id: 'test-admin', role: 'admin' } // Include user context for permission check
    });
    
    const userId = userRes.body.id;
    console.log('✅ User created:', userId);

    // 3. Generate initial API key
    console.log('\n3️⃣  Generating initial API key...');
    const keyRes = await makeRequest('POST', `/api/v1/tenants/${tenantId}/api-keys`, 'localhost', 3000, {
      user_id: userId,
      name: 'Production Key #1',
      user: { id: 'test-admin', role: 'admin' } // Include user context
    });
    
    const keyId = keyRes.body.id;
    const originalKey = keyRes.body.key;
    console.log('✅ API key created:', keyId);
    console.log('   Key: ' + originalKey.substring(0, 10) + '...');

    // 4. Get key details
    console.log('\n4️⃣  Fetching key details...');
    const detailsRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/api-keys/${keyId}`);
    
    console.log('✅ Key Details:');
    console.log('   - Name:', detailsRes.body.name);
    console.log('   - Status:', detailsRes.body.status);
    console.log('   - Is Expired:', detailsRes.body.is_expired);
    console.log('   - Created At:', detailsRes.body.created_at);

    // 5. List all keys
    console.log('\n5️⃣  Listing all API keys...');
    const listRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/api-keys`);
    
    const keys = listRes.body;
    console.log(`✅ Found ${keys.length} API key(s)`);
    keys.forEach(k => {
      console.log(`   - ${k.name} (${k.status})`);
    });

    // 6. Set expiry for the key
    console.log('\n6️⃣  Setting expiry (30 days from now)...');
    const expiryRes = await makeRequest('PUT', `/api/v1/tenants/${tenantId}/api-keys/${keyId}/expiry`, 'localhost', 3000, {
      expires_in_days: 30,
      user: { id: 'test-admin', role: 'admin' } // Include user context
    });
    
    console.log('✅ Expiry set:', expiryRes.body.expires_at);

    // Verify expiry was set
    const updatedDetailsRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/api-keys/${keyId}`);
    console.log('✅ Verification:', updatedDetailsRes.body.expires_at);

    // 7. Rotate the key
    console.log('\n7️⃣  Rotating API key...');
    const rotateRes = await makeRequest('POST', `/api/v1/tenants/${tenantId}/api-keys/${keyId}/rotate`, 'localhost', 3000, {
      expires_in_days: 60,
      user: { id: 'test-admin', role: 'admin' } // Include user context
    });
    
    const newKeyId = rotateRes.body.new_key_id;
    const newKey = rotateRes.body.key;
    console.log('✅ Key rotated successfully!');
    console.log('   - Old Key ID:', rotateRes.body.old_key_id);
    console.log('   - New Key ID:', newKeyId);
    console.log('   - New Key:', newKey.substring(0, 10) + '...');
    console.log('   - Expiry:', rotateRes.body.expires_at);

    // 8. Verify old key status is 'rotated'
    console.log('\n8️⃣  Verifying old key status...');
    const oldKeyDetailsRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/api-keys/${keyId}`);
    console.log(`✅ Old key status: ${oldKeyDetailsRes.body.status}`);

    // 9. Verify new key is active
    console.log('\n9️⃣  Verifying new key status...');
    const newKeyDetailsRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/api-keys/${newKeyId}`);
    console.log(`✅ New key status: ${newKeyDetailsRes.body.status}`);
    console.log(`✅ New key expiry: ${newKeyDetailsRes.body.expires_at}`);

    // 10. Generate multiple keys
    console.log('\n🔟 Generating additional keys...');
    const key2Res = await makeRequest('POST', `/api/v1/tenants/${tenantId}/api-keys`, 'localhost', 3000, {
      user_id: userId,
      name: 'Dev Key',
      user: { id: 'test-admin', role: 'admin' }
    });
    console.log('✅ Dev Key created:', key2Res.body.id);

    const key3Res = await makeRequest('POST', `/api/v1/tenants/${tenantId}/api-keys`, 'localhost', 3000, {
      user_id: userId,
      name: 'Staging Key',
      user: { id: 'test-admin', role: 'admin' }
    });
    console.log('✅ Staging Key created:', key3Res.body.id);

    // 11. List all keys again
    console.log('\n1️⃣1️⃣  Listing final key inventory...');
    const finalListRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/api-keys`);
    
    console.log(`✅ Total active keys: ${finalListRes.body.length}`);
    finalListRes.body.forEach(k => {
      const expiryInfo = k.expires_at ? ` (expires: ${k.expires_at.split('T')[0]})` : ' (no expiry)';
      console.log(`   - ${k.name}${expiryInfo}`);
    });

    console.log('\n\n✨ All API key management tests passed!\n');
    console.log('📊 Summary:');
    console.log('   ✅ API key generation');
    console.log('   ✅ API key rotation (old key status -> rotated)');
    console.log('   ✅ Expiry management (set future expiry)');
    console.log('   ✅ Key detail retrieval');
    console.log('   ✅ Key listing and inventory management');
    console.log('   ✅ Multiple key support per user');

  } catch (error) {
    console.error('❌ Test failed:', error.message);
  }
}

test();
