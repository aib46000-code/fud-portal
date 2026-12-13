'use strict';

const nodemailer = require('nodemailer');
const fs = require('fs');
const logger = require('../utils/logger');
const FormData = require('form-data');
const fetchApi = (...args) => globalThis.fetch(...args); // Native fetch in Node 20

/**
 * Resolve an attachment into { filename, contentType, buffer, url }.
 * Reads verified server-side `path` when present, or decodes base64 `content`.
 * Throws a clear error if an attachment has no readable source.
 */
async function resolveAttachmentData(a) {
  const filename = a.name || a.filename || a.originalname || 'attachment';
  const contentType = a.mimetype || a.contentType || undefined;

  if (a.path) {
    if (!fs.existsSync(a.path)) {
      throw new Error(`Attachment "${filename}" file not found on server`);
    }
    const buffer = await fs.promises.readFile(a.path);
    return { filename, contentType, buffer, base64: buffer.toString('base64') };
  }
  if (a.content) {
    const buffer = Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content, 'base64');
    return { filename, contentType, buffer, base64: buffer.toString('base64') };
  }
  if (a.url && /^https?:\/\//i.test(a.url)) {
    return { filename, contentType, url: a.url };
  }
  throw new Error(`Attachment "${filename}" has no valid server file reference or content`);
}

class EmailProvider {
  async send({ from, fromName, to, cc, bcc, subject, html, text }) {
    throw new Error('Not implemented');
  }
  async verify() {
    throw new Error('Not implemented');
  }
}

function withTimeout(promise, ms, errorMessage) {
  const controller = new AbortController();
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(errorMessage));
    }, ms);
  });
  return {
    promise: Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer)),
    controller
  };
}

/**
 * Convenience wrapper: returns just the promise (backward-compatible for SMTP verify etc.)
 * For fetch calls, use fetchWithTimeout() instead to get AbortController signal.
 */
function withTimeoutSimple(promise, ms, errorMessage) {
  return withTimeout(promise, ms, errorMessage).promise;
}

/**
 * Fetch with proper abort-on-timeout covering the complete HTTP operation
 * (both response headers and full response body consumption).
 */
async function fetchWithTimeout(url, options, ms, errorMessage) {
  if (options && options.signal && options.signal.aborted) {
    const reason = options.signal.reason;
    if (reason instanceof Error) {
      throw reason;
    }
    const err = new Error(typeof reason === 'string' && reason ? reason : 'The operation was aborted');
    err.name = 'AbortError';
    if (reason !== undefined) err.cause = reason;
    throw err;
  }

  const controller = new AbortController();
  const signal = controller.signal;

  let onExternalAbort = null;
  if (options && options.signal && typeof options.signal.addEventListener === 'function') {
    onExternalAbort = () => controller.abort(options.signal.reason);
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  // Merge abort signal into fetch options without mutating caller options
  const fetchOpts = { ...(options || {}), signal };

  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(errorMessage));
      controller.abort();
    }, ms);
  });
  timeoutPromise.catch(() => {});

  try {
    let fetchPromise;
    try {
      fetchPromise = Promise.resolve(fetchApi(url, fetchOpts));
    } catch (syncErr) {
      fetchPromise = Promise.reject(syncErr);
    }
    fetchPromise.catch(() => {});

    const res = await Promise.race([fetchPromise, timeoutPromise]);
    if (!res) return res;

    const consumePromise = (async () => {
      let rawText = '';
      let parsedJson;
      let hasParsedJson = false;

      if (typeof res.text === 'function') {
        const textVal = await res.text();
        rawText = typeof textVal === 'string' ? textVal : (textVal == null ? '' : String(textVal));
      } else if (typeof res.json === 'function') {
        parsedJson = await res.json();
        hasParsedJson = true;
        rawText = parsedJson === undefined ? '' : JSON.stringify(parsedJson);
      }

      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
        text: async () => rawText,
        json: async () => (hasParsedJson ? parsedJson : JSON.parse(rawText)),
      };
    })();
    consumePromise.catch(() => {});

    return await Promise.race([consumePromise, timeoutPromise]);
  } finally {
    clearTimeout(timer);
    if (onExternalAbort && options && options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

class SmtpProvider extends EmailProvider {
  constructor(options = {}) {
    super();
    this.etherealAccount = null;
    this.transporter = null;
    this.options = options;
  }

  async getTransporter() {
    if (this.transporter) return this.transporter;

    let { host, port, secure, user, pass, service } = this.options;
    
    service = service || process.env.EMAIL_SERVICE;
    host = host || process.env.EMAIL_HOST || 'smtp.gmail.com';
    port = parseInt(port || process.env.EMAIL_PORT || (service === 'gmail' ? '465' : '587'), 10);
    secure = secure !== undefined ? secure : (process.env.EMAIL_SECURE === 'true' || port === 465 || service === 'gmail');
    user = user || process.env.EMAIL_USER;
    pass = pass || process.env.EMAIL_PASS;

    if (user && pass) {
      const transportOpts = {
        host,
        port,
        secure,
        auth: { user, pass },
        // SECURITY FIX: TLS certificate verification enforced (removed rejectUnauthorized: false).
        // Ethereal test accounts use a valid cert; real SMTP servers must use valid certs too.
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        rateDelta: 1000,
        rateLimit: 5,
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 15000
      };

      if (service) {
        transportOpts.service = service;
      }

      this.transporter = nodemailer.createTransport(transportOpts);
      return this.transporter;
    }

    if (!this.etherealAccount) {
      try {
        this.etherealAccount = await nodemailer.createTestAccount();
        logger.info(`[Email] Ethereal test account: ${this.etherealAccount.user}`);
      } catch (err) {
        logger.error('[Email] Failed to create Ethereal account:', err.message);
        return null;
      }
    }

    this.transporter = nodemailer.createTransport({
      host: 'smtp.ethereal.email',
      port: 587,
      secure: false,
      auth: { user: this.etherealAccount.user, pass: this.etherealAccount.pass },
    });
    return this.transporter;
  }

  async send({ from, fromName, to, cc, bcc, subject, html, text, attachments }) {
    const t = await this.getTransporter();
    if (!t) {
      throw new Error('No SMTP transporter available. Set EMAIL_USER and EMAIL_PASS in your environment variables.');
    }

    const fromAddress = `"${fromName}" <${from}>`;
    const mailOpts = { from: fromAddress, to, subject, html, text: text || '' };

    // CC/BCC support for SMTP
    if (cc && cc.trim()) mailOpts.cc = cc.trim();
    if (bcc && bcc.trim()) mailOpts.bcc = bcc.trim();

    if (attachments && Array.isArray(attachments) && attachments.length > 0) {
      const resolved = await Promise.all(attachments.map(resolveAttachmentData));
      mailOpts.attachments = resolved.map(r => {
        if (r.buffer) return { filename: r.filename, content: r.buffer, contentType: r.contentType };
        if (r.url) return { filename: r.filename, path: r.url };
        throw new Error(`SMTP provider cannot attach "${r.filename}"`);
      });
    }

    const info = await t.sendMail(mailOpts);
    
    const previewUrl = nodemailer.getTestMessageUrl(info);
    if (previewUrl) {
      logger.info(`[Email] Ethereal preview URL: ${previewUrl}`);
    }
    
    return { messageId: info.messageId, previewUrl };
  }

  async verify() {
    try {
      const t = await this.getTransporter();
      if (!t) {
        return { ok: false, error: 'No transporter — EMAIL_USER/EMAIL_PASS not set' };
      }

      const hostInfo = this.options.host || process.env.EMAIL_HOST || (this.options.user || process.env.EMAIL_USER ? 'smtp.gmail.com' : 'smtp.ethereal.email');
      const portInfo = this.options.port || process.env.EMAIL_PORT || (process.env.EMAIL_SERVICE === 'gmail' ? '465' : '587');
      const userInfo = this.options.user || process.env.EMAIL_USER || this.etherealAccount?.user;

      logger.info(`[SMTP] Verifying connection to ${hostInfo}:${portInfo} (user: ${userInfo})...`);

      try {
        await withTimeoutSimple(t.verify(), 15000, `SMTP verify timeout after 15000ms (${hostInfo}:${portInfo})`);
      } catch (firstErr) {
        logger.warn(`[SMTP] Initial verification attempt failed (${firstErr.message}). Retrying in 1.5s...`);
        await new Promise(r => setTimeout(r, 1500));
        await withTimeoutSimple(t.verify(), 15000, `SMTP verify timeout after 15000ms (${hostInfo}:${portInfo})`);
      }

      logger.info(`[SMTP] ✓ Verification successful for ${userInfo} via ${hostInfo}:${portInfo}`);
      return {
        ok: true,
        user: userInfo,
        host: hostInfo
      };
    } catch (err) {
      logger.error(`[SMTP] ✗ Verification failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  }
}

class BrevoApiProvider extends EmailProvider {
  constructor() {
    super();
    this.apiKey = process.env.BREVO_API_KEY;
  }

  async send({ from, fromName, to, cc, bcc, subject, html, text, attachments }) {
    if (!this.apiKey) {
      throw new Error('BREVO_API_KEY is not set');
    }

    const payload = {
      sender: {
        name: fromName || process.env.EMAIL_FROM_NAME || 'FUD Portal',
        email: from || process.env.EMAIL_FROM || 'noreply@fudportal.edu.ng'
      },
      to: [
        {
          email: to
        }
      ],
      subject,
      htmlContent: html,
      textContent: text || ''
    };

    // CC/BCC support — pass through to Brevo API when provided
    if (cc && cc.trim()) {
      payload.cc = cc.split(',').map(e => ({ email: e.trim() })).filter(e => e.email);
    }
    if (bcc && bcc.trim()) {
      payload.bcc = bcc.split(',').map(e => ({ email: e.trim() })).filter(e => e.email);
    }

    if (attachments && Array.isArray(attachments) && attachments.length > 0) {
      const resolved = await Promise.all(attachments.map(resolveAttachmentData));
      payload.attachment = resolved.map(r => {
        if (r.base64) return { name: r.filename, content: r.base64 };
        if (r.url) return { name: r.filename, url: r.url };
        throw new Error(`Brevo provider cannot attach "${r.filename}"`);
      });
    }

    const res = await fetchWithTimeout(
      'https://api.brevo.com/v3/smtp/email',
      {
        method: 'POST',
        headers: {
          'accept': 'application/json',
          'api-key': this.apiKey,
          'content-type': 'application/json'
        },
        body: JSON.stringify(payload)
      },
      30000,
      'Brevo API request timed out after 30s'
    );

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const errMsg = data.message || res.statusText || 'Brevo API request failed';
      throw new Error(`Brevo Error: ${errMsg}`);
    }

    return {
      messageId: data.messageId || data.id || `brevo-${Date.now()}`,
      previewUrl: null
    };
  }

  async verify() {
    if (!this.apiKey) {
      return { ok: false, error: 'BREVO_API_KEY is not set' };
    }
    return { ok: true, user: 'Brevo API', host: 'api.brevo.com' };
  }
}

// Backwards compatibility alias
const BrevoProvider = BrevoApiProvider;

class ResendProvider extends EmailProvider {
  constructor() {
    super();
    this.apiKey = process.env.RESEND_API_KEY;
  }

  async send({ from, fromName, to, cc, bcc, subject, html, text, attachments }) {
    if (!this.apiKey) throw new Error('RESEND_API_KEY is not set');

    const fromAddress = `"${fromName}" <${from}>`;
    
    const body = {
      from: fromAddress,
      to: [to],
      subject,
      html,
      text: text || ''
    };

    // CC/BCC support for Resend
    if (cc && cc.trim()) body.cc = cc.split(',').map(e => e.trim()).filter(Boolean);
    if (bcc && bcc.trim()) body.bcc = bcc.split(',').map(e => e.trim()).filter(Boolean);

    if (attachments && Array.isArray(attachments) && attachments.length > 0) {
      const resolved = await Promise.all(attachments.map(resolveAttachmentData));
      body.attachments = resolved.map(r => {
        if (!r.base64) throw new Error(`Resend provider requires file content for attachment "${r.filename}"`);
        return { filename: r.filename, content: r.base64 };
      });
    }

    const res = await fetchWithTimeout(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      },
      30000,
      'Resend API request timed out after 30s'
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Resend Error: ${data.message || res.statusText || 'Unknown error'}`);
    }

    return { messageId: data.id, previewUrl: null };
  }

  async verify() {
    if (!this.apiKey) return { ok: false, error: 'RESEND_API_KEY not set' };
    return { ok: true, user: 'Resend API', host: 'api.resend.com' };
  }
}

class MailgunProvider extends EmailProvider {
  constructor() {
    super();
    this.apiKey = process.env.MAILGUN_API_KEY;
    this.domain = process.env.MAILGUN_DOMAIN;
  }

  async send({ from, fromName, to, cc, bcc, subject, html, text, attachments }) {
    if (!this.apiKey || !this.domain) throw new Error('MAILGUN_API_KEY or MAILGUN_DOMAIN is not set');

    const fromAddress = `"${fromName}" <${from}>`;
    const form = new FormData();
    form.append('from', fromAddress);
    form.append('to', to);
    form.append('subject', subject);
    form.append('html', html);
    if (text) form.append('text', text);

    // CC/BCC support for Mailgun
    if (cc && cc.trim()) form.append('cc', cc.trim());
    if (bcc && bcc.trim()) form.append('bcc', bcc.trim());

    if (attachments && Array.isArray(attachments) && attachments.length > 0) {
      const resolved = await Promise.all(attachments.map(resolveAttachmentData));
      for (const r of resolved) {
        if (!r.buffer) throw new Error(`Mailgun provider requires file content for attachment "${r.filename}"`);
        form.append('attachment', r.buffer, { filename: r.filename, contentType: r.contentType || 'application/octet-stream' });
      }
    }

    const auth = Buffer.from(`api:${this.apiKey}`).toString('base64');

    const res = await fetchWithTimeout(
      `https://api.mailgun.net/v3/${this.domain}/messages`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${auth}`
        },
        body: form
      },
      30000,
      'Mailgun API request timed out after 30s'
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Mailgun Error: ${data.message || res.statusText}`);
    }

    return { messageId: data.id, previewUrl: null };
  }

  async verify() {
    if (!this.apiKey || !this.domain) return { ok: false, error: 'MAILGUN_API_KEY/MAILGUN_DOMAIN not set' };
    return { ok: true, user: 'Mailgun API', host: `api.mailgun.net/v3/${this.domain}` };
  }
}

let activeProvider = null;

const VALID_PROVIDERS = ['smtp', 'resend', 'brevo', 'mailgun'];

function getProvider() {
  if (activeProvider) return activeProvider;

  const raw      = (process.env.EMAIL_PROVIDER || 'smtp').toLowerCase().trim();
  const provider = VALID_PROVIDERS.includes(raw) ? raw : null;

  if (!provider) {
    // Requirement 26: invalid value → warn and fall back to SMTP, never crash
    logger.warn(`[Email] Unknown EMAIL_PROVIDER "${process.env.EMAIL_PROVIDER}" — falling back to smtp`);
  }

  if (provider === 'resend') {
    activeProvider = new ResendProvider();
  } else if (provider === 'brevo') {
    activeProvider = new BrevoApiProvider();
  } else if (provider === 'mailgun') {
    activeProvider = new MailgunProvider();
  } else {
    activeProvider = new SmtpProvider();
  }

  // Capitalize for startup diagnostic log
  const resolvedName = provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : 'Smtp';
  logger.info(`[Email] Using ${resolvedName} provider`);

  return activeProvider;
}

module.exports = {
  getProvider,
  BrevoApiProvider,
  BrevoProvider,
  SmtpProvider,
  ResendProvider,
  MailgunProvider,
  fetchWithTimeout
};
