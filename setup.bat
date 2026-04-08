@echo off
REM Setup script for Jira to 4me Integration (Windows)

echo.
echo 🚀 Jira to 4me Integration Setup
echo ==================================

REM Check Node.js
where node >nul 2>nul
if errorlevel 1 (
    echo ❌ Node.js is not installed or not in PATH
    echo Please install Node.js 18+ from https://nodejs.org/
    pause
    exit /b 1
)

for /f "tokens=*" %%i in ('node --version') do set NODE_VERSION=%%i
echo ✅ Node.js %NODE_VERSION%

REM Copy .env file
if not exist .env (
    echo 📋 Creating .env file from template...
    copy .env.example .env
    echo ⚠️  Please edit .env file with your configurations
    echo.
) else (
    echo ✅ .env file already exists
)

REM Install dependencies
echo 📦 Installing dependencies...
call npm install

if errorlevel 1 (
    echo ❌ Failed to install dependencies
    pause
    exit /b 1
)

echo ✅ Dependencies installed
echo.

REM Create necessary directories
if not exist logs mkdir logs

echo ==================================
echo ✅ Setup completed successfully!
echo.
echo 📖 Next steps:
echo 1. Edit .env file with your Jira and 4me credentials
echo 2. Configure PROJECT_MAPPING in .env
echo 3. Set up Jira webhook pointing to: http://your-server:3000/api/webhooks/jira
echo 4. Run: npm run dev  (development)
echo 5. Or:  npm start    (production)
echo.
echo 🏥 Health check: http://localhost:3000/health
echo ==================================
echo.
pause
