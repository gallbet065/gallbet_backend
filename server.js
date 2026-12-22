// server.js 

require('dotenv').config();

const express = require('express');
const http = require('http'); 
const { Server } = require('socket.io'); 
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const { startMatchCronJob, processMatchesLifecycle } = require('./src/cronJobs/match/matchEngine.cron');
const { startFootballApiSync } = require('./src/services/footballApi/footballApi.service');

const GlobalExceptionsHandler = require('./src/middleware/globalExceptionHandler');
const { sequelize, initModels } = require('./src/models');
const { seedProviderCredentials } = require('./src/config/paymentGateway.config');

// Import routes
const authRoutes = require('./src/routes/auth/auth.routes');
const bookingCodeRoutes = require('./src/routes/bookingCode/bookingCode.routes');
const betRoutes = require('./src/routes/bet/bet.routes');
const moneyRoute = require('./src/routes/money/money.route');
const rewardRoutes = require('./src/routes/reward/dailyReward.routes');
const adminDepositRoutes = require('./src/routes/admin/adminDeposit.routes');
const adminUserRoutes = require('./src/routes/admin/adminUser.routes');
const matchRoute = require('./src/routes/match/match.routes');
const notificationRoutes = require('./src/routes/notification/notification.routes');
const depositRoutes = require('./src/routes/deposit/deposit.routes');
const notificationService = require('./src/services/notification/notification.service');
const fcmService = require('./src/services/fcm/fcm.service');
const moneyService = require('./src/services/money/money.service');
const matchService = require('./src/services/matche/match.service');
const heroRoutes = require('./src/routes/hero/hero.routes');
const systemSettingRoutes = require('./src/routes/settings/systemSetting.routes');
const { verifyAccessToken } = require('./src/utils/jwt');

const app = express();
const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

/* =========================
   GLOBAL MIDDLEWARES
========================= */

app.set('trust proxy', 1);

// Helmet Configuration
app.use(
    helmet({
        crossOriginResourcePolicy: { policy: "cross-origin" },
        crossOriginEmbedderPolicy: false
    })
);

// Dynamic CORS Configuration
const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:5174',
    'http://gallbet.com',
    'http://www.gallbet.com',
    'https://gallbet.com',
    'https://www.gallbet.com',
    process.env.FRONTEND_URL
].filter(Boolean);

// Ruhusu origin yoyote yenye muundo wa IP (mf. http://77.216.150.186 au
// http://77.216.150.186:5173) ili system ifanye kazi bila domain.
const ipOriginPattern = /^https?:\/\/(\d{1,3}\.){3}\d{1,3}(:\d+)?$/;

const corsOptions = {
    origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (
            allowedOrigins.includes(origin)
            || ipOriginPattern.test(origin)
        ) {
            return callback(null, true);
        }
        console.error(`❌ CORS Blocked Origin: ${origin}`);
        // Rudi false (bila Error) ili request isilete 500; browser itazuia tu.
        return callback(null, false);
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'PUT', 'OPTIONS'],
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
};

app.use(cors(corsOptions));
app.use(compression());
app.use(
    express.json({
        limit: '100mb',
        extended: true,
        // Keep the raw body so webhooks (e.g. DaliPay X-Signature HMAC) can be
        // verified against the exact bytes that were sent.
        verify: (req, res, buf) => {
            req.rawBody = buf;
        }
    })
);

/* =========================
   SOCKET.IO CONFIGURATION
========================= */

const io = new Server(server, {
    cors: corsOptions
});

notificationService.initNotificationService(io);
matchService.setSocketServer(io);

// Event listener pale client (Vue/React/Mobile) anapoconnect
io.on('connection', (socket) => {
    console.log(`⚡ New WebSocket Client Connected: ${socket.id}`);

    // Join room `user:<id>` kama token ipo (real-time notifications kwa mteja)
    try {
        const token = socket.handshake.auth?.token;
        if (token) {
            const decoded = verifyAccessToken(token);
            if (decoded && decoded.id) {
                socket.join(`user:${decoded.id}`);
                console.log(`🔔 Joined notifications room: user:${decoded.id}`);
            }
        }
    } catch (err) {
        // si lazima - tuendelee bila room
    }

    socket.on('disconnect', () => {
        console.log(` Client Disconnected: ${socket.id}`);
    });
});

/* =========================
   ROUTES
========================= */

// Health Check
app.get('/health', (req, res) => {
    res.status(200).json({
        status: 'ok',
        timestamp: new Date().toISOString()
    });
});

// Auth & Operational Routes
app.use('/api/auth', authRoutes);
app.use('/api/bet', betRoutes);
app.use('/api/code', bookingCodeRoutes);
app.use('/api/match', matchRoute);
app.use('/api/money', moneyRoute);
app.use('/api/reward', rewardRoutes);
app.use('/api/user', adminUserRoutes);
app.use('/api/admin', adminDepositRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/deposit', depositRoutes);
app.use('/api/hero', heroRoutes);
app.use('/api/settings', systemSettingRoutes);

/* =========================
   GLOBAL ERROR HANDLER (MWISHO)
========================= */
app.use(GlobalExceptionsHandler);

/* =========================
   START SERVER
========================= */
const start = async () => {
    try {
        await sequelize.authenticate();
        console.log(' Database connected successfully');

        await initModels();
        console.log(' Database models synchronized');

        await seedProviderCredentials();
        console.log(' Provider API keys synchronized (DB)');

        await fcmService.initFcm();

        server.listen(PORT, () => {
            console.log(` Server running on port ${PORT}`);

            startMatchCronJob(io);
            console.log(' Match Engine Cron Job & WebSockets initialized successfully');
            startFootballApiSync(io);

            // AnyPay Reconciliation: safety net inayokamilisha deposits
            // ambazo webhook hazijafika / hazijafanana (inapoll check-order-status).
            moneyService.startAnyPayReconciliation();
            console.log(' AnyPay reconciliation cron started');

            // DaliPay Reconciliation: inapoll /collections/{uuid}/status kila
            // dakika ili deposits zilizokamilika zi-credit hata webhook isipofika.
            moneyService.startDalipayReconciliation();
            console.log(' DaliPay reconciliation cron started');

            // TrivaPesa Reconciliation: inapoll /api/v1/transactions/{reference}
            // kila dakika ili deposits zilizokamilika zi-credit hata webhook isipofika.
            moneyService.startTrivaPesaReconciliation();
            console.log(' TrivaPesa reconciliation cron started');
        });

    } catch (error) {
        console.error(' Failed to start server:', error.message);
        process.exit(1);
    }
};

start();