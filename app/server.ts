import express from 'express';
import helmet from 'helmet';
import logger from './utils/logger';
import authRoutes from './routes/auth.route'
import fileRoutes from './routes/file.routes'
import {performanceMiddleware} from "./middlewares/cloudwatch.middleware"

const app = express();
const PORT = process.env.PORT || 3000;


app.use(helmet());
app.use(express.json());
app.use(performanceMiddleware)

app.get('/health', (req, res) => {
  res.send('App is Running Successfully!');
});


app.use('/auth', authRoutes);
app.use('/files', fileRoutes)

app.listen(PORT, () => {
  logger.info(`Server is running on http://localhost:${PORT}`);
});