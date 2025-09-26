import { Request, Response } from 'express';
import { FileService, MultipartUploadRequest } from '../services/file.service';
import logger from '../utils/logger';

interface AuthenticatedRequest extends Request {
    user?: any;
}

export class FileController {
    private fileService: FileService;

    constructor() {
        this.fileService = new FileService();
    }

  
    generateUploadUrl= async (req: AuthenticatedRequest, res: Response): Promise<void> => {
        try {
            const { fileName, fileSize, contentType, metadata } = req.body;
            if (!fileName || !fileSize || !contentType) {
                res.status(400).json({
                    success: false,
                    error: 'Missing required fields',
                    message: 'fileName, fileSize, and contentType are required'
                });
                return;
            }
            if (fileSize > 100 * 1024 * 1024) {
                res.status(400).json({
                    success: false,
                    error: 'File too large',
                    message: 'File size must be less than 100MB'
                });
                return;
            }
            const allowedTypes = [
                'application/pdf',
                'image/jpeg',
                'image/png',
                'image/gif',
                'text/plain',
                'application/msword',
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                'application/vnd.ms-excel',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            ];
            if (!allowedTypes.includes(contentType)) {
                res.status(400).json({
                    success: false,
                    error: 'File type not allowed',
                    message: `Content type ${contentType} is not supported`,
                    allowedTypes
                });
                return;
            }
            logger.info(`Upload URL request from user: ${req.user?.email} for file: ${fileName} (${fileSize} bytes)`);
            const uploadResponse = await this.fileService.generateUploadUrl(req.user!, {
                fileName,
                fileSize,
                contentType,
                metadata
            });
            res.status(200).json({
                success: true,
                data: uploadResponse,
                message: 'Upload URL generated successfully',
                instructions: {
                    method: 'PUT',
                    url: uploadResponse.uploadUrl,
                    headers: {
                        'Content-Type': contentType,
                        'Content-Length': fileSize.toString()
                    },
                    note: 'Upload the file using HTTP PUT to the provided URL'
                }
            });
        } catch (error: any) {
            logger.error(`Error generating upload URL for user ${req.user?.email}: ${error.message}`, {
                user: req.user?.email,
                fileName: req.body.fileName,
                error: error.message,
                stack: error.stack
            });

            res.status(500).json({
                success: false,
                error: 'Failed to generate upload URL',
                message: error.message
            });
        }
    }

    // Add these methods to your FileController class

initializeMultipartUpload = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const { fileName, fileSize, contentType, partSize, metadata } = req.body;
        
        if (!fileName || !fileSize || !contentType) {
            res.status(400).json({
                success: false,
                error: 'Missing required fields',
                message: 'fileName, fileSize, and contentType are required'
            });
            return;
        }

        if (fileSize < 5 * 1024 * 1024) { // 5MB minimum
            res.status(400).json({
                success: false,
                error: 'File too small for multipart upload',
                message: 'Files smaller than 5MB should use regular upload'
            });
            return;
        }

        if (fileSize > 5 * 1024 * 1024 * 1024) { // 5GB
            res.status(400).json({
                success: false,
                error: 'File too large',
                message: 'File size must be less than 5GB'
            });
            return;
        }

        const allowedTypes = [
            'application/pdf',
            'image/jpeg',
            'image/png',
            'image/gif',
            'text/plain',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'video/mp4',
            'video/avi',
            'application/zip'
        ];

        if (!allowedTypes.includes(contentType)) {
            res.status(400).json({
                success: false,
                error: 'File type not allowed',
                message: `Content type ${contentType} is not supported`,
                allowedTypes
            });
            return;
        }

        logger.info(`Multipart upload initialization request from user: ${req.user?.email} for file: ${fileName} (${fileSize} bytes)`);

        const multipartResponse = await this.fileService.initiateMultipartUpload(req.user!, {
            fileName,
            fileSize,
            contentType,
            partSize,
            metadata
        });

        res.status(200).json({
            success: true,
            data: multipartResponse,
            message: 'Multipart upload initialized successfully',
            instructions: {
                steps: [
                    '1. Upload each part using PUT requests to the provided part URLs',
                    '2. Collect the ETag from each part upload response',
                    '3. Call the complete endpoint with all ETags',
                    '4. Or call abort endpoint if upload fails'
                ],
                note: `Upload ${multipartResponse.totalParts} parts in parallel for best performance`
            }
        });

    } catch (error: any) {
        logger.error(`Error initializing multipart upload for user ${req.user?.email}: ${error.message}`, {
            user: req.user?.email,
            fileName: req.body.fileName,
            error: error.message,
            stack: error.stack
        });

        res.status(500).json({
            success: false,
            error: 'Failed to initialize multipart upload',
            message: error.message
        });
    }
}

completeMultipartUpload = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const { uploadId, fileId,s3Key, parts } = req.body;

        // Validation
        if (!uploadId || !fileId || !parts || !Array.isArray(parts)) {
            res.status(400).json({
                success: false,
                error: 'Missing required fields',
                message: 'uploadId, fileId, and parts array are required'
            });
            return;
        }

        if (parts.length === 0) {
            res.status(400).json({
                success: false,
                error: 'Invalid parts',
                message: 'Parts array cannot be empty'
            });
            return;
        }

        // Validate each part has partNumber and etag
        for (const part of parts) {
            if (!part.partNumber || !part.etag) {
                res.status(400).json({
                    success: false,
                    error: 'Invalid part format',
                    message: 'Each part must have partNumber and etag'
                });
                return;
            }
        }

        logger.info(`Completing multipart upload for user: ${req.user?.email}, uploadId: ${uploadId}, parts: ${parts.length}`);

        const completeResponse = await this.fileService.completeMultipartUpload(req.user!, {
            uploadId,
            fileId,
            s3Key,
            parts
        });

        res.status(200).json({
            success: true,
            data: completeResponse,
            message: 'Multipart upload completed successfully'
        });

    } catch (error: any) {
        logger.error(`Error completing multipart upload for user ${req.user?.email}: ${error.message}`, {
            user: req.user?.email,
            uploadId: req.body.uploadId,
            error: error.message,
            stack: error.stack
        });

        res.status(500).json({
            success: false,
            error: 'Failed to complete multipart upload',
            message: error.message
        });
    }
}

// abortMultipartUpload = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
//     try {
//         const { uploadId, fileId } = req.body;

//         if (!uploadId || !fileId) {
//             res.status(400).json({
//                 success: false,
//                 error: 'Missing required fields',
//                 message: 'uploadId and fileId are required'
//             });
//             return;
//         }

//         logger.info(`Aborting multipart upload for user: ${req.user?.email}, uploadId: ${uploadId}`);

//         await this.fileService.abortMultipartUpload(req.user!, { uploadId, fileId });

//         res.status(200).json({
//             success: true,
//             message: 'Multipart upload aborted successfully'
//         });

//     } catch (error: any) {
//         logger.error(`Error aborting multipart upload for user ${req.user?.email}: ${error.message}`, {
//             user: req.user?.email,
//             uploadId: req.body.uploadId,
//             error: error.message,
//             stack: error.stack
//         });

//         res.status(500).json({
//             success: false,
//             error: 'Failed to abort multipart upload',
//             message: error.message
//         });
//     }
// }

listFiles = async(req:AuthenticatedRequest,res:Response):Promise<void>=>{
    try{

        const {prefix,maxKeys,continuationToken}=req.query;

        const listRequest = {
            prefix: prefix as string | undefined,
            maxKeys: maxKeys ? parseInt(maxKeys as string, 10) : undefined,
            continuationToken: continuationToken as string | undefined
        }
        const result = await this.fileService.listFile(req.user!,listRequest);
        res.status(200).json({
            success:true,
            data:result,
            message:'Files listed successfully'
        });
    }catch(error){
        console.error('Error listing files:', error);
        res.status(500).json({
            success:false,
            error:'Failed to list files',
            message:(error as Error).message
        });
    }
}
}