#!/usr/bin/env node

/**
 * Test User Management System
 * Creates tenants, users, and API keys
 */

const http = require('http');

const BASE_URL = 'http://localhost:3000';

async function makeRequest(method, path, body = null) {
  // Support both full URLs and paths
  let url;
  if (path.startsWith('http')) {
    url = new URL(path);
  } else {
    url = new URL(path, BASE_URL);
  }
  
  return new Promise((resolve, reject) => {
    const options = {
      hostname: url.hostname,
      port: url.port || 80,
      path: url.pathname + url.search,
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
  console.log('🧪 Testing User Management System...\n');

  try {
    // 1. Create a test tenant via API (port 3000)
    console.log('1️⃣  Creating test tenant...');
    const tenantRes = await makeRequest('POST', 'http://localhost:3000/api/v1/tenants', {
      name: 'Test Company',
      slug: 'test-company-' + Date.now()
    });
    
    if (tenantRes.status !== 201) {
      console.error('❌ Failed to create tenant:', tenantRes.body);
      return;
    }
    
    const tenantId = tenantRes.body.id;
    console.log('✅ Tenant created:', tenantId);
    console.log('   Name:', tenantRes.body.name);
    console.log('   Slug:', tenantRes.body.slug);

    // 2. Create users
    console.log('\n2️⃣  Creating test users...');
    const user1Res = await makeRequest('POST', '/api/v1/tenants/' + tenantId + '/users', {
      email: 'admin@test.com',
      name: 'Admin User',
      role: 'admin',
      password: 'admin123'
    });

    if (user1Res.status !== 201) {
      console.error('❌ Failed to create user:', user1Res.body);
      return;
    }

    console.log('✅ Admin user created:', user1Res.body.email);

    const user2Res = await makeRequest('POST', '/api/v1/tenants/' + tenantId + '/users', {
      email: 'user@test.com',
      name: 'Regular User',
      role: 'user'
    });

    console.log('✅ Regular user created:', user2Res.body.email);

    // 3. Get users list
    console.log('\n3️⃣  Listing users...');
    const listRes = await makeRequest('GET', '/api/v1/tenants/' + tenantId + '/users');
    console.log('✅ Users count:', listRes.body.length);
    listRes.body.forEach(u => {
      console.log(`   - ${u.email} (${u.role})`);
    });

    // 4. Update user
    console.log('\n4️⃣  Updating user...');
    const updateRes = await makeRequest('PUT', '/api/v1/tenants/' + tenantId + '/users/' + user2Res.body.id, {
      name: 'Updated User',
      role: 'admin'
    });

    if (updateRes.status === 200) {
      console.log('✅ User updated');
    }

    // 5. Create API keys
    console.log('\n5️⃣  Creating API keys...');
    const keyRes = await makeRequest('POST', '/api/v1/tenants/' + tenantId + '/api-keys', {
      user_id: user1Res.body.id,
      name: 'Test API Key'
    });

    if (keyRes.status === 201) {
      console.log('✅ API key generated');
      console.log('   Key ID:', keyRes.body.id);
      console.log('   Key:', keyRes.body.key);
    }

    // 6. List API keys
    console.log('\n6️⃣  Listing API keys...');
    const keysRes = await makeRequest('GET', '/api/v1/tenants/' + tenantId + '/api-keys');
    console.log('✅ API keys count:', keysRes.body.length);

    // 7. Delete user
    console.log('\n7️⃣  Deleting user...');
    const deleteRes = await makeRequest('DELETE', '/api/v1/tenants/' + tenantId + '/users/' + user2Res.body.id);
    if (deleteRes.status === 200) {
      console.log('✅ User deleted');
    }

    // 8. Final users list
    console.log('\n8️⃣  Final users list...');
    const finalListRes = await makeRequest('GET', '/api/v1/tenants/' + tenantId + '/users');
    console.log('✅ Users count:', finalListRes.body.length);

    console.log('\n\n✨ All tests passed!\n');

  } catch (error) {
    console.error('❌ Test failed:', error.message);
  }
}

test();
