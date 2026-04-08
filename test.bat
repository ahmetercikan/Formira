@echo off
REM Jira to Xurrent Integration - Test Script (Windows)
REM Bu script entegrasyonun çalıştığını test eder

setlocal enabledelayedexpansion

echo ==================================
echo Jira to Xurrent Integration Tests
echo ==================================
echo.

set API_URL=http://localhost:3000

REM Test 1: Health Check
echo 1. Testing Health Check...
curl -s %API_URL%/health
echo.
echo.

REM Test 2: Webhook endpoint (GET)
echo 2. Testing Webhook Endpoint (GET)...
curl -s %API_URL%/api/webhooks/jira
echo.
echo.

REM Test 3: Create test request
echo 3. Testing Webhook with sample data...
curl -X POST %API_URL%/api/webhooks/jira ^
  -H "Content-Type: application/json" ^
  -d @test-webhook.json
echo.
echo.

echo ==================================
echo Tests completed!
echo ==================================
echo.
echo If you see success responses above, the integration is working!

pause
