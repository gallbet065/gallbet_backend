// Usage (from GallBet_backend folder):
//   node scripts/send-test-email.js you@example.com
//
// Inajaribu SMTP connection kisha inatuma email ya majaribio.

require('dotenv').config();

const mailService = require('../src/services/mail/mail.service');

const to = process.argv[2];

(async () => {
  console.log('--- GallBet mail test ---');
  console.log('MAIL_HOST      :', process.env.MAIL_HOST || process.env.SMTP_HOST || '(not set)');
  console.log('MAIL_PORT      :', process.env.MAIL_PORT || process.env.SMTP_PORT || '(not set)');
  console.log('MAIL_SECURE    :', process.env.MAIL_SECURE || process.env.SMTP_SECURE || '(not set)');
  console.log('MAIL_USER      :', process.env.MAIL_USER || process.env.SMTP_USER || '(not set)');
  console.log('MAIL_FROM_EMAIL:', process.env.MAIL_FROM_EMAIL || '(not set)');
  console.log('MAIL_FROM_NAME :', process.env.MAIL_FROM_NAME || '(not set)');
  console.log('MAIL_REPLY_TO  :', process.env.MAIL_REPLY_TO || '(not set)');
  console.log('');

  if (!to) {
    console.error('ERROR: Provide a recipient email.');
    console.error('Usage: node scripts/send-test-email.js you@example.com');
    process.exit(1);
  }

  if (!mailService.isConfigured()) {
    console.error('ERROR: SMTP haijawekwa. Jaza MAIL_HOST, MAIL_USER na MAIL_PASS kwenye .env.');
    process.exit(1);
  }

  const verify = await mailService.verifyConnection();
  console.log('SMTP verify    :', verify.ok ? 'OK' : 'FAILED', '-', verify.reason);
  if (!verify.ok) process.exit(1);

  // Tumia template halisi ya ushindi ili uone logo na muonekano kamili.
  const ok = await mailService.sendBetWinEmail({
    to,
    ticketCode: 'TK-TEST1234',
    payout: 25000,
    stake: 1000,
    totalOdds: 3.5,
    balance: 125000,
  });

  console.log('');
  console.log(ok ? 'SUCCESS: Email imetumwa. Angalia inbox/spam.' : 'FAILED: Email haijatumwa. Angalia error juu.');
  process.exit(ok ? 0 : 1);
})();
