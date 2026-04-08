/**
 * Base Adapter Interface
 * All system integration adapters (Jira, 4me, Opet CRM etc.) must extend this class
 */
class BaseAdapter {
    constructor(config) {
        if (this.constructor === BaseAdapter) {
            throw new Error("Cannot instantiate abstract class BaseAdapter");
        }
        this.config = config;
    }

    /**
     * Test connection to the target system
     * @returns {Promise<{success: boolean, message?: string, error?: string}>}
     */
    async testConnection() {
        throw new Error('Method "testConnection()" must be implemented.');
    }

    /**
     * Get a single record from the target system
     * @param {string} id 
     * @returns {Promise<any>}
     */
    async getRecord(id) {
        throw new Error('Method "getRecord(id)" must be implemented.');
    }

    /**
     * Create a new record in the target system
     * @param {Object} data 
     * @returns {Promise<any>} Response or new record ID
     */
    async createRecord(data) {
        throw new Error('Method "createRecord(data)" must be implemented.');
    }

    /**
     * Update an existing record in the target system
     * @param {string} id 
     * @param {Object} updates 
     * @returns {Promise<any>}
     */
    async updateRecord(id, updates) {
        throw new Error('Method "updateRecord(id, updates)" must be implemented.');
    }

    /**
     * Validate webhook signature 
     * @param {string} body 
     * @param {string} signature 
     * @returns {boolean}
     */
    validateSignature(body, signature) {
        throw new Error('Method "validateSignature()" must be implemented.');
    }
}

module.exports = BaseAdapter;
