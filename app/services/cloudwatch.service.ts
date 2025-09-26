import { 
    CloudWatchClient, 
    PutMetricDataCommand, 
    MetricDatum,
    StandardUnit 
} from '@aws-sdk/client-cloudwatch';
import { 
    CloudWatchLogsClient,
    CreateLogGroupCommand,
    CreateLogStreamCommand,
    PutLogEventsCommand,
    DescribeLogGroupsCommand,
    DescribeLogStreamsCommand
} from '@aws-sdk/client-cloudwatch-logs';
import { config } from '../config/aws.config';

export interface UploadMetrics {
    fileId: string;
    fileName: string;
    fileSize: number;
    uploadDuration: number; // milliseconds
    uploadSpeed: number; // bytes per second
    userEmail: string;
    userRole: string;
    uploadType: 'single' | 'multipart';
    partCount?: number;
    success: boolean;
    errorMessage?: string;
}

export interface SystemMetrics {
    cpuUsage?: number;
    memoryUsage?: number;
    activeConnections?: number;
    requestCount?: number;
}

export class CloudWatchService {
    private cloudWatchClient: CloudWatchClient;
    private cloudWatchLogsClient: CloudWatchLogsClient;
    private readonly namespace = 'SecureFileUpload';
    private readonly logGroupName = '/aws/lambda/secure-file-upload';

    constructor() {
        const clientConfig = {
            region: config.aws.region,
            credentials: {
                accessKeyId: config.aws.accessKeyId,
                secretAccessKey: config.aws.secretAccessKey
            }
        };

        this.cloudWatchClient = new CloudWatchClient(clientConfig);
        this.cloudWatchLogsClient = new CloudWatchLogsClient(clientConfig);
        this.initializeLogGroup();
    }

    private async initializeLogGroup(): Promise<void> {
        try {
            // Check if log group exists
            const describeCommand = new DescribeLogGroupsCommand({
                logGroupNamePrefix: this.logGroupName
            });
            
            const response = await this.cloudWatchLogsClient.send(describeCommand);
            const logGroupExists = response.logGroups?.some(
                group => group.logGroupName === this.logGroupName
            );

            if (!logGroupExists) {
                await this.cloudWatchLogsClient.send(new CreateLogGroupCommand({
                    logGroupName: this.logGroupName
                }));
                console.log('✅ Created CloudWatch log group:', this.logGroupName);
            }

        } catch (error) {
            console.error('Error initializing CloudWatch log group:', error);
        }
    }

    /**
     * Track upload performance metrics
     */
    async trackUploadMetrics(metrics: UploadMetrics): Promise<void> {
        try {
            const metricData: MetricDatum[] = [
                {
                    MetricName: 'UploadDuration',
                    Value: metrics.uploadDuration,
                    Unit: StandardUnit.Milliseconds,
                    Dimensions: [
                        { Name: 'UserRole', Value: metrics.userRole },
                        { Name: 'UploadType', Value: metrics.uploadType },
                        { Name: 'Success', Value: metrics.success.toString() }
                    ],
                    Timestamp: new Date()
                },
                {
                    MetricName: 'UploadSpeed',
                    Value: metrics.uploadSpeed,
                    Unit: StandardUnit.Bytes_Second,
                    Dimensions: [
                        { Name: 'UserRole', Value: metrics.userRole },
                        { Name: 'UploadType', Value: metrics.uploadType }
                    ],
                    Timestamp: new Date()
                },
                {
                    MetricName: 'FileSize',
                    Value: metrics.fileSize,
                    Unit: StandardUnit.Bytes,
                    Dimensions: [
                        { Name: 'UserRole', Value: metrics.userRole },
                        { Name: 'UploadType', Value: metrics.uploadType }
                    ],
                    Timestamp: new Date()
                },
                {
                    MetricName: 'UploadCount',
                    Value: 1,
                    Unit: StandardUnit.Count,
                    Dimensions: [
                        { Name: 'UserRole', Value: metrics.userRole },
                        { Name: 'UploadType', Value: metrics.uploadType },
                        { Name: 'Success', Value: metrics.success.toString() }
                    ],
                    Timestamp: new Date()
                }
            ];

            // Add multipart-specific metrics
            if (metrics.uploadType === 'multipart' && metrics.partCount) {
                metricData.push({
                    MetricName: 'MultipartPartCount',
                    Value: metrics.partCount,
                    Unit: StandardUnit.Count,
                    Dimensions: [
                        { Name: 'UserRole', Value: metrics.userRole }
                    ],
                    Timestamp: new Date()
                });
            }

            const command = new PutMetricDataCommand({
                Namespace: this.namespace,
                MetricData: metricData
            });

            await this.cloudWatchClient.send(command);
            console.log('✅ Upload metrics sent to CloudWatch');

        } catch (error) {
            console.error('❌ Error sending upload metrics to CloudWatch:', error);
        }
    }

    /**
     * Track system performance metrics
     */
    async trackSystemMetrics(metrics: SystemMetrics): Promise<void> {
        try {
            const metricData: MetricDatum[] = [];

            if (metrics.cpuUsage !== undefined) {
                metricData.push({
                    MetricName: 'CPUUsage',
                    Value: metrics.cpuUsage,
                    Unit: StandardUnit.Percent,
                    Timestamp: new Date()
                });
            }

            if (metrics.memoryUsage !== undefined) {
                metricData.push({
                    MetricName: 'MemoryUsage',
                    Value: metrics.memoryUsage,
                    Unit: StandardUnit.Percent,
                    Timestamp: new Date()
                });
            }

            if (metrics.activeConnections !== undefined) {
                metricData.push({
                    MetricName: 'ActiveConnections',
                    Value: metrics.activeConnections,
                    Unit: StandardUnit.Count,
                    Timestamp: new Date()
                });
            }

            if (metrics.requestCount !== undefined) {
                metricData.push({
                    MetricName: 'RequestCount',
                    Value: metrics.requestCount,
                    Unit: StandardUnit.Count,
                    Timestamp: new Date()
                });
            }

            if (metricData.length > 0) {
                const command = new PutMetricDataCommand({
                    Namespace: this.namespace,
                    MetricData: metricData
                });

                await this.cloudWatchClient.send(command);
                console.log('✅ System metrics sent to CloudWatch');
            }

        } catch (error) {
            console.error('❌ Error sending system metrics to CloudWatch:', error);
        }
    }

    /**
     * Send structured logs to CloudWatch Logs
     */
    async logEvent(level: 'INFO' | 'WARN' | 'ERROR', message: string, metadata?: any): Promise<void> {
        try {
            const logStreamName = `app-${new Date().toISOString().split('T')[0]}`;
            
            // Ensure log stream exists
            await this.ensureLogStream(logStreamName);

            const logEvent = {
                message: JSON.stringify({
                    timestamp: new Date().toISOString(),
                    level,
                    message,
                    metadata: metadata || {}
                }),
                timestamp: Date.now()
            };

            const command = new PutLogEventsCommand({
                logGroupName: this.logGroupName,
                logStreamName: logStreamName,
                logEvents: [logEvent]
            });

            await this.cloudWatchLogsClient.send(command);

        } catch (error) {
            console.error('❌ Error sending log to CloudWatch:', error);
        }
    }

    private async ensureLogStream(logStreamName: string): Promise<void> {
        try {
            const describeCommand = new DescribeLogStreamsCommand({
                logGroupName: this.logGroupName,
                logStreamNamePrefix: logStreamName
            });
            
            const response = await this.cloudWatchLogsClient.send(describeCommand);
            const streamExists = response.logStreams?.some(
                stream => stream.logStreamName === logStreamName
            );

            if (!streamExists) {
                await this.cloudWatchLogsClient.send(new CreateLogStreamCommand({
                    logGroupName: this.logGroupName,
                    logStreamName: logStreamName
                }));
            }

        } catch (error) {
            if (error.name !== 'ResourceAlreadyExistsException') {
                console.error('Error ensuring log stream:', error);
            }
        }
    }

    /**
     * Track API endpoint performance
     */
    async trackApiMetrics(endpoint: string, method: string, statusCode: number, duration: number, userRole?: string): Promise<void> {
        try {
            const metricData: MetricDatum[] = [
                {
                    MetricName: 'ApiRequestDuration',
                    Value: duration,
                    Unit: StandardUnit.Milliseconds,
                    Dimensions: [
                        { Name: 'Endpoint', Value: endpoint },
                        { Name: 'Method', Value: method },
                        { Name: 'StatusCode', Value: statusCode.toString() }
                    ],
                    Timestamp: new Date()
                },
                {
                    MetricName: 'ApiRequestCount',
                    Value: 1,
                    Unit: StandardUnit.Count,
                    Dimensions: [
                        { Name: 'Endpoint', Value: endpoint },
                        { Name: 'Method', Value: method },
                        { Name: 'StatusCode', Value: statusCode.toString() }
                    ],
                    Timestamp: new Date()
                }
            ];

            if (userRole) {
                metricData.push({
                    MetricName: 'ApiRequestByRole',
                    Value: 1,
                    Unit: StandardUnit.Count,
                    Dimensions: [
                        { Name: 'UserRole', Value: userRole },
                        { Name: 'Endpoint', Value: endpoint }
                    ],
                    Timestamp: new Date()
                });
            }

            const command = new PutMetricDataCommand({
                Namespace: this.namespace,
                MetricData: metricData
            });

            await this.cloudWatchClient.send(command);

        } catch (error) {
            console.error('❌ Error sending API metrics to CloudWatch:', error);
        }
    }
}

export const cloudWatchService = new CloudWatchService();