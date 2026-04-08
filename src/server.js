require('dotenv').config();
const express = require('express');
const morgan = require('morgan');
const cors = require('cors');
const webhookRoutes = require('./routes/webhookRoutes');
const xurrentWebhookRoutes = require('./routes/xurrentWebhooks');
const jiraAddonRoutes = require('./routes/jiraAddonRoutes');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(morgan('combined'));
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Webhook routes
app.use('/api/webhooks/jira', webhookRoutes);
app.use('/api/webhooks/xurrent', xurrentWebhookRoutes);

// Jira addon routes
app.use('/api/addon', jiraAddonRoutes);
app.use('/jira/addon', jiraAddonRoutes);

// Error handling
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(500).json({ error: err.message });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.listen(PORT, () => {
  console.log(`🚀 Integration server running on port ${PORT}`);
  console.log(`📡 Webhook endpoint: http://localhost:${PORT}/api/webhooks/jira`);
  console.log(`🎛️  Jira addon endpoint: http://localhost:${PORT}/api/addon`);
  console.log(`🏥 Health check: http://
    :${PORT}/health`);
});
