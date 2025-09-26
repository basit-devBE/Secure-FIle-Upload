import { 
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
  GetUserCommand,
  AdminGetUserCommand,
  AuthFlowType,
  ChallengeNameType
} from '@aws-sdk/client-cognito-identity-provider';
import { STSClient, AssumeRoleCommand, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import crypto from 'crypto';
import { config } from '../config/aws.config';

export interface UserRole {
    role: 'admin' | 'uploader' | 'viewer';
    permissions: string[];
    iamRoleArn: string;
}

export interface AuthenticatedUser {
    userId: string;
    email: string;
    role: UserRole;
    accessToken: string;
    refreshToken: string;
    sessionToken?: string;
    iamCredentials?: {
        accessKeyId: string;
        secretAccessKey: string;
        sessionToken: string;
        expiration: Date;
    }
}

export interface LoginRequest {
    email: string;
    password: string;
    mfaCode?: string;
}

export interface MfaChallengeResponse {
    challengeName: string;
    session: string;
    challengeParams: any;
}

export class AuthService {
    private cognitoClient: CognitoIdentityProviderClient;
    private stsClient: STSClient;

    private readonly roleMapping = {
        admin: process.env.ADMIN_ROLE_ARN || `arn:aws:iam::${process.env.AWS_ACCOUNT_ID}:role/SecureUpload-AdminRole`,
        uploader: process.env.UPLOADER_ROLE_ARN || `arn:aws:iam::${process.env.AWS_ACCOUNT_ID}:role/SecureUpload-UploaderRole`,
        viewer: process.env.VIEWER_ROLE_ARN || `arn:aws:iam::${process.env.AWS_ACCOUNT_ID}:role/SecureUpload-ViewerRole`
    };

    private readonly rolePermissions = {
        admin: [
            's3:GetObject',
            's3:PutObject',
            's3:DeleteObject',
            's3:ListBucket',
            's3:GetBucketLocation',
            'iam:ListUsers',
            'iam:CreateUser',
            'iam:DeleteUser',
            'kms:Encrypt',
            'kms:Decrypt',
            'kms:GenerateDataKey',
            'cloudwatch:GetMetricStatistics',
            'logs:CreateLogGroup',
            'logs:CreateLogStream',
            'logs:PutLogEvents'
        ],
        uploader: [
            's3:PutObject',
            's3:GetObject',
            's3:DeleteObject',
            's3:ListBucket',
            'kms:Encrypt',
            'kms:Decrypt',
            'kms:GenerateDataKey'
        ],
        viewer: [
            's3:GetObject',
            's3:ListBucket'
        ]
    };

    constructor() {
        // Configure with proper endpoints and error handling
        const clientConfig = {
            region: config.cognito.region,
            credentials: {
                accessKeyId: config.aws.accessKeyId,
                secretAccessKey: config.aws.secretAccessKey
            },
            maxAttempts: 3,
            retryMode: 'adaptive' as const,
        };

        this.cognitoClient = new CognitoIdentityProviderClient(clientConfig);
        this.stsClient = new STSClient(clientConfig);
    }

    /**
     * Generate SECRET_HASH if client secret exists
     */
    private generateSecretHash(username: string): string | undefined {
        const clientSecret = config.cognito?.clientSecret;
        if (!clientSecret) {
            return undefined;
        }

        const message = username + config.cognito.clientId;
        return crypto
            .createHmac('sha256', clientSecret)
            .update(message)
            .digest('base64');
    }

    async login(loginRequest: LoginRequest): Promise<AuthenticatedUser | MfaChallengeResponse> {
        try {
            console.log('Starting login process for:', loginRequest.email);
            console.log('Using region:', config.cognito.region);
            console.log('Client ID:', config.cognito.clientId);

            const authParameters: any = {
                USERNAME: loginRequest.email,
                PASSWORD: loginRequest.password
            };

            // Add SECRET_HASH if client secret exists
            const secretHash = this.generateSecretHash(loginRequest.email);
            if (secretHash) {
                authParameters.SECRET_HASH = secretHash;
                console.log('Added SECRET_HASH to request');
            }

            const authCommand = new InitiateAuthCommand({
                ClientId: config.cognito.clientId,
                AuthFlow: AuthFlowType.USER_PASSWORD_AUTH,
                AuthParameters: authParameters
            });

            console.log('Sending auth command...');
            const authResponse = await this.cognitoClient.send(authCommand);
            console.log('Auth response received:', authResponse.ChallengeName || 'Success');

            // Handle MFA challenge
            if (authResponse.ChallengeName === ChallengeNameType.SOFTWARE_TOKEN_MFA) {
                if (!loginRequest.mfaCode) {
                    return {
                        challengeName: authResponse.ChallengeName,
                        session: authResponse.Session!,
                        challengeParams: authResponse.ChallengeParameters
                    };
                }

                const challengeResponses: any = {
                    USERNAME: loginRequest.email,
                    SOFTWARE_TOKEN_MFA_CODE: loginRequest.mfaCode
                };

                if (secretHash) {
                    challengeResponses.SECRET_HASH = secretHash;
                }

                const mfaCommand = new RespondToAuthChallengeCommand({
                    ClientId: config.cognito.clientId,
                    ChallengeName: authResponse.ChallengeName,
                    Session: authResponse.Session,
                    ChallengeResponses: challengeResponses
                });

                const mfaResponse = await this.cognitoClient.send(mfaCommand);
                return await this.createAuthenticatedUser(mfaResponse.AuthenticationResult!, loginRequest.email);
            }

            if (authResponse.AuthenticationResult) {
                return await this.createAuthenticatedUser(authResponse.AuthenticationResult, loginRequest.email);
            }

            throw new Error('Authentication failed - no result returned');

        } catch (error: any) {
            console.error('Login error details:', {
                name: error.name,
                message: error.message,
                code: error.code,
                statusCode: error.$metadata?.httpStatusCode,
                requestId: error.$metadata?.requestId
            });

            // Handle specific AWS errors
            if (error.name === 'NotAuthorizedException') {
                throw new Error('Invalid email or password');
            }
            if (error.name === 'UserNotFoundException') {
                throw new Error('User not found');
            }
            if (error.name === 'UserNotConfirmedException') {
                throw new Error('User email not confirmed');
            }
            if (error.name === 'TooManyRequestsException') {
                throw new Error('Too many login attempts. Please try again later');
            }

            throw new Error(`Authentication failed: ${error.message}`);
        }
    }

    private async createAuthenticatedUser(authResult: any, email: string): Promise<AuthenticatedUser> {
        try {
            console.log('Creating authenticated user session...');
            
            const getUserCommand = new GetUserCommand({
                AccessToken: authResult.AccessToken
            });

            const userResponse = await this.cognitoClient.send(getUserCommand);
            console.log('User details retrieved:', userResponse.Username);
            
            const roleAttribute = userResponse.UserAttributes?.find(
                attr => attr.Name === 'custom:role'
            );
            
            const userRole = (roleAttribute?.Value as 'admin' | 'uploader' | 'viewer') || 'viewer';
            console.log('User role:', userRole);
            
            const role: UserRole = {
                role: userRole,
                permissions: this.rolePermissions[userRole],
                iamRoleArn: this.roleMapping[userRole]
            };

            return {
                userId: userResponse.Username!,
                email: email,
                role: role,
                accessToken: authResult.AccessToken,
                refreshToken: authResult.RefreshToken
            };

        } catch (error: any) {
            console.error('Error creating authenticated user:', {
                name: error.name,
                message: error.message,
                statusCode: error.$metadata?.httpStatusCode
            });
            throw new Error(`Failed to create user session: ${error.message}`);
        }
    }

    private async assumeRole(userRole: 'admin' | 'uploader' | 'viewer', email: string) {
        try {
            const roleArn = this.roleMapping[userRole];
            const sessionName = `SecureUpload-${userRole}-${email.replace('@', '-').replace('.', '-')}-${Date.now()}`;

            const assumeRoleCommand = new AssumeRoleCommand({
                RoleArn: roleArn,
                RoleSessionName: sessionName,
                DurationSeconds: config.iam.sessionDuration || 3600,
                Tags: [
                    {
                        Key: 'UserEmail',
                        Value: email
                    },
                    {
                        Key: 'UserRole',
                        Value: userRole
                    }
                ]
            });

            const assumeRoleResponse = await this.stsClient.send(assumeRoleCommand);

            if (!assumeRoleResponse.Credentials) {
                throw new Error('Failed to assume IAM role');
            }

            return {
                accessKeyId: assumeRoleResponse.Credentials.AccessKeyId!,
                secretAccessKey: assumeRoleResponse.Credentials.SecretAccessKey!,
                sessionToken: assumeRoleResponse.Credentials.SessionToken!,
                expiration: assumeRoleResponse.Credentials.Expiration!
            };

        } catch (error: any) {
            console.error('Error assuming IAM role:', error);
            throw new Error(`Failed to assume role ${userRole}: ${error.message}`);
        }
    }

    async validatePermission(user: AuthenticatedUser, action: string, resource?: string): Promise<boolean> {
        try {
            const hasPermission = user.role.permissions.some(permission => {
                if (permission === action) return true;
                
                if (permission.endsWith('*')) {
                    const basePermission = permission.slice(0, -1);
                    return action.startsWith(basePermission);
                }
                
                return false;
            });

            if (!hasPermission) {
                return false;
            }

            if (resource && user.role.role !== 'admin') {
                return await this.validateResourceAccess(user, resource);
            }

            return true;

        } catch (error) {
            console.error('Permission validation error:', error);
            return false;
        }
    }

    private async validateResourceAccess(user: AuthenticatedUser, resource: string): Promise<boolean> {
        if (user.role.role === 'uploader') {
            return resource.includes(user.userId) || resource.includes(user.email);
        }

        return true;
    }

    async validateToken(token: string): Promise<AuthenticatedUser | null> {
        try {
            const getUserCommand = new GetUserCommand({
                AccessToken: token
            });

            const userResponse = await this.cognitoClient.send(getUserCommand);
            
            if (!userResponse.Username) {
                return null;
            }

            const roleAttribute = userResponse.UserAttributes?.find(
                attr => attr.Name === 'custom:role'
            );
            
            const userRole = (roleAttribute?.Value as 'admin' | 'uploader' | 'viewer') || 'viewer';
            
            const role: UserRole = {
                role: userRole,
                permissions: this.rolePermissions[userRole],
                iamRoleArn: this.roleMapping[userRole]
            };

            return {
                userId: userResponse.Username,
                email: userResponse.UserAttributes?.find(attr => attr.Name === 'email')?.Value || '',
                role: role,
                accessToken: token,
                refreshToken: ''
            };

        } catch (error) {
            console.error('Token validation error:', error);
            return null;
        }
    }

    async logout(accessToken: string): Promise<void> {
        try {
            console.log('User logged out successfully');
        } catch (error) {
            console.error('Logout error:', error);
            throw new Error(`Failed to logout: ${error}`);
        }
    }
}

export const authService = new AuthService();