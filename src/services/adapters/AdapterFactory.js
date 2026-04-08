/**
 * Adapter Factory
 * Returns the appropriate adapter instance based on the system type
 */
const JiraAdapter = require('./jiraAdapter');
const XurrentAdapter = require('./xurrentAdapter');
const CustomAppAdapter = require('./customAppAdapter');

class AdapterFactory {
    /**
     * Get target system adapter instance
     * @param {string} systemType - 'jira', 'xurrent', 'opet_crm'
     * @param {Object} credentials - The connection settings
     * @returns {BaseAdapter}
     */
    static getAdapter(systemType, credentials) {
        switch (systemType.toLowerCase()) {
            case 'jira':
                return new JiraAdapter(credentials);
            case 'xurrent':
            case '4me':
                return new XurrentAdapter(credentials);
            case 'custom_app':
                return new CustomAppAdapter(credentials);
            default:
                throw new Error(`Unsupported system type: ${systemType}`);
        }
    }
}

module.exports = AdapterFactory;
