import express from 'express';
import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import authRoutes from './routes/auth.routes.js';
import customerRoutes from './routes/customer.routes.js';
import marketingRoutes from './routes/marketing.routes.js';
import workflowRoutes from './routes/workflow.routes.js';
import managementRoutes from './routes/management.routes.js';
import ppsRoutes from './routes/pps.routes.js';
import salesContractRoutes from './routes/sales-contract.routes.js';
import erpOrderRoutes from './routes/erp-order.routes.js';
import orderBomRoutes from './routes/order-bom.routes.js';
import wf14Routes from './routes/wf14.routes.js';
import productionOperationsRoutes from './routes/production-operations.routes.js';
import finalPackingRoutes from './routes/final-packing.routes.js';

//import authRoutes from './routes/auth.js';
import merchandiseRoutes from './routes/merchandiseRoutes/merchandiseRoutes.js';
import bomRoutes from './routes/merchandiseRoutes/BOMRoutes.js';
import bomItemRoutes from './routes/merchandiseRoutes/BOMItemRoutes.js';
import owiRoutes from './routes/merchandiseRoutes/owiRoutes.js';
import rackRetentionRoutes from "./routes/productionRoutes/PPSRoutes.js";
import lotRoutes from "./routes/productionRoutes/LOTRoutes.js";
import brokerRoutes from "./routes/productionRoutes/BrokerRoutes.js";
import storeRoutes from "./routes/productionRoutes/WareHouseRoutes.js";
import owiStageRoutes from "./routes/productionRoutes/StageQARoutes.js";

import { errorHandler } from './middleware/error.middleware.js';
import { notFound } from './middleware/notFound.middleware.js';

const app = express();
app.use((req, res, next) => {
  req.correlationId = randomUUID();
  res.setHeader('X-Request-ID', req.correlationId);
  if (process.env.ENABLE_REQUEST_LOGGING === 'true') res.on('finish', () => console.log({ requestId: req.correlationId, method: req.method, status: res.statusCode }));
  next();
});
app.use(helmet());
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:3000', credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization'], exposedHeaders: ['X-Request-ID'] }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.use(cookieParser());
app.get('/health', (_req, res) => res.json({ success: true, message: 'Server is running', timestamp: new Date().toISOString() }));
app.use('/api/auth', authRoutes);
app.use('/api/customers', customerRoutes);
// New routes handle their own role checks before WF-01's narrower router.
app.use('/api/marketing', workflowRoutes);
app.use('/api/marketing', marketingRoutes);
app.use('/api/management', managementRoutes);
app.use('/api/production/pps', ppsRoutes);
app.use('/api/marketing/sales-contracts', salesContractRoutes);
app.use('/api/marketing/erp-orders', erpOrderRoutes);
app.use('/api/production/order-bom', orderBomRoutes);
app.use('/api/production/wf14', wf14Routes);
app.use('/api/production/operations', productionOperationsRoutes);
app.use('/api/production/final-packing', finalPackingRoutes);


// Merchandiser Routes
app.use('/api/merchandise', merchandiseRoutes);
app.use('/api/bom', bomRoutes);
app.use('/api/bom-items', bomItemRoutes);
app.use('/api/owi', owiRoutes);


//Production Routes
app.use("/api/rack-retentions", rackRetentionRoutes);
app.use("/api/lots", lotRoutes);
app.use("/api/brokers", brokerRoutes);
app.use("/api/store", storeRoutes);
app.use("/api/owistages", owiStageRoutes);


app.use(notFound);
app.use(errorHandler);
export default app;
