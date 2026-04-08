/**
 * Custom Application (App/CRM) Adapter
 * Handles communication with external ERPs or CRMs (SOAP/REST).
 * This acts as a template/skeleton for future tenant integrations.
 */
const BaseAdapter = require('./BaseAdapter');

class CustomAppAdapter extends BaseAdapter {
    constructor(config) {
        super(config);
        // config should contain: custom_app_name, custom_app_username, custom_app_password, custom_app_endpoint
        this.appName = config.custom_app_name || 'Custom App';
        this.username = config.custom_app_username;
        this.password = config.custom_app_password;
        this.endpoint = config.custom_app_endpoint || 'https://api.example.com/webhook';
    }

    async testConnection() {
        return { success: true, message: `${this.appName} Adapter initialized successfully` };
    }

    async getRecord(id) {
        throw new Error('Not supported by generic webhook integration');
    }

    async createRecord(data) {
        // This is essentially sending data to Custom App API
        return this._sendRequest(data);
    }

    async updateRecord(id, updates) {
        return this._sendRequest(updates, id);
    }

    validateSignature(body, signature) {
        // Can be handled using standard signature methods depending on app connection type.
        return true;
    }

    /**
     * Helper to send Request to custom app
     */
    async _sendRequest(data, id = null) {
        // Depending on customApp configuration, this could do a REST or SOAP request
        console.log(`Sending Payload to ${this.appName} endpoint: ${this.endpoint}`);
        return { flag: true, message: `Mocked CustomApp response success for ${this.appName}` };
    }

    _escapeXml(unsafe) {
        return unsafe.replace(/[<>&'"]/g, function (c) {
            switch (c) {
                case '<': return '&lt;';
                case '>': return '&gt;';
                case '&': return '&amp;';
                case '\'': return '&apos;';
                case '"': return '&quot;';
            }
        });
    }
}

module.exports = CustomAppAdapter;
