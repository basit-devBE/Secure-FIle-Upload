import { Request, Response, NextFunction } from 'express';
import { cloudWatchService } from '../services/cloudwatch.service';
import os from 'os';

interface AuthenticatedRequest extends Request {
    user?: any;
    startTime?: number;
}

export const performanceMiddleware = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    req.startTime = Date.now();
    
    // Track system metrics periodically
    if (Math.random() < 0.1) { // 10% sampling to avoid too many metrics
        const cpuUsage = process.cpuUsage();
        const memUsage = process.memoryUsage();
        
        cloudWatchService.trackSystemMetrics({
            cpuUsage: (cpuUsage.user + cpuUsage.system) / 1000000, // Convert to percentage
            memoryUsage: (memUsage.heapUsed / memUsage.heapTotal) * 100,
            activeConnections: (req.socket as any)?._peername ? 1 : 0
        });
    }

    // Override res.end to capture response time
    const originalEnd = res.end;
    res.end = function(chunk?: any, encoding?: any, cb?: () => void): Response<any, Record<string, any>> {
        const duration = Date.now() - (req.startTime || Date.now());
        const endpoint = req.route?.path || req.path;
        const method = req.method;
        const statusCode = res.statusCode;
        const userRole = req.user?.role?.role;

        // Track API metrics
        cloudWatchService.trackApiMetrics(endpoint, method, statusCode, duration, userRole);

        // Log high latency requests
        if (duration > 5000) { // More than 5 seconds
            cloudWatchService.logEvent('WARN', 'High latency request detected', {
                endpoint,
                method,
                duration,
                statusCode,
                userRole
            });
        }

        // Support all overloads of res.end
        // @ts-ignore
        return originalEnd.apply(this, arguments);
    };

    next();
};