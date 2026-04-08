/**
 * Encryption Service
 * Handles encryption/decryption of sensitive data (API keys, tokens, secrets)
 */

const crypto = require('crypto');

class EncryptionService {
  // Encryption configuration
  static ALGORITHM = 'aes-256-cbc';
  static ENCODING = 'hex';
  
  // Get encryption key from environment or generate one
  static getEncryptionKey() {
    const key = process.env.ENCRYPTION_KEY;
    
    if (!key) {
      console.warn('⚠️  ENCRYPTION_KEY not set. Using default key (INSECURE FOR PRODUCTION!)');
      // Default key for development - MUST be changed in production
      return crypto.scryptSync('default-insecure-key', 'salt', 32);
    }
    
    // Ensure key is 32 bytes for aes-256
    if (key.length >= 32) {
      return Buffer.from(key.substring(0, 32));
    }
    
    // Generate 32-byte key from provided key
    return crypto.scryptSync(key, 'salt', 32);
  }

  /**
   * Encrypt sensitive data
   * @param {string} plaintext - Data to encrypt
   * @returns {string} - Encrypted data in format: iv:encrypted
   */
  static encrypt(plaintext) {
    if (!plaintext) {
      return null;
    }

    try {
      // Generate random IV (initialization vector)
      const iv = crypto.randomBytes(16);
      const key = this.getEncryptionKey();

      // Create cipher
      const cipher = crypto.createCipheriv(this.ALGORITHM, key, iv);

      // Encrypt
      let encrypted = cipher.update(plaintext, 'utf8', this.ENCODING);
      encrypted += cipher.final(this.ENCODING);

      // Return IV:encrypted (IV needed for decryption)
      return `${iv.toString(this.ENCODING)}:${encrypted}`;
    } catch (error) {
      console.error('Encryption error:', error);
      throw new Error('Encryption failed: ' + error.message);
    }
  }

  /**
   * Decrypt sensitive data
   * @param {string} encryptedData - Encrypted data in format: iv:encrypted
   * @returns {string} - Decrypted plaintext
   */
  static decrypt(encryptedData) {
    if (!encryptedData) {
      return null;
    }

    try {
      // Split IV and encrypted data
      const parts = encryptedData.split(':');
      if (parts.length !== 2) {
        throw new Error('Invalid encrypted data format');
      }

      const iv = Buffer.from(parts[0], this.ENCODING);
      const encrypted = parts[1];
      const key = this.getEncryptionKey();

      // Create decipher
      const decipher = crypto.createDecipheriv(this.ALGORITHM, key, iv);

      // Decrypt
      let decrypted = decipher.update(encrypted, this.ENCODING, 'utf8');
      decrypted += decipher.final('utf8');

      return decrypted;
    } catch (error) {
      console.error('Decryption error:', error);
      throw new Error('Decryption failed: ' + error.message);
    }
  }

  /**
   * Generate a random secure string (for webhook secrets, etc.)
   * @param {number} length - Length in bytes
   * @returns {string} - Hex-encoded random string
   */
  static generateSecret(length = 32) {
    return crypto.randomBytes(length).toString('hex');
  }

  /**
   * Hash data (one-way, for verification)
   * Similar to bcrypt but faster, use for non-password hashes
   */
  static hash(data) {
    return crypto
      .createHash('sha256')
      .update(data)
      .digest('hex');
  }

  /**
   * Verify hash
   */
  static verifyHash(data, hash) {
    return this.hash(data) === hash;
  }
}

module.exports = EncryptionService;
