const express = require('express');
const router = express.Router();
const webhookController = require('../controllers/webhookController');

// Jira webhook endpoint
router.post('/', webhookController.handleJiraWebhook);

// Webhook validation
router.get('/', (req, res) => {
  res.json({ message: 'Jira webhook endpoint is active' });
});

module.exports = router;
