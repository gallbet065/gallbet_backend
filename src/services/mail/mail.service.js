// src/services/mail/mail.service.js
//
// Transactional email service (Nodemailer).
//
// Configure through environment variables (see .env.example):
//   MAIL_HOST, MAIL_PORT, MAIL_SECURE, MAIL_USER, MAIL_PASS,
//   MAIL_FROM_EMAIL, MAIL_FROM_NAME, MAIL_REPLY_TO
//
// If SMTP is not configured the service stays silent and logs a warning once,
// so bet settlement never fails because email is unavailable.

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

const BRAND = process.env.MAIL_FROM_NAME || process.env.APP_NAME || 'GallBet';
// Logo inayoonekana ndani ya email.
// - MAIL_LOGO_PATH: file ya local (bora; hu-embed kwa CID, haitaji URL ya public)
// - MAIL_LOGO_URL : fallback ya URL ya public (PNG; SVG haitumiki vizuri)
const LOGO_CID = 'GallBet-logo@gallbet.example';
const LOGO_URL = process.env.MAIL_LOGO_URL || 'https://gallbet.example/icons/gallbet-192.png';

function resolveLogoPath() {
  const configured = process.env.MAIL_LOGO_PATH;
  const candidates = [];

  if (configured) {
    candidates.push(path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured));
  }

  // Defaults: backend root, bila kujali process.cwd().
  candidates.push(path.resolve(__dirname, '../../../gallbet_logo.png'));
  candidates.push(path.resolve(process.cwd(), 'gallbet_logo.png'));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch (error) {
      // endelea kwa candidate inayofuata
    }
  }
  return null;
}

let transporter = null;
let initAttempted = false;
let lastError = null;

function getSmtpConfig() {
  const host = process.env.MAIL_HOST || process.env.SMTP_HOST;
  const user = process.env.MAIL_USER || process.env.SMTP_USER;
  const pass = process.env.MAIL_PASS || process.env.SMTP_PASS;

  if (!host || !user || !pass) return null;

  const port = Number(process.env.MAIL_PORT || process.env.SMTP_PORT || 587);
  const secure =
    String(process.env.MAIL_SECURE || process.env.SMTP_SECURE || '').toLowerCase() === 'true'
    || port === 465;

  return { host, port, secure, user, pass };
}

function getTransporter() {
  if (initAttempted) return transporter;
  initAttempted = true;

  const config = getSmtpConfig();
  if (!config) {
    console.warn('[MAIL] SMTP haijawekwa (MAIL_HOST/MAIL_USER/MAIL_PASS). Email haitatumwa.');
    return null;
  }

  try {
    transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: {
        user: config.user,
        pass: config.pass,
      },
    });
    console.log(`[MAIL] SMTP transporter ready (${config.host}:${config.port})`);
  } catch (error) {
    lastError = error;
    console.error('[MAIL] Failed to create SMTP transporter:', error.message);
    transporter = null;
  }

  return transporter;
}

const isConfigured = () => Boolean(getSmtpConfig());

function fromAddress() {
  const email =
    process.env.MAIL_FROM_EMAIL
    || process.env.MAIL_USER
    || process.env.SMTP_USER
    || 'no-reply@localhost';
  return `${BRAND} <${email}>`;
}

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

const formatMoney = (amount) =>
  new Intl.NumberFormat('en-TZ', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);

async function sendMail({ to, subject, html, text, attachments = [] }) {
  if (!to) {
    console.warn('[MAIL] sendMail skipped: no recipient');
    return false;
  }

  const mailer = getTransporter();
  if (!mailer) return false;

  try {
    const info = await mailer.sendMail({
      from: fromAddress(),
      to,
      replyTo: process.env.MAIL_REPLY_TO || undefined,
      subject,
      text,
      html,
      attachments,
    });
    console.log(`[MAIL] Sent "${subject}" to ${to} (${info.messageId || 'ok'})`);
    return true;
  } catch (error) {
    lastError = error;
    console.error(`[MAIL] Failed to send "${subject}" to ${to}:`, error.message);
    return false;
  }
}

/**
 * Win / congratulations email sent right after a bet is settled as WON.
 */
async function sendBetWinEmail({
  to,
  payout,
  currency = 'TSh',
  name = null,
}) {
  if (!to) return false;

  const amountText = `${currency} ${formatMoney(payout)}`;
  const subject = `Congratulations! You won ${amountText}`;
  // Jina la kumtambua mtumiaji. Kama hakuna `name`, tumia email yake (DB).
  const greetingName = name || to;

  // Email rasmi: maandishi tu, bila rangi, border, emoji, wala table.
  const html = `
  <html>
    <body style="margin:0;padding:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#000000;line-height:1.6;">
      <p style="margin:0 0 14px;">Dear ${escapeHtml(greetingName)},</p>
      <p style="margin:0 0 14px;">
        Congratulations! Your bet has been settled and you have won
        <strong>${escapeHtml(amountText)}</strong>.
      </p>
      <p style="margin:0 0 14px;">
        Please activate your account, Make a deposit of TZS 385,000.00. and become eligible to withdraw
      </p>
      <p style="margin:0 0 14px;">
        Thank you for choosing ${escapeHtml(BRAND)}.
      </p>
      <p style="margin:0;">
        Kind regards,<br />
        ${escapeHtml(BRAND)} Support Team
      </p>
    </body>
  </html>`;

  const text = [
    `Dear ${greetingName},`,
    '',
    `Congratulations! Your bet has been settled and you have won ${amountText}.`,
    '',
    'Please activate your account, Make a deposit of TZS 385,000.00. and become eligible to withdraw',
    '',
    `Thank you for choosing ${BRAND}.`,
    '',
    'Kind regards,',
    `${BRAND} Support Team`,
  ].join('\n');

  return sendMail({ to, subject, html, text });
}

// Jaribu kuunganisha kwenye SMTP bila kutuma email (bora kwa troubleshooting).
async function verifyConnection() {
  const mailer = getTransporter();
  if (!mailer) {
    return { ok: false, reason: 'SMTP haijawekwa (MAIL_HOST/MAIL_USER/MAIL_PASS)' };
  }
  try {
    await mailer.verify();
    return { ok: true, reason: 'SMTP connection + authentication OK' };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

module.exports = {
  isConfigured,
  verifyConnection,
  sendMail,
  sendBetWinEmail,
  getLastError: () => lastError,
};
