/**
 * Test Login Flow Diagnostics
 * Simulates the browser login process to identify issues
 */

const http = require('http');
const querystring = require('querystring');

const HOST = 'localhost';
const PORT = 3001;

async function makeRequest(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: HOST,
      port: PORT,
      path: path,
      method: method,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data,
          cookies: res.headers['set-cookie'] || []
        });
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function extractCookies(setCookieHeaders) {
  return setCookieHeaders.map(header => {
    const match = header.match(/^([^=]+)=([^;]+)/);
    return match ? { name: match[1], value: match[2] } : null;
  }).filter(Boolean);
}

async function testLoginFlow() {
  console.log('🔍 Testing Login Flow...\n');

  try {
    // Step 1: Login
    console.log('Step 1: POST /api/auth/login with password "admin123"');
    const loginRes = await makeRequest('POST', '/api/auth/login', { password: 'admin123' });
    console.log(`  Status: ${loginRes.statusCode}`);
    console.log(`  Response: ${loginRes.body}`);
    console.log(`  Set-Cookie headers: ${loginRes.cookies.length} found`);
    
    if (loginRes.statusCode !== 200) {
      console.log('  ❌ Login failed!');
      return;
    }

    const loginData = JSON.parse(loginRes.body);
    if (!loginData.token) {
      console.log('  ❌ No token in response!');
      return;
    }

    console.log(`  ✓ Token received: ${loginData.token.substring(0, 30)}...`);

    // Step 2: Extract cookies
    console.log('\nStep 2: Extract cookies from Set-Cookie header');
    const cookies = extractCookies(loginRes.cookies);
    console.log(`  Cookies: ${JSON.stringify(cookies, null, 2)}`);

    // Step 3: Try accessing /tenants without cookie
    console.log('\nStep 3: GET /tenants WITHOUT cookie');
    const noAuthRes = await makeRequest('GET', '/tenants');
    console.log(`  Status: ${noAuthRes.statusCode}`);
    if (noAuthRes.statusCode === 302) {
      console.log(`  ✓ Correctly redirecting to: ${noAuthRes.headers['location']}`);
    } else {
      console.log(`  ❌ Expected 302 redirect, got ${noAuthRes.statusCode}`);
    }

    // Step 4: Try accessing /tenants WITH cookie
    console.log('\nStep 4: GET /tenants WITH adminToken cookie');
    const adminTokenCookie = cookies.find(c => c.name === 'adminToken');
    if (!adminTokenCookie) {
      console.log('  ❌ No adminToken cookie found!');
      return;
    }

    const cookieHeader = `adminToken=${adminTokenCookie.value}`;
    const withAuthRes = await makeRequest('GET', '/tenants', null, { 'Cookie': cookieHeader });
    console.log(`  Status: ${withAuthRes.statusCode}`);
    if (withAuthRes.statusCode === 200) {
      console.log('  ✓ SUCCESS! /tenants page loaded with cookie');
    } else if (withAuthRes.statusCode === 302) {
      console.log(`  ❌ Still redirecting to: ${withAuthRes.headers['location']}`);
      console.log('  Cookie might not be valid or middleware has issue');
    } else {
      console.log(`  ❌ Unexpected status: ${withAuthRes.statusCode}`);
    }

    // Step 5: Try with Authorization header instead
    console.log('\nStep 5: GET /tenants WITH Authorization header');
    const authHeaderRes = await makeRequest('GET', '/tenants', null, { 'Authorization': `Bearer ${loginData.token}` });
    console.log(`  Status: ${authHeaderRes.statusCode}`);
    if (authHeaderRes.statusCode === 200) {
      console.log('  ✓ SUCCESS! /tenants page loads with Authorization header');
      console.log('  → This confirms the token is valid, cookie handling might be the issue');
    }

    console.log('\n📊 Summary:');
    console.log('  - If Step 3 shows 302 redirect: Middleware is working ✓');
    console.log('  - If Step 4 shows 200: Cookie-based auth works ✓');
    console.log('  - If Step 5 shows 200: Token is valid ✓');
    if (withAuthRes.statusCode !== 200 && authHeaderRes.statusCode === 200) {
      console.log('\n⚠️  Issue found: Token is valid but cookie is not being sent/accepted properly');
      console.log('   Check if: 1) Browser is sending cookie with redirect');
      console.log('             2) Cookie domain/path settings');
      console.log('             3) SameSite policy on cookie');
    }

  } catch (error) {
    console.error('❌ Error:', error.message);
  }
}

testLoginFlow();
