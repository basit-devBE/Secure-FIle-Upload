import { Router } from 'express';
import { authController } from '../controllers/auth.controller'
import logger  from '../utils/logger';

const router = Router();

/**
 * @route POST /auth/login
 * @desc Login user with email/password
 * @body { email: string, password: string, mfaCode?: string }
 */
router.post('/login', authController.login);

/**
 * @route POST /auth/verify-mfa
 * @desc Verify MFA code
 * @body { email: string, password: string, mfaCode: string }
 */
router.post('/verify-mfa', authController.verifyMfa);

/**
 * @route GET /auth/validate
 * @desc Validate access token
 * @header Authorization: Bearer <token>
 */
router.get('/validate', authController.validateToken);

/**
 * @route POST /auth/check-permission
 * @desc Check if user has permission for specific action
 * @header Authorization: Bearer <token>
 * @body { action: string, resource?: string }
 */
router.post('/check-permission', authController.checkPermission);

/**
 * @route POST /auth/logout
 * @desc Logout user
 * @header Authorization: Bearer <token>
 */
router.post('/logout', authController.logout);

/**
 * @route GET /auth/health
 * @desc Health check for auth service
 */
router.get('/health', (req, res) => {
    res.status(200).json({
        success: true,
        service: 'auth',
        status: 'healthy',
        timestamp: new Date().toISOString()
    });
});

export default router;