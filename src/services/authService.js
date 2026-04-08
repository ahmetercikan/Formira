/**
 * Authentication Service
 * Handles login, JWT token generation, and verification
 */

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

// Configuration
const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key-change-in-production';
const JWT_EXPIRY = '24h';

// Default admin password (should be changed in environment)
const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

class AuthService {
  /**
   * Verify admin password
   */
  static async verifyPassword(plainPassword, hashedPassword = null) {
    // If no hashed password provided, use default
    if (!hashedPassword) {
      return plainPassword === DEFAULT_ADMIN_PASSWORD;
    }
    
    try {
      return await bcrypt.compare(plainPassword, hashedPassword);
    } catch (error) {
      console.error('Password verification error:', error);
      return false;
    }
  }

  /**
   * Hash a password (for storing in database)
   */
  static async hashPassword(plainPassword) {
    try {
      const salt = await bcrypt.genSalt(10);
      return await bcrypt.hash(plainPassword, salt);
    } catch (error) {
      console.error('Password hashing error:', error);
      throw error;
    }
  }

  /**
   * Generate JWT token
   */
  static generateToken(userId = 'admin', username = 'admin') {
    try {
      const token = jwt.sign(
        {
          userId,
          username,
          isAdmin: true,
          iat: Math.floor(Date.now() / 1000)
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY }
      );
      return token;
    } catch (error) {
      console.error('Token generation error:', error);
      throw error;
    }
  }

  /**
   * Verify JWT token
   */
  static verifyToken(token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      return decoded;
    } catch (error) {
      console.error('Token verification error:', error);
      return null;
    }
  }

  /**
   * Middleware to check JWT token in request
   */
  static authMiddleware(req, res, next) {
    try {
      // Get token from header, query, or cookie
      let token = req.headers.authorization?.replace('Bearer ', '');
      
      if (!token) {
        token = req.query.token;
      }

      if (!token) {
        // Check for auth cookie
        token = req.cookies?.adminToken;
      }

      if (!token) {
        // Try to get from localStorage via header (for AJAX requests)
        token = req.headers['x-admin-token'];
      }

      if (!token) {
        return res.status(401).json({ 
          error: 'No token provided',
          message: 'Please login first'
        });
      }

      // Verify token
      const decoded = AuthService.verifyToken(token);
      if (!decoded) {
        return res.status(401).json({ 
          error: 'Invalid or expired token',
          message: 'Please login again'
        });
      }

      // Attach user to request
      req.user = decoded;
      next();
    } catch (error) {
      res.status(401).json({ 
        error: error.message,
        message: 'Authentication failed'
      });
    }
  }

  /**
   * Middleware to redirect to login if not authenticated
   * For EJS pages, not API
   */
  static requireAuth(req, res, next) {
    try {
      // Get token from headers, cookies, or query
      let token = req.headers.authorization?.replace('Bearer ', '');
      
      if (!token) {
        token = req.cookies?.adminToken;
      }

      if (!token) {
        token = req.query.token;
      }

      if (!token) {
        return res.redirect('/login');
      }

      // Verify token
      const decoded = AuthService.verifyToken(token);
      if (!decoded) {
        return res.redirect('/login');
      }

      // Attach user to request
      req.user = decoded;
      next();
    } catch (error) {
      res.redirect('/login');
    }
  }
}

module.exports = AuthService;
