// routes/money/money.route.js
const express = require('express');
const router = express.Router();
const moneyController = require('../../controllers/money/money.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');

// ============ PUBLIC (no auth) - webhooks ============
router.post('/palmpesa-webhook', moneyController.palmPesaWebhook);
// Snipe hutuma webhook kwa '/api/snippe-webhook' (ndio URL iliyosajiliwa kwenye
// dashboard ya Snippe). '/snipe-webhook' imebaki kwa ushirikiano wa zamani.
router.post('/snippe-webhook', moneyController.snipeWebhook);
router.post('/snipe-webhook', moneyController.snipeWebhook);
router.post('/anypay-webhook', moneyController.anyPayWebhook);
// DaliPay hutuma collection.success / collection.failed (X-Signature HMAC).
router.post('/dalipay-webhook', moneyController.dalipayWebhook);
// TrivaPesa hutuma collection.* events (X-TrivaPesa-Signature HMAC).
router.post('/trivapesa-webhook', moneyController.trivaPesaWebhook);
router.post('/trivapay-webhook', moneyController.trivaPesaWebhook);

// ============ TRIVAPESA RECONCILIATION (admin, kulazimisha sweep) ============
router.post('/trivapesa/reconcile', authenticate, authorize(['ADMIN']), moneyController.trivaPesaReconcile);

// ============ ANYPAY RECONCILIATION (admin, kulazimisha sweep) ============
router.post('/anypay/reconcile', authenticate, authorize(['ADMIN']), moneyController.anyPayReconcile);

// ============ DALIPAY RECONCILIATION (admin, kulazimisha sweep) ============
router.post('/dalipay/reconcile', authenticate, authorize(['ADMIN']), moneyController.dalipayReconcile);

// ============ UNIFIED DEPOSIT (routes to active gateway: PalmPesa/Snipe/AnyPay) ============
router.post('/deposit', authenticate, moneyController.deposit);
router.get('/payment/status/:transactionId', authenticate, moneyController.checkDepositStatus);

// ============ PAYMENT GATEWAY SWITCH (admin) ============
router.get('/deposit/gateway', authenticate, moneyController.getPaymentGateway);
router.post('/deposit/gateway', authenticate, authorize(['ADMIN']), moneyController.setPaymentGateway);

// ============ PROVIDER API KEYS (admin, DB-backed) ============
router.get('/deposit/gateway/keys', authenticate, authorize(['ADMIN']), moneyController.getProviderKeys);
router.put('/deposit/gateway/keys', authenticate, authorize(['ADMIN']), moneyController.updateProviderKeys);
router.post('/deposit/gateway/keys', authenticate, authorize(['ADMIN']), moneyController.updateProviderKeys);

// ============ DEPOSIT (PalmPesa direct - backwards compatible) ============
router.post('/deposit/palmpesa', authenticate, moneyController.depositViaPalmPesa);

// ============ WITHDRAW ============
router.get('/withdraw/activation', authenticate, moneyController.getWithdrawActivationStatus);
router.post('/withdraw', authenticate, moneyController.withdraw);
router.get('/withdraw/my', authenticate, moneyController.getMyWithdrawRequests);

// ============ ADMIN - WITHDRAW REQUESTS ============
router.get('/withdraw/requests', authenticate, authorize(['ADMIN']), moneyController.getAllWithdrawRequests);
router.post('/withdraw/confirm', authenticate, authorize(['ADMIN']), moneyController.confirmWithdraw);
router.post('/withdraw/cancel', authenticate, authorize(['ADMIN']), moneyController.cancelWithdraw);

// ============ BALANCE ============
router.get('/balance', authenticate, moneyController.balance);

module.exports = router;