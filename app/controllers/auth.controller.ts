import { Request, Response } from 'express';
import { authService, LoginRequest, AuthenticatedUser, MfaChallengeResponse } from '../services/auth.service';
import logger from '../utils/logger';
export class AuthController {
    /**
     * Handle user login
     */
    async login(req: Request, res: Response): Promise<void> {
        try {
            const { email, password, mfaCode }: LoginRequest = req.body;

            // Validate required fields
            if (!email || !password) {
                res.status(400).json({
                    success: false,
                    error: 'Email and password are required'
                });
                return;
            }

            logger.info(`Login attempt for user: ${email}`);

            // Attempt login
            const result = await authService.login({ email, password, mfaCode });

            // Check if MFA challenge is required
            if ('challengeName' in result) {
                const mfaResponse = result as MfaChallengeResponse;
                logger.info(`MFA challenge required for user: ${email}`);
                
                res.status(200).json({
                    success: true,
                    requiresMfa: true,
                    challengeName: mfaResponse.challengeName,
                    session: mfaResponse.session,
                    message: 'MFA code required'
                });
                return;
            }

            // Successful authentication
            const user = result as AuthenticatedUser;
            logger.info(`User ${email} logged in successfully with role: ${user.role.role}`);

            // Don't send sensitive data to client
            const responseUser = {
                userId: user.userId,
                email: user.email,
                role: {
                    role: user.role.role,
                    permissions: user.role.permissions
                },
                accessToken: user.accessToken
                // Note: We don't send IAM credentials or refresh token to client
            };

            res.status(200).json({
                success: true,
                user: responseUser,
                message: 'Login successful'
            });

        } catch (error) {
            logger.error(`Login error for ${req.body.email}:`, error);
            
            res.status(401).json({
                success: false,
                error: 'Authentication failed',
                message: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    }

   
    async verifyMfa(req: Request, res: Response): Promise<void> {
        try {
            const { email, password, mfaCode }: LoginRequest = req.body;

            if (!email || !password || !mfaCode) {
                res.status(400).json({
                    success: false,
                    error: 'Email, password, and MFA code are required'
                });
                return;
            }

            logger.info(`MFA verification attempt for user: ${email}`);

            const result = await authService.login({ email, password, mfaCode });

            if ('challengeName' in result) {
                res.status(400).json({
                    success: false,
                    error: 'Invalid MFA code'
                });
                return;
            }

            const user = result as AuthenticatedUser;
            logger.info(`User ${email} MFA verified successfully`);

            const responseUser = {
                userId: user.userId,
                email: user.email,
                role: {
                    role: user.role.role,
                    permissions: user.role.permissions
                },
                accessToken: user.accessToken
            };

            res.status(200).json({
                success: true,
                user: responseUser,
                message: 'MFA verification successful'
            });

        } catch (error) {
            logger.error(`MFA verification error for ${req.body.email}:`, error);
            
            res.status(401).json({
                success: false,
                error: 'MFA verification failed',
                message: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    }

    /**
     * Validate token and get user info
     */
    async validateToken(req: Request, res: Response): Promise<void> {
        try {
            const authHeader = req.headers.authorization;
            
            if (!authHeader || !authHeader.startsWith('Bearer ')) {
                res.status(401).json({
                    success: false,
                    error: 'No valid authorization header'
                });
                return;
            }

            const token = authHeader.split(' ')[1];
            const user = await authService.validateToken(token);

            if (!user) {
                res.status(401).json({
                    success: false,
                    error: 'Invalid or expired token'
                });
                return;
            }

            const responseUser = {
                userId: user.userId,
                email: user.email,
                role: {
                    role: user.role.role,
                    permissions: user.role.permissions
                }
            };

            res.status(200).json({
                success: true,
                user: responseUser,
                message: 'Token is valid'
            });

        } catch (error) {
            logger.error('Token validation error:', error);
            
            res.status(401).json({
                success: false,
                error: 'Token validation failed'
            });
        }
    }

    /**
     * Check user permissions for specific action
     */
    async checkPermission(req: Request, res: Response): Promise<void> {
        try {
            const { action, resource } = req.body;
            const authHeader = req.headers.authorization;

            if (!authHeader || !authHeader.startsWith('Bearer ')) {
                res.status(401).json({
                    success: false,
                    error: 'No valid authorization header'
                });
                return;
            }

            if (!action) {
                res.status(400).json({
                    success: false,
                    error: 'Action is required'
                });
                return;
            }

            const token = authHeader.split(' ')[1];
            const user = await authService.validateToken(token);

            if (!user) {
                res.status(401).json({
                    success: false,
                    error: 'Invalid token'
                });
                return;
            }

            const hasPermission = await authService.validatePermission(user, action, resource);

            res.status(200).json({
                success: true,
                hasPermission,
                action,
                resource,
                userRole: user.role.role
            });

        } catch (error) {
            logger.error('Permission check error:', error);
            
            res.status(500).json({
                success: false,
                error: 'Permission check failed'
            });
        }
    }

    /**
     * Logout user
     */
    async logout(req: Request, res: Response): Promise<void> {
        try {
            const authHeader = req.headers.authorization;
            
            if (!authHeader || !authHeader.startsWith('Bearer ')) {
                res.status(401).json({
                    success: false,
                    error: 'No valid authorization header'
                });
                return;
            }

            const token = authHeader.split(' ')[1];
            await authService.logout(token);

            logger.info('User logged out successfully');

            res.status(200).json({
                success: true,
                message: 'Logout successful'
            });

        } catch (error) {
            logger.error('Logout error:', error);
            
            res.status(500).json({
                success: false,
                error: 'Logout failed'
            });
        }
    }
}

export const authController = new AuthController();