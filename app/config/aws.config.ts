import dotenv from 'dotenv';

dotenv.config();

export interface AWSConfig {
    aws: {
        region: string;
        accessKeyId: string;
        secretAccessKey: string;
        accountId: string;
    };
    cognito: {
        region: string;
        userPoolId: string;
        clientId: string;
        clientSecret?: string; // Make this optional
    };
    iam: {
        roles: {
            admin: string;
            uploader: string;
            viewer: string;
        };
        sessionDuration: number;
    };
    s3: {
        bucketName: string;
        region: string;
    };
    kms: {
        keyId: string;
        keyAlias: string;
    };
    cloudwatch: {
        logGroupName: string;
        namespace: string;
        region: string;
    };
}

export const config: AWSConfig = {
    aws: {
        region: process.env.AWS_REGION?.trim() || 'eu-north-1',
        accessKeyId: process.env.AWS_ACCESS_KEY_ID?.trim() || '',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY?.trim() || '',
        accountId: process.env.AWS_ACCOUNT_ID?.trim() || ''
    },
    cognito: {
        region: process.env.AWS_REGION?.trim() || 'eu-north-1',
        userPoolId: process.env.COGNITO_USER_POOL_ID?.trim() || '',
        clientId: process.env.COGNITO_CLIENT_ID?.trim() || '',
        clientSecret: process.env.COGNITO_CLIENT_SECRET?.trim() // Add this
    },
    iam: {
        roles: {
            admin: process.env.ADMIN_ROLE_ARN?.trim() || '',
            uploader: process.env.UPLOADER_ROLE_ARN?.trim() || '',
            viewer: process.env.VIEWER_ROLE_ARN?.trim() || ''
        },
        sessionDuration: 3600 // 1 hour
    },
    s3: {
        bucketName: process.env.S3_BUCKET_NAME?.trim() || '',
        region: process.env.AWS_REGION?.trim() || 'eu-north-1'
    },
    kms: {
        keyId: process.env.KMS_KEY_ID?.trim() || '',
        keyAlias: process.env.KMS_KEY_ALIAS?.trim() || ''
    },
    cloudwatch:{
        logGroupName: process.env.CLOUDWATCH_LOG_GROUP_NAME?.trim() || 'my-app-log-group',
        namespace: process.env.CLOUDWATCH_NAMESPACE?.trim() || 'my-app-namespace',
        region: process.env.AWS_REGION?.trim() || 'eu-north-1'
    }
};

// Validate required config
const requiredFields = [
    config.aws.accessKeyId,
    config.aws.secretAccessKey,
    config.cognito.userPoolId,
    config.cognito.clientId
];

if (requiredFields.some(field => !field)) {
    throw new Error('Missing required AWS configuration. Please check your .env file.');
}