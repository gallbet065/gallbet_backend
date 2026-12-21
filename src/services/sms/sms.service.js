// src/services/sms/sms.service.js
//
// Optional SMS sender (Beem Africa). It is completely dormant unless the
// following environment variables are set:
//   BEEM_API_KEY, BEEM_SECRET_KEY, BEEM_SENDER_ID
//
// If your provider is different (NextSMS, Africa's Talking, etc.) only this
// file needs to change - settlement calls sendBetWinSms().

const axios = require('axios');

const BEEM_ENDPOINT = process.env.BEEM_ENDPOINT || 'https://apisms.beem.africa/v1/send';

function isConfigured() {
  return Boolean(
    process.env.BEEM_API_KEY &&
    process.env.BEEM_SECRET_KEY &&
    process.env.BEEM_SENDER_ID
  );
}

// Beem wants 255XXXXXXXXX (no plus, no leading zero).
function normalizePhone(phone) {
  let cleaned = String(phone || '').replace(/\D/g, '');
  if (cleaned.startsWith('0')) cleaned = '255' + cleaned.slice(1);
  if (!cleaned.startsWith('255') && cleaned.length === 9) cleaned = '255' + cleaned;
  return cleaned;
}

async function sendSms({ to, message }) {
  if (!to || !message) return false;

  if (!isConfigured()) {
    console.warn('[SMS] Beem haijawekwa (BEEM_API_KEY/BEEM_SECRET_KEY/BEEM_SENDER_ID). SMS haitatumwa.');
    return false;
  }

  const dest = normalizePhone(to);
  if (!dest || dest.length < 11) {
    console.warn('[SMS] Invalid phone number, skipping:', to);
    return false;
  }

  try {
    const auth = Buffer
      .from(`${process.env.BEEM_API_KEY}:${process.env.BEEM_SECRET_KEY}`)
      .toString('base64');

    const response = await axios.post(
      BEEM_ENDPOINT,
      {
        source_addr: process.env.BEEM_SENDER_ID,
        schedule_time: '',
        encoding: 0,
        message: String(message).slice(0, 480),
        recipients: [{ recipient_id: '1', dest_addr: dest }],
      },
      {
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        timeout: 15000,
      }
    );

    console.log(`[SMS] Sent to ${dest}:`, JSON.stringify(response.data).slice(0, 300));
    return true;
  } catch (error) {
    console.error('[SMS] Failed to send:', error.response?.data || error.message);
    return false;
  }
}

/**
 * Win notification SMS, e.g.:
 * "GallBet: Congratulations! You won TSh 25,000.00 on ticket TK-12345678.
 *  Your payout has been credited to your balance."
 */
async function sendBetWinSms({ phone, payout, ticketCode = null, currency = 'TSh' }) {
  const amount = new Intl.NumberFormat('en-TZ', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(payout) || 0);

  const brand = process.env.MAIL_FROM_NAME || process.env.APP_NAME || 'GallBet';
  const message =
    `${brand}: Congratulations! You won ${currency} ${amount}` +
    (ticketCode ? ` on ticket ${ticketCode}` : '') +
    '. Your payout has been credited to your balance.';

  return sendSms({ to: phone, message });
}

module.exports = {
  isConfigured,
  sendSms,
  sendBetWinSms,
};
