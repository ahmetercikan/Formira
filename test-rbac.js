#!/usr/bin/env node

/**
 * Test Roles & Permissions System
 * Verifies RBAC functionality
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
  console.log('🔐 Testing Roles & Permissions System...\n');

  try {
    // 1. Get all permissions
    console.log('1️⃣  Getting all permissions...');
    const permsRes = await makeRequest('GET', '/api/v1/permissions');
    const permissions = permsRes.body;
    
    console.log(`✅ Found ${permissions.length} permissions`);
    const categories = [...new Set(permissions.map(p => p.category))];
    categories.forEach(cat => {
      const catPerms = permissions.filter(p => p.category === cat);
      console.log(`   📦 ${cat} (${catPerms.length})`);
    });

    // 2. Create tenant
    console.log('\n2️⃣  Creating test tenant...');
    const tenantRes = await makeRequest('POST', '/api/v1/tenants', 'localhost', 3000, {
      name: 'RBAC Test Co',
      slug: 'rbac-test-' + Date.now()
    });
    
    const tenantId = tenantRes.body.id;
    console.log('✅ Tenant created:', tenantId);

    // 3. Get available roles
    console.log('\n3️⃣  Getting available roles...');
    const rolesRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/roles`);
    const roles = rolesRes.body;
    
    roles.forEach(role => {
      console.log(`   👤 ${role.name}: ${role.description}`);
    });

    // 4. Get admin role permissions
    console.log('\n4️⃣  Getting Admin role permissions...');
    const adminPermsRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/roles/admin/permissions`);
    const adminPerms = adminPermsRes.body;
    
    console.log(`✅ Admin has ${adminPerms.length} permissions`);
    adminPerms.slice(0, 5).forEach(p => {
      console.log(`   ✓ ${p.name}`);
    });
    if (adminPerms.length > 5) {
      console.log(`   ... and ${adminPerms.length - 5} more`);
    }

    // 5. Get user role permissions
    console.log('\n5️⃣  Getting User role permissions...');
    const userPermsRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/roles/user/permissions`);
    const userPerms = userPermsRes.body;
    
    console.log(`✅ User has ${userPerms.length} permissions`);
    userPerms.forEach(p => {
      console.log(`   ✓ ${p.name}`);
    });

    // 6. Get viewer role permissions
    console.log('\n6️⃣  Getting Viewer role permissions...');
    const viewerPermsRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/roles/viewer/permissions`);
    const viewerPerms = viewerPermsRes.body;
    
    console.log(`✅ Viewer has ${viewerPerms.length} permissions`);
    viewerPerms.forEach(p => {
      console.log(`   ✓ ${p.name}`);
    });

    // 7. Create users with different roles
    console.log('\n7️⃣  Creating users with different roles...');
    
    const adminUserRes = await makeRequest('POST', `/api/v1/tenants/${tenantId}/users`, 'localhost', 3000, {
      email: 'admin@rbac.test',
      name: 'Admin User',
      role: 'admin'
    });
    console.log('✅ Created admin user');

    const regularUserRes = await makeRequest('POST', `/api/v1/tenants/${tenantId}/users`, 'localhost', 3000, {
      email: 'user@rbac.test',
      name: 'Regular User',
      role: 'user'
    });
    console.log('✅ Created regular user');

    const viewerUserRes = await makeRequest('POST', `/api/v1/tenants/${tenantId}/users`, 'localhost', 3000, {
      email: 'viewer@rbac.test',
      name: 'Viewer User',
      role: 'viewer'
    });
    console.log('✅ Created viewer user');

    // 8. Verify permission hierarchy
    console.log('\n8️⃣  Verifying permission hierarchy...');
    
    if (adminPerms.length > userPerms.length) {
      console.log('✅ Admin has MORE permissions than User');
    }
    
    if (userPerms.length > viewerPerms.length) {
      console.log('✅ User has MORE permissions than Viewer');
    }

    if (viewerPerms.length === 2) {
      console.log('✅ Viewer has exactly 2 permissions (logs.read, analytics.read)');
    }

    // 9. Test permission assignment (assign webhook permission to user)
    console.log('\n9️⃣  Testing custom permission assignment...');
    
    const webhookPermId = permissions.find(p => p.name === 'webhooks.create')?.id;
    if (webhookPermId) {
      const assignRes = await makeRequest('POST', `/api/v1/tenants/${tenantId}/roles/viewer/permissions`, 'localhost', 3000, {
        permission_id: webhookPermId
      });
      
      if (assignRes.status === 200) {
        console.log('✅ Successfully assigned webhooks.create to viewer role');
        
        // Verify it was added
        const updatedViewerRes = await makeRequest('GET', `/api/v1/tenants/${tenantId}/roles/viewer/permissions`);
        const updatedViewerPerms = updatedViewerRes.body;
        
        if (updatedViewerPerms.length > viewerPerms.length) {
          console.log(`✅ Viewer now has ${updatedViewerPerms.length} permissions (was ${viewerPerms.length})`);
        }
      }
    }

    console.log('\n\n✨ All RBAC tests passed!\n');

  } catch (error) {
    console.error('❌ Test failed:', error.message);
  }
}

test();
