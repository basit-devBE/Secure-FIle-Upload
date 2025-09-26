import {S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand,CreateMultipartUploadCommand,UploadPartCommand,CompleteMultipartUploadCommand,AbortMultipartUploadCommand, ListObjectsV2Command} from "@aws-sdk/client-s3";
import {getSignedUrl} from "@aws-sdk/s3-request-presigner";
import {STSClient,AssumeRoleCommand} from '@aws-sdk/client-sts'
import crypto from 'crypto';
import {config} from "../config/aws.config";
import dotenv from 'dotenv'
import { cloudWatchService } from "./cloudwatch.service";

dotenv.config();

let KMS_KEY_ID = process.env.KMS_KEY_ID || '';

if(!KMS_KEY_ID){
    throw new Error('KMS_KEY_ID environment variable is not set');
}
console.log('Using KMS Key ID:', KMS_KEY_ID);
export interface fileUploadRequest{
    fileName : string;
    fileSize : number;
    contentType: string;
    metadata?: Record<string,string>;
}

export interface fileUploadResponse{
    uploadUrl: string;
    fileId: string
    expiresIn: number; 
    s3Key: string;
}

export interface FileInfo {
    fileId: string;
    fileName: string;
    fileSize: number;
    contentType: string;
    uploadedBy: string;
    uploadedAt: Date;
    s3Key: string;
    encryptionStatus: 'encrypted' | 'not_encrypted';
    metadata?: Record<string, string>;
}


export interface MultipartUploadRequest {
    fileName: string;
    fileSize: number;
    contentType: string;
    partSize?: number; // Optional, defaults to 100MB
    metadata?: Record<string, string>;
}

export interface MultipartUploadResponse {
    uploadId: string;
    fileId: string;
    partUrls: Array<{
        partNumber: number;
        uploadUrl: string;
    }>;
    completeUrl: string;
    abortUrl: string;
    expiresIn: number;
    s3Key: string;
    totalParts: number;
}

export interface CompleteMultipartRequest {
    uploadId: string;
    fileId: string;
    s3Key:string;
    parts: Array<{
        partNumber: number;
        etag: string;
    }>;
}

export interface ListFilesRequest {
    prefix?: string;
    maxKeys?: number;
    continuationToken?: string;
}

export interface ListFilesResponse {
    files: Array<{
        key: string;
        fileName: string;
        fileId: string;
        size: number;
        lastModified: Date;
        contentType: string;
        uploadedBy: string;
        userRole: string;
        etag: string;
        storageClass: string;
    }>;
    nextContinuationToken?: string;
    isTruncated: boolean;
    totalCount: number;
}


export class FileService {
    private s3Client: S3Client;
    private stsClient: STSClient;

    constructor(){
        const clientConfig ={
            region: config.s3.region,
            credentials: {
                accessKeyId: config.aws.accessKeyId,
                secretAccessKey: config.aws.secretAccessKey
            },
            maxAttempts: 3,
            retryMode: 'adaptive' as const
        };
        this.s3Client = new S3Client(clientConfig);
        this.stsClient = new STSClient(clientConfig);
    }

    private async assumeUserRole(user:any):Promise<any>{
        try{
            const roleArn = user.role.iamRoleArn;
            const sessionName = `SecureUpload-${user.email.replace('@', '-').replace('.', '-')}-${Date.now()}`;
            
            const assumeRoleCommand = new AssumeRoleCommand({
                RoleArn: roleArn,
                RoleSessionName: sessionName,
                DurationSeconds: 3600,
                // Tags:[
                //     { Key: 'UserEmail', Value: user.email },
                //     { Key: 'UserRole', Value: user.role.role },
                //     {Key: 'Project', Value: 'FileUploadService'}
                // ]
            });

            const assumeRoleResponse = await this.stsClient.send(assumeRoleCommand);
            if(!assumeRoleResponse.Credentials){
                throw new Error('Failed to assume role');
            }
            console.log('Assumed role successfully for user:', user.email);
            return {
                accessKeyId: assumeRoleResponse.Credentials.AccessKeyId!,
                secretAccessKey: assumeRoleResponse.Credentials.SecretAccessKey!,
                sessionToken: assumeRoleResponse.Credentials.SessionToken!,
                expiration: assumeRoleResponse.Credentials.Expiration!
            };

        }catch(error){
            console.error('Error assuming IAM role:', {
                roleArn: user.role.iamRoleArn,
                error: error.message,
                code: error.code
            });
            throw new Error(`Failed to assume role: ${error.message}`);
        }            
    }

    async generateUploadUrl(user:any, uploadRequest: fileUploadRequest):Promise<fileUploadResponse>{
        const startTime = Date.now()
        try{
            const tempCredentials = await this.assumeUserRole(user);

            const temps3Client = new S3Client({
                region: config.s3.region,
                credentials: {
                    accessKeyId: tempCredentials.accessKeyId,
                    secretAccessKey: tempCredentials.secretAccessKey,
                    sessionToken: tempCredentials.sessionToken
                },
                maxAttempts: 3,
                retryMode: 'adaptive' as const,
                requestHandler: {
                    connectionTimeout: 5000,
                    socketTimeout: 120000
                }
            });

            const fileId = crypto.randomUUID();
            const cleanFilleName = uploadRequest.fileName.replace(/[^a-zA-Z0-9.\-_]/g,'_');
            const timestamp = new Date().toISOString().replace(/[:.]/g,'-');
            const s3Key = `uploads/${timestamp}/${fileId}_${cleanFilleName}`;
            
            console.log(`Generated S3 key ${s3Key} for user ${user.email}`);

            const putObjectCommand = new PutObjectCommand({
                Bucket: config.s3.bucketName,
                Key: s3Key,
                ContentType: uploadRequest.contentType,
                ContentLength: uploadRequest.fileSize,
                ServerSideEncryption: 'aws:kms',
                SSEKMSKeyId: KMS_KEY_ID,
                Metadata :{
                    'uploaded-by': user.email,
                    'user-id': user.userId,
                    'file-id': fileId,
                    'upload-date': new Date().toISOString(),
                    'user-role': user.role.role,
                    'original-name': uploadRequest.fileName,
                    'file-size': uploadRequest.fileSize.toString(),
                    'content-type': uploadRequest.contentType,
                    ...uploadRequest.metadata
                },
                Tagging: `UploadedBy=${encodeURIComponent(user.email)}&UserId=${user.userId}&FileId=${fileId}&UserRole=${user.role.role}&UploadDate=${encodeURIComponent(new Date().toISOString())}`
            });

            const uploadUrl = await getSignedUrl(temps3Client, putObjectCommand, { expiresIn: 900 });
            const uploadDuration = Date.now()- startTime
            await cloudWatchService.trackApiMetrics(
                '/files/upload-url',
                'POST',
                200,
                uploadDuration,
                user.role.role
            )

            await cloudWatchService.logEvent('INFO', 'Generated upload URL', {
                fileId,
                fileName: uploadRequest.fileName,
                fileSize: uploadRequest.fileSize.toString(),
                contentType: uploadRequest.contentType,
                userEmail: user.email,
            }

            )

            console.log(`Generated pre-signed upload URL for user ${user.email}, file ${uploadRequest.fileName}`);

            return {
                uploadUrl,
                fileId,
                expiresIn: 900,
                s3Key
            };
        }
        catch(error){
            console.error('Error generating upload URL:', {
                user: user.email,
                fileName: uploadRequest.fileName,
                error: error.message,
                name: error.name,
                code: error.code,
                statusCode: error.$metadata?.httpStatusCode,
                requestId: error.$metadata?.requestId
            });
            await cloudWatchService.trackApiMetrics(
                '/files/upload-url',
                'POST',
                500,
                Date.now() - startTime,
                user.role.role
            )
            await cloudWatchService.logEvent('ERROR', 'Failed to generate upload URL', {
                userEmail: user.email,
                fileName: uploadRequest.fileName,
                errorMessage: error.message,
                errorName: error.name,
                errorCode: error.code,
                statusCode: error.$metadata?.httpStatusCode,
                requestId: error.$metadata?.requestId
            });
            throw new Error(`Failed to generate upload URL: ${error.message}`);
        }
    }
//     async trackUploadCompletion(uploadData: {
//     fileId: string;
//     fileName: string;
//     fileSize: number;
//     userEmail: string;
//     userRole: string;
//     uploadStartTime: number;
//     uploadType: 'single' | 'multipart';
//     partCount?: number;
//     success: boolean;
//     errorMessage?: string;
// }): Promise<void> {
//     const uploadDuration = Date.now() - uploadData.uploadStartTime;
//     const uploadSpeed = uploadData.success ? (uploadData.fileSize / uploadDuration) * 1000 : 0; // bytes per second

//     const metrics: UploadMetrics = {
//         fileId: uploadData.fileId,
//         fileName: uploadData.fileName,
//         fileSize: uploadData.fileSize,
//         uploadDuration,
//         uploadSpeed,
//         userEmail: uploadData.userEmail,
//         userRole: uploadData.userRole,
//         uploadType: uploadData.uploadType,
//         partCount: uploadData.partCount,
//         success: uploadData.success,
//         errorMessage: uploadData.errorMessage
//     };

//     await cloudWatchService.trackUploadMetrics(metrics);
    
//     await cloudWatchService.logEvent(
//         uploadData.success ? 'INFO' : 'ERROR',
//         `Upload ${uploadData.success ? 'completed' : 'failed'}`,
//         {
//             ...metrics,
//             uploadSpeedMBps: (uploadSpeed / 1024 / 1024).toFixed(2)
//         }
//     );
// }


    async initiateMultipartUpload(user:any, uploadRequest: MultipartUploadRequest):Promise<MultipartUploadResponse>{
        try {
        console.log(`Initializing multipart upload for user: ${user.email}`);
        
        const tempCredentials = await this.assumeUserRole(user);
        
        const tempS3Client = new S3Client({
            region: config.s3.region,
            credentials: {
                accessKeyId: tempCredentials.accessKeyId,
                secretAccessKey: tempCredentials.secretAccessKey,
                sessionToken: tempCredentials.sessionToken
            },
            maxAttempts: 3,
            retryMode: 'adaptive' as const,
            requestHandler: {
                connectionTimeout: 30000,
                socketTimeout: 300000
            }
        });

        const fileId = crypto.randomUUID();
        const cleanFileName = uploadRequest.fileName.replace(/[^a-zA-Z0-9.\-_]/g,'_');
        const dateFolder = new Date().toISOString().split('T')[0];
        const s3Key = `uploads/${dateFolder}/${fileId}_${cleanFileName}`;
        
        const userId = user.userId || user.sub || user.email.replace('@', '-').replace('.', '-');

        const createMultipartUploadCommand = new CreateMultipartUploadCommand({
            Bucket: config.s3.bucketName,
            Key: s3Key,
            ContentType: uploadRequest.contentType,
            ServerSideEncryption: 'aws:kms',
            SSEKMSKeyId: KMS_KEY_ID,
            Metadata: {
                'uploaded-by': user.email,
                'user-id': userId,
                'file-id': fileId,
                'upload-date': new Date().toISOString(),
                'user-role': user.role.role,
                'original-name': uploadRequest.fileName,
                'file-size': uploadRequest.fileSize.toString(),
                'content-type': uploadRequest.contentType,
                ...uploadRequest.metadata
            },
            Tagging: `UploadedBy=${encodeURIComponent(user.email)}&UserId=${userId}&FileId=${fileId}&UserRole=${user.role.role}&UploadDate=${encodeURIComponent(new Date().toISOString())}`
        });

        const multipartResponse = await tempS3Client.send(createMultipartUploadCommand);
        const uploadId = multipartResponse.UploadId!;

        const partSize = uploadRequest.partSize || 100 * 1024 * 1024; // Default 100MB
        const totalParts = Math.ceil(uploadRequest.fileSize / partSize);
        
        console.log(`Multipart upload: ${totalParts} parts, ${partSize} bytes per part`);

        const partUrls = [];
        for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
            const uploadPartCommand = new UploadPartCommand({
                Bucket: config.s3.bucketName,
                Key: s3Key,
                PartNumber: partNumber,
                UploadId: uploadId
            });

            const partUrl = await getSignedUrl(tempS3Client, uploadPartCommand, {
                expiresIn: 3600
            });

            partUrls.push({
                partNumber,
                uploadUrl: partUrl
            });
        }

        const completeCommand = new CompleteMultipartUploadCommand({
            Bucket: config.s3.bucketName,
            Key: s3Key,
            UploadId: uploadId,
            MultipartUpload: { Parts: [] } 
        });

        const abortCommand = new AbortMultipartUploadCommand({
            Bucket: config.s3.bucketName,
            Key: s3Key,
            UploadId: uploadId
        });

        const completeUrl = await getSignedUrl(tempS3Client, completeCommand, { expiresIn: 3600 });
        const abortUrl = await getSignedUrl(tempS3Client, abortCommand, { expiresIn: 3600 });

        await cloudWatchService.trackApiMetrics(
            '/files/multipart-upload',
            'POST',
            200,
            Date.now() - Date.now(), 
            user.role.role
        );

        await cloudWatchService.logEvent('INFO', 'Initialized multipart upload', {
            fileId,
            fileName: uploadRequest.fileName,
            fileSize: uploadRequest.fileSize.toString(),
            contentType: uploadRequest.contentType,
            userEmail: user.email,
            partSize: partSize.toString(),
            totalParts: totalParts.toString()
        });
        

        console.log('✅ Multipart upload initialized successfully');

        return {
            uploadId,
            fileId,
            partUrls,
            completeUrl,
            abortUrl,
            expiresIn: 3600,
            s3Key,
            totalParts
        };

    } catch (error: any) {
        console.error(' Error initializing multipart upload:', error);
        
        await cloudWatchService.trackApiMetrics(
            '/files/multipart-upload',
            'POST',
            500,
            Date.now() - Date.now(),
            user.role.role
        );
        await cloudWatchService.logEvent('ERROR', 'Failed to initialize multipart upload', {
            userEmail: user.email,
            fileName: uploadRequest.fileName,
            errorMessage: error.message,
            errorName: error.name,
            errorCode: error.code,
            statusCode: error.$metadata?.httpStatusCode,
            requestId: error.$metadata?.requestId
        });
        throw new Error(`Failed to initialize multipart upload: ${error.message}`);
    }

}


async completeMultipartUpload(user: any, completeRequest: CompleteMultipartRequest): Promise<any> {
    try {
        console.log(`Completing multipart upload: ${completeRequest.uploadId}`);
        
        const tempCredentials = await this.assumeUserRole(user);
        
        const tempS3Client = new S3Client({
            region: config.s3.region,
            credentials: {
                accessKeyId: tempCredentials.accessKeyId,
                secretAccessKey: tempCredentials.secretAccessKey,
                sessionToken: tempCredentials.sessionToken
            }
        });

        
        const completeCommand = new CompleteMultipartUploadCommand({
            Bucket: config.s3.bucketName,
            Key: completeRequest.s3Key, 
            UploadId: completeRequest.uploadId,
            MultipartUpload: {
                Parts: completeRequest.parts.map(part => ({
                    ETag: part.etag,
                    PartNumber: part.partNumber
                }))
            }
        });

        const result = await tempS3Client.send(completeCommand);
        
        console.log('Multipart upload completed successfully');
        return {
            success: true,
            location: result.Location,
            etag: result.ETag,
            fileId: completeRequest.fileId
        };

    } catch (error: any) {
        console.error('Error completing multipart upload:', error);

        throw new Error(`Failed to complete multipart upload: ${error.message}`);
    }
}



async listFile(user:any, lisRequest:ListFilesRequest={}):Promise<ListFilesResponse>{
    try{
        const tempCredentials = await this.assumeUserRole(user);
        const tempS3Client = new S3Client({
            region: config.s3.region,
            credentials:{
                accessKeyId: tempCredentials.accessKeyId,
                secretAccessKey: tempCredentials.secretAccessKey,
                sessionToken: tempCredentials.sessionToken
            }
        });

        const listCommand = new ListObjectsV2Command({
            Bucket: config.s3.bucketName,
            Prefix: lisRequest.prefix || 'uploads/',
            MaxKeys: lisRequest.maxKeys || 100,
            ContinuationToken: lisRequest.continuationToken
        });

        const response = await tempS3Client.send(listCommand);
        const files = (response.Contents || []).map(obj => {
            const keyParts = obj.Key?.split('/') || [];
            const fileName = keyParts[keyParts.length - 1] || '';
            const fileIdMatch = fileName.match(/^([a-f0-9\-]+)_(.+)$/);
            
            return {
                key: obj.Key || '',
                fileName: fileIdMatch ? fileIdMatch[2] : fileName,
                fileId: fileIdMatch ? fileIdMatch[1] : '',
                size: obj.Size || 0,
                lastModified: obj.LastModified || new Date(),
                contentType: obj.StorageClass || 'STANDARD',
                uploadedBy: 'Unknown', 
                userRole: 'Unknown',
                etag: obj.ETag?.replace(/"/g, '') || '',
                storageClass: obj.StorageClass || 'STANDARD'
            };
        });

        console.log(` Listed ${files.length} files for user ${user.email}`);

        return {
            files,
            nextContinuationToken: response.NextContinuationToken,
            isTruncated: response.IsTruncated || false,
            totalCount: files.length
        };

    } catch (error: any) {
        console.error('❌ Error listing files:', error);
        throw new Error(`Failed to list files: ${error.message}`);
    }
}
}