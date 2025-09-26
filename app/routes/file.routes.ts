import {Request,Response,NextFunction} from 'express';
import {FileController} from '../controllers/file.controller';
import {authMiddleware,requirePermission} from '../middlewares/auth.middleware';

const fileController = new FileController();
import logger from '../utils/logger';

import { Router } from 'express';
const router = Router();

router.post('/upload-url', 
    authMiddleware,
    requirePermission('s3:PutObject'),
    fileController.generateUploadUrl
);

router.post('/multipart/initiate',
    authMiddleware,
    requirePermission('s3:PutObject'),
    fileController.initializeMultipartUpload
)


router.post('/multipart/complete',
    authMiddleware,
    requirePermission('s3:PutObject'),
    fileController.completeMultipartUpload
)

router.get('/list',
    authMiddleware,
    requirePermission('s3:ListBucket'),
    fileController.listFiles
)
export default router;