// create-uploader-user.ts
import { 
    CognitoIdentityProviderClient, 
    AdminCreateUserCommand, 
    AdminSetUserPasswordCommand,
    AdminUpdateUserAttributesCommand
} from '@aws-sdk/client-cognito-identity-provider';
import dotenv from 'dotenv';

dotenv.config();

async function createUploaderUser() {
    const client = new CognitoIdentityProviderClient({
        region: process.env.AWS_REGION!,
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!
        }
    });

    const userEmail = 'uploader@example.com';
    const password = 'Password123!';

    try {
        console.log('Creating uploader user...');
        console.log('User Pool ID:', process.env.COGNITO_USER_POOL_ID);
        console.log('Region:', process.env.AWS_REGION);

        // 1. Create user
        try {
            const createUserCommand = new AdminCreateUserCommand({
                UserPoolId: process.env.COGNITO_USER_POOL_ID!,
                Username: userEmail,
                UserAttributes: [
                    {
                        Name: 'email',
                        Value: userEmail
                    },
                    {
                        Name: 'email_verified',
                        Value: 'true'
                    }
                ],
                TemporaryPassword: 'TempPass123!',
                MessageAction: 'SUPPRESS' // Don't send invitation email
            });

            const result = await client.send(createUserCommand);
            console.log('✅ User created:', result.User?.Username);
        } catch (error: any) {
            if (error.name === 'UsernameExistsException') {
                console.log('ℹ️ User already exists, updating...');
            } else {
                console.error('Error creating user:', error.name, error.message);
                throw error;
            }
        }

        // 2. Set permanent password
        const setPasswordCommand = new AdminSetUserPasswordCommand({
            UserPoolId: process.env.COGNITO_USER_POOL_ID!,
            Username: userEmail,
            Password: password,
            Permanent: true
        });

        await client.send(setPasswordCommand);
        console.log('✅ Password set for uploader user');

        // 3. Set role to uploader
        const updateAttributesCommand = new AdminUpdateUserAttributesCommand({
            UserPoolId: process.env.COGNITO_USER_POOL_ID!,
            Username: userEmail,
            UserAttributes: [
                {
                    Name: 'custom:role',
                    Value: 'uploader'
                }
            ]
        });

        await client.send(updateAttributesCommand);
        console.log('✅ Role attribute set to uploader');

        console.log('\n🎉 Uploader user created successfully!');
        console.log('📧 Email:', userEmail);
        console.log('🔑 Password:', password);
        console.log('👤 Role: uploader');
        console.log('🔒 Permissions: s3:PutObject, s3:GetObject, s3:DeleteObject, s3:ListBucket');

        return { email: userEmail, password: password, role: 'uploader' };

    } catch (error: any) {
        console.error('❌ Error creating uploader user:', {
            name: error.name,
            message: error.message,
            code: error.code
        });
        throw error;
    }
}

// Also create admin user for testing
async function createAdminUser() {
    const client = new CognitoIdentityProviderClient({
        region: process.env.AWS_REGION!,
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!
        }
    });

    const userEmail = 'admin@example.com';
    const password = 'AdminPass123!';

    try {
        console.log('\nCreating admin user...');

        // Create user
        try {
            await client.send(new AdminCreateUserCommand({
                UserPoolId: process.env.COGNITO_USER_POOL_ID!,
                Username: userEmail,
                UserAttributes: [
                    { Name: 'email', Value: userEmail },
                    { Name: 'email_verified', Value: 'true' }
                ],
                TemporaryPassword: 'TempPass123!',
                MessageAction: 'SUPPRESS'
            }));
            console.log('✅ Admin user created');
        } catch (error: any) {
            if (error.name === 'UsernameExistsException') {
                console.log('ℹ️ Admin user already exists, updating...');
            } else {
                throw error;
            }
        }

        // Set password
        await client.send(new AdminSetUserPasswordCommand({
            UserPoolId: process.env.COGNITO_USER_POOL_ID!,
            Username: userEmail,
            Password: password,
            Permanent: true
        }));

        // Set role
        await client.send(new AdminUpdateUserAttributesCommand({
            UserPoolId: process.env.COGNITO_USER_POOL_ID!,
            Username: userEmail,
            UserAttributes: [{ Name: 'custom:role', Value: 'admin' }]
        }));

        console.log('✅ Admin user setup complete');
        console.log('📧 Email:', userEmail);
        console.log('🔑 Password:', password);
        console.log('👤 Role: admin');

        return { email: userEmail, password: password, role: 'admin' };

    } catch (error: any) {
        console.error('❌ Error creating admin user:', error.message);
        throw error;
    }
}

// Run both functions
async function createAllUsers() {
    try {
        const uploader = await createUploaderUser();
        const admin = await createAdminUser();

        console.log('\n🎉 All users created successfully!');
        console.log('\n📝 Test Credentials:');
        console.log('─'.repeat(50));
        console.log('Uploader User:');
        console.log(`  Email: ${uploader.email}`);
        console.log(`  Password: ${uploader.password}`);
        console.log(`  Role: ${uploader.role}`);
        console.log('─'.repeat(50));
        console.log('Admin User:');
        console.log(`  Email: ${admin.email}`);
        console.log(`  Password: ${admin.password}`);
        console.log(`  Role: ${admin.role}`);
        console.log('─'.repeat(50));

        console.log('\n✅ You can now test file uploads with these users!');

    } catch (error) {
        console.error('Failed to create users:', error);
        process.exit(1);
    }
}

createAllUsers();