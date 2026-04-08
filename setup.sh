#!/bin/bash
# Setup script for Jira to 4me Integration

echo "🚀 Jira to 4me Integration Setup"
echo "=================================="

# Check Node.js
if ! command -v node &> /dev/null; then
    echo "❌ Node.js not found. Please install Node.js 18+ first."
    exit 1
fi

echo "✅ Node.js $(node --version)"

# Copy .env file
if [ ! -f .env ]; then
    echo "📋 Creating .env file from template..."
    cp .env.example .env
    echo "⚠️  Please edit .env file with your configurations"
else
    echo "✅ .env file already exists"
fi

# Install dependencies
echo "📦 Installing dependencies..."
npm install

if [ $? -eq 0 ]; then
    echo "✅ Dependencies installed"
else
    echo "❌ Failed to install dependencies"
    exit 1
fi

# Create necessary directories
mkdir -p logs

echo ""
echo "=================================="
echo "✅ Setup completed successfully!"
echo ""
echo "📖 Next steps:"
echo "1. Edit .env file with your Jira and 4me credentials"
echo "2. Configure PROJECT_MAPPING in .env"
echo "3. Set up Jira webhook pointing to: http://your-server:3000/api/webhooks/jira"
echo "4. Run: npm run dev  (development)"
echo "5. Or:  npm start    (production)"
echo ""
echo "🏥 Health check: http://localhost:3000/health"
echo "=================================="
