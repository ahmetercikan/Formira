#!/bin/bash
# Jira to Xurrent Integration - Test Script
# Bu script entegrasyonun çalıştığını test eder

set -e

echo "=================================="
echo "Jira to Xurrent Integration Tests"
echo "=================================="
echo ""

API_URL="http://localhost:3000"

# Test 1: Health Check
echo "1. Testing Health Check..."
response=$(curl -s "$API_URL/health")
echo "Response: $response"
echo ""

# Test 2: Webhook endpoint (GET)
echo "2. Testing Webhook Endpoint (GET)..."
response=$(curl -s "$API_URL/api/webhooks/jira")
echo "Response: $response"
echo ""

# Test 3: Create test request
echo "3. Testing Webhook with sample data..."
curl -X POST "$API_URL/api/webhooks/jira" \
  -H "Content-Type: application/json" \
  -d @test-webhook.json \
  -w "\nStatus: %{http_code}\n"
echo ""

echo "=================================="
echo "Tests completed!"
echo "=================================="
echo ""
echo "If you see success responses above, the integration is working!"
