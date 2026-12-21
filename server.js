/* ===========================
   Ferienwohnung Rechnung – Server (Hardened + SQLite)
   =========================== */

const permissions = require('./permissions');
const serverWatch = require('./server-watch');
const { exec } = require('child_process');
const express = require('express');
const puppeteer = require('./puppeteer-load');
const nodemailer = require('nodemailer');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');
const tls = require('tls');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const axios = require('axios');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const cron = require('node-cron');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const multer = require('multer');
const safeHttp = require('./safe-http');
const db = require('./db');
// Live updates for open admin pages (Server-Sent Events), see live-events.js
const liveEvents = require('./live-events')();
liveEvents.attachToDatabase(db.getDb());
const addressCheck = require('./address-check');
const vouchers = require('./vouchers');
const waCommands = require('./wa-commands');
const tgCommands = require('./tg-commands');
const guestLang = require('./guest-lang');
const TelegramBot = require('node-telegram-bot-api');
const packageJson = require('./package.json');
const { renderEstateReportHtml } = require('./estate-report-template');
const push = require('./push')({ db });
require('dotenv').config();

const app = express();
// Routes match case-sensitively: the rights check (permissions.js) compares exact paths, so /API/users must not
// reach the /api/users handler.
app.set('case sensitive routing', true);
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = path.join(__dirname, 'uploads', 'estate');
const CERTS_DIR = path.join(__dirname, 'uploads', 'certs');

// Ensure uploads directories exist
if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
if (!fs.existsSync(CERTS_DIR)) {
    fs.mkdirSync(CERTS_DIR, { recursive: true });
}

// Configure Multer for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, UPLOADS_DIR);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + crypto.randomBytes(6).toString('hex');
        cb(null, uniqueSuffix + path.extname(file.originalname).toLowerCase());
    }
});

const upload = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
    fileFilter: (req, file, cb) => {
        const extname = /^\.(jpe?g|png|pdf|gif)$/.test(path.extname(file.originalname).toLowerCase());
        const mimetype = /^(image\/(jpeg|png|gif)|application\/pdf)$/.test(file.mimetype);
        if (extname && mimetype) {
            return cb(null, true);
        } else {
            cb(new Error('Nur Bilder (JPEG, PNG, GIF) und PDFs erlaubt'));
        }
    }
});

// Configure Multer for certificate uploads
const certStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, CERTS_DIR);
    },
    filename: (req, file, cb) => {
        // Always overwrite with fixed name
        cb(null, 'paperless-cert.pem');
    }
});

const uploadCert = multer({
    storage: certStorage,
    limits: { fileSize: 1024 * 1024 }, // 1MB limit for certs
    fileFilter: (req, file, cb) => {
        const allowedTypes = /pem|crt|cer/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        if (extname || file.mimetype === 'application/x-pem-file' || file.mimetype === 'application/x-x509-ca-cert') {
            return cb(null, true);
        } else {
            cb(new Error('Nur Zertifikate (.pem, .crt, .cer) erlaubt'));
        }
    }
});

// =======================
// Helper: Create HTTPS Agent with Custom Certificate
// =======================
function createPaperlessHttpsAgent() {
    const certPath = path.join(CERTS_DIR, 'paperless-cert.pem');
    // The certificate is checked now (before: never), so the API token and the receipts cannot be read on the way.
    // A self-signed certificate or one from a private CA: upload it under Einstellungen → Paperless. Only as a last
    // resort PAPERLESS_TLS_INSECURE=1 in the .env switches the check off again.
    const insecure = process.env.PAPERLESS_TLS_INSECURE === '1';
    if (fs.existsSync(certPath)) {
        try {
            const custom = fs.readFileSync(certPath, 'utf8');
            return new https.Agent({
                ca: [...tls.rootCertificates, custom],
                rejectUnauthorized: !insecure,
                // a self-signed server certificate without the right host name: accept exactly this certificate
                checkServerIdentity: (host, cert) => {
                    const err = tls.checkServerIdentity(host, cert);
                    if (!err) return undefined;
                    try { return new crypto.X509Certificate(custom).fingerprint256 === cert.fingerprint256 ? undefined : err; } catch (e) { return err; }
                }
            });
        } catch (err) {
            console.error('⚠️  Fehler beim Laden des Paperless-Zertifikats:', err.message);
        }
    }
    return new https.Agent({ rejectUnauthorized: !insecure });
}

/** Clear message for a failed certificate check (Paperless). */
function paperlessTlsHint(e) {
    const code = e && (e.code || (e.cause && e.cause.code));
    return /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/i.test(String(code || '')) || /certificate/i.test(String(e && e.message))
        ? 'Das HTTPS-Zertifikat von Paperless ist nicht vertrauenswürdig. Bitte das Zertifikat unten hochladen (bei einem selbst signierten das Server-Zertifikat, sonst das der eigenen Zertifizierungsstelle).'
        : null;
}

// =======================
// 1. DATABASE INIT
// =======================
db.init();
vouchers.ensureSchema();

// Ausgaben mit Belegen (Telegram-Foto, Upload, Paperless), siehe receipts.js
const receipts = require('./receipts')({
    db, axios,
    paperlessAgent: () => createPaperlessHttpsAgent(),
    notify: (msg) => sendToAllRecipients(msg.replace(/<[^>]+>/g, ''), { type: 'expenses' })
});
receipts.ensureSchema();
const receiptUpload = multer({
    dest: require('os').tmpdir(),
    limits: { fileSize: 20 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (/^(image\/(jpeg|png|webp|heic|heif|gif|tiff|bmp)|application\/pdf)$/i.test(file.mimetype)) return cb(null, true);
        cb(new Error('Nur Fotos (JPG, PNG, WebP, HEIC) und PDFs erlaubt'));
    }
});

// =======================
// 1b. WhatsApp Web Client
// =======================
let waClient = null;
let waQrCode = null;
let waReady = false;
let waStatus = 'disconnected'; // disconnected, qr_pending, connecting, ready
let waLastError = '';
let waStatusSince = Date.now();
let waGeneration = 0;      // every new client gets a number; events of an old client are ignored
let waRestartTimer = null;
let waFailures = 0;        // failed starts in a row, for the waiting time before the next try
let waHealthMisses = 0;
let waStopping = false;
const WA_AUTH_DIR = path.join(__dirname, '.wwebjs_auth');

function setWaStatus(status, error) {
    if (status !== waStatus) waStatusSince = Date.now();
    waStatus = status;
    waReady = status === 'ready';
    if (status !== 'qr_pending') waQrCode = null;
    if (error !== undefined) waLastError = error;
}

/**
 * A Chromium that was not shut down cleanly (crash, hard kill on restart/update) keeps its profile locked:
 * the next start then fails with "The browser is already running". Ends leftover Chromiums of our
 * WhatsApp profile and removes the lock files.
 */
function cleanupWaBrowser() {
    try {
        require('child_process').execSync(`pkill -9 -f -- ${JSON.stringify('--user-data-dir=' + WA_AUTH_DIR)}`, { stdio: 'ignore', timeout: 5000 });
    } catch (e) { /* no leftover Chromium (or no pkill) */ }
    try {
        for (const dir of fs.readdirSync(WA_AUTH_DIR)) {
            if (!dir.startsWith('session')) continue;
            for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
                try { fs.rmSync(path.join(WA_AUTH_DIR, dir, f), { force: true }); } catch (e) { }
            }
        }
    } catch (e) { /* no session yet */ }
}

/** Closes the current client completely, so a new one can start on the same profile. */
async function stopWhatsApp() {
    const client = waClient;
    waClient = null;
    waGeneration++;
    if (waRestartTimer) { clearTimeout(waRestartTimer); waRestartTimer = null; }
    setWaStatus('disconnected');
    if (!client) return;
    try { client.removeAllListeners(); } catch (e) { }
    try {
        await Promise.race([client.destroy(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))]);
    } catch (e) { /* browser already gone */ }
    try {
        const proc = client.pupBrowser && client.pupBrowser.process && client.pupBrowser.process();
        if (proc && proc.exitCode === null) proc.kill('SIGKILL');
    } catch (e) { }
}

/** Starts a fresh client after a pause; repeated failures wait longer (30 s up to 10 min). */
function scheduleWaRestart(reason, delayMs) {
    if (waStopping || waRestartTimer) return;
    const wait = delayMs !== undefined ? delayMs : Math.min(30000 * Math.pow(2, Math.min(waFailures, 5)), 600000);
    console.log(`🔄 WhatsApp startet in ${Math.round(wait / 1000)} s neu (${reason}).`);
    waRestartTimer = setTimeout(() => {
        waRestartTimer = null;
        restartWhatsApp(reason).catch(e => console.error('WA Neustart fehlgeschlagen:', e.message));
    }, wait);
}

async function restartWhatsApp(reason) {
    console.log(`🔄 WhatsApp Neustart: ${reason}`);
    await stopWhatsApp();
    initWhatsApp();
}

function initWhatsApp() {
    if (waStopping) return;
    if (waClient) { restartWhatsApp('erneuter Start'); return; }
    cleanupWaBrowser();
    const gen = ++waGeneration;
    const current = () => gen === waGeneration;
    setWaStatus('connecting', '');
    waHealthMisses = 0;

    const client = new Client({
        authStrategy: new LocalAuth({ dataPath: WA_AUTH_DIR }),
        // Always load the current WhatsApp Web. The default cache can pin an old version that WhatsApp
        // no longer supports: messages then stop arriving or sending fails, although it looks connected.
        webVersionCache: { type: 'none' },
        // The bot number opened in another browser would otherwise end this session ("CONFLICT")
        takeoverOnConflict: true,
        takeoverTimeoutMs: 10000,
        authTimeoutMs: 120000,
        puppeteer: {
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--no-zygote']
        }
    });
    waClient = client;

    client.on('qr', async (qr) => {
        if (!current()) return;
        try {
            const img = await qrcode.toDataURL(qr);
            if (!current()) return;
            setWaStatus('qr_pending');
            waQrCode = img;
        } catch (e) { /* next QR comes soon */ }
        console.log('📱 WhatsApp QR-Code bereit. Bitte in der App scannen.');
    });

    client.on('ready', () => {
        if (!current()) return;
        setWaStatus('ready', '');
        waFailures = 0;
        waHealthMisses = 0;
        console.log('✅ WhatsApp Web verbunden!');
    });

    client.on('message', async (msg) => {
        if (!current()) return;
        // Log incoming message
        if (msg.body) {
            console.log(`📩 [WA] Nachricht von ${msg.from}: "${msg.body.substring(0, 50)}..."`);
        }

        try {
            // STRICT LOOP PROTECTION: Never process messages sent by the bot account itself.
            // This prevents the bot from responding to its own messages (Spam Loop).
            if (msg.fromMe) {
                return;
            }
            if (!msg.from || msg.from === 'status@broadcast' || msg.from.includes('@g.us') || msg.from.includes('@newsletter') || msg.from.includes('@broadcast') || msg.isStatus) return;

            // Admin users get the commands, everybody else is a guest: the message goes to "Nachrichten".
            // Newer WhatsApp accounts write from an id ending in @lid instead of the phone number:
            // the admin is found by the phone number behind it.
            const phone = await waPhoneOf(msg.from, msg);
            const admin = db.getUserByPhone(msg.from) || (phone && db.getUserByPhone(phone)) || null;
            if (admin) {
                await waCommands.processMessage(msg, client, MessageMedia, admin);
            } else if (guestChat) {
                await guestChat.receiveWhatsApp(msg, phone);
            }
        } catch (e) {
            console.error('❌ Fehler bei eingehender WhatsApp:', e);
        }
    });

    // Messages the host types directly on the WhatsApp phone appear in the guest conversation too
    client.on('message_create', async (msg) => {
        if (!current()) return;
        try {
            if (!msg.fromMe || !guestChat || !msg.to || !/@(c\.us|lid)$/.test(msg.to)) return;
            const phone = await waPhoneOf(msg.to);
            await guestChat.recordOwnWhatsApp(msg, phone);
        } catch (e) { /* only a mirror */ }
    });

    client.on('authenticated', () => {
        if (!current()) return;
        setWaStatus('connecting');
        console.log('🔐 WhatsApp authentifiziert, lade Session...');
    });

    client.on('auth_failure', (msg) => {
        if (!current()) return;
        setWaStatus('disconnected', 'Anmeldung fehlgeschlagen: ' + msg);
        console.error('❌ WhatsApp Auth-Fehler:', msg);
        waFailures++;
        scheduleWaRestart('Anmeldung fehlgeschlagen');
    });

    client.on('change_state', (state) => {
        if (current()) console.log('WhatsApp Zustand:', state);
    });

    client.on('disconnected', (reason) => {
        if (!current()) return;
        setWaStatus('disconnected', 'Getrennt: ' + reason);
        console.warn('⚠️  WhatsApp getrennt:', reason);
        // The library closes this client itself; a new client is started (re-using the old one fails)
        scheduleWaRestart('getrennt: ' + reason, 15000);
    });

    client.initialize().catch(e => {
        if (!current()) return;
        console.error('❌ WhatsApp init fehlgeschlagen:', e.message);
        setWaStatus('disconnected', 'Start fehlgeschlagen: ' + e.message);
        waFailures++;
        scheduleWaRestart('Start fehlgeschlagen');
    });
}

/**
 * Watchdog: WhatsApp Web can hang while it still looks connected (browser crashed, page stuck,
 * phone session gone). Checks the connection every 2 minutes and starts a fresh client when needed.
 */
setInterval(async () => {
    if (waStopping || waRestartTimer || !waClient) return;
    if (waStatus === 'connecting' && Date.now() - waStatusSince > 5 * 60000) {
        waFailures++;
        return scheduleWaRestart('hängt beim Verbinden', 0);
    }
    if (waStatus !== 'ready') return;
    const gen = waGeneration;
    let state = null;
    try {
        state = await Promise.race([waClient.getState(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000))]);
    } catch (e) { state = null; }
    if (gen !== waGeneration) return;
    if (state === 'CONNECTED') { waHealthMisses = 0; return; }
    waHealthMisses++;
    console.warn(`⚠️ WhatsApp antwortet nicht richtig (Zustand: ${state || 'keine Antwort'}, ${waHealthMisses}. Mal)`);
    if (state === 'UNPAIRED' || state === 'UNPAIRED_IDLE' || waHealthMisses >= 2) {
        setWaStatus('disconnected', 'Verbindung hing (' + (state || 'keine Antwort') + ')');
        scheduleWaRestart('Verbindungsprüfung fehlgeschlagen', 0);
    }
}, 120000).unref();

/** Phone number (digits with country code) behind a WhatsApp id; newer accounts send ids ending in @lid. */
async function waPhoneOf(id, msg) {
    const { normPhone } = require('./guest-chat');
    if (/@c\.us$/.test(id)) return normPhone(id);
    try {
        if (waClient && typeof waClient.getContactLidAndPhone === 'function') {
            const r = await waClient.getContactLidAndPhone([id]);
            if (r && r[0] && r[0].pn) return normPhone(r[0].pn);
        }
    } catch (e) { /* older whatsapp-web.js */ }
    try {
        const c = msg ? await msg.getContact() : await waClient.getContactById(id);
        if (c && c.number && !/@lid$/.test(c.id && c.id._serialized ? c.id._serialized : '')) return normPhone(c.number);
    } catch (e) { /* unknown contact */ }
    return '';
}

/** WhatsApp chat id for a phone number: asks WhatsApp for the right id (phone or @lid). null = no WhatsApp. */
async function waChatIdFor(phone) {
    let cleaned = String(phone || '').replace(/[^\d]/g, '');
    // Automatische Konvertierung von dt. Nummern (z.B. 0176 -> 49176, 0049 -> 49)
    if (cleaned.startsWith('00')) cleaned = cleaned.substring(2);
    else if (cleaned.startsWith('0')) cleaned = '49' + cleaned.substring(1);
    if (cleaned.length < 8) return null;
    const id = await waClient.getNumberId(cleaned);
    return id ? id._serialized : null;
}

async function sendWhatsApp(phone, message) {
    if (!waReady || !waClient) {
        console.warn('⚠️  WhatsApp nicht verbunden');
        return false;
    }
    try {
        const chatId = await waChatIdFor(phone);
        if (!chatId) {
            console.warn(`⚠️  WhatsApp: ${phone} hat kein WhatsApp, nicht gesendet.`);
            return false;
        }
        await waClient.sendMessage(chatId, message);
        console.log(`✉️  WhatsApp gesendet an ${phone}: ${message.substring(0, 50)}...`);
        return true;
    } catch (e) {
        console.error('❌ WhatsApp-Fehler:', e.message);
        return false;
    }
}

// =======================
// 1c. Telegram Bot
// =======================
let currentTgToken = null;
let tgBot = null; // Define tgBot here

async function initTelegram() {
    const allSettings = db.getAllSettings();
    const token = allSettings.tg_token;

    if (!token) {
        if (tgBot) {
            try { await tgBot.stopPolling(); } catch (e) { }
            tgBot = null;
            currentTgToken = null;
        }
        console.warn('⚠️ Telegram Token nicht konfiguriert. Telegram Bot wird nicht gestartet.');
        return;
    }

    // Skip if already running with same token
    if (tgBot && token === currentTgToken) {
        return;
    }

    // Stop existing bot if running
    if (tgBot) {
        try {
            console.log('⏳ Stoppe alte Telegram Bot Instanz...');
            await tgBot.stopPolling();
        } catch (e) { }
    }

    try {
        currentTgToken = token;
        tgBot = new TelegramBot(token, { polling: true });
        console.log('✅ Telegram Bot initialisiert (Polling).');

        tgBot.on('message', (msg) => {
            tgCommands.processMessage(tgBot, msg).catch(e => {
                console.error('❌ Fehler in tgCommands.processMessage:', e);
            });
        });

        // Inline-Buttons (callback_query) + "/"-Befehlsmenü registrieren
        tgCommands.setup(tgBot, { syncCalendars: () => runIcalSync({ manual: true }), isOccupied: () => bookingMonitor.isOccupied(), ackOverlap: (k) => bookingMonitor.ackOverlap(k), yearText: (y) => yearReview.text(y), serverText: () => serverWatch.text(), guestMessage: () => guestMessage, guestChatReply: (bot, msg) => guestChat ? guestChat.handleTelegramReply(bot, msg) : false, guestChat: () => guestChat, wifi: () => { try { return guestWifi; } catch (e) { return null; } }, receipts: () => receipts, tvNotices: () => tvNotices }).catch(e => console.error('❌ Fehler in tgCommands.setup:', e));

        tgBot.on('polling_error', (error) => {
            if (error.code === 'ETELEGRAM' && error.message.includes('401')) {
                console.error('❌ Telegram Token ungültig (401). Polling gestoppt.');
                tgBot.stopPolling();
            } else {
                console.error('⚠️ Telegram Polling Fehler:', error.message);
            }
        });
    } catch (e) {
        console.error('❌ Telegram Bot konnte nicht gestartet werden:', e.message);
    }
}

async function sendTelegram(chatId, message, replyMarkup) {
    if (!tgBot) return false;
    try {
        try {
            await tgBot.sendMessage(chatId, message, { parse_mode: 'Markdown', ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
        } catch (mdErr) {
            // e.g. names containing _ or * break Markdown parsing -> resend as plain text
            await tgBot.sendMessage(chatId, message.replace(/[*_`]/g, ''), replyMarkup ? { reply_markup: replyMarkup } : {});
        }
        console.log(`✉️ Telegram gesendet an ${chatId}`);
        return true;
    } catch (e) {
        console.error('❌ Telegram Fehler:', e.message);
        return false;
    }
}

/** Login code via Telegram to the chat ID linked with the user (Benutzerverwaltung); false without one. */
async function sendLoginCodeTelegram(user, message) {
    const chatId = String((user && user.telegram_id) || '').trim();
    if (!tgBot || !chatId) return false;
    return sendTelegram(chatId, message);
}

function telegramIds(allSettings) {
    let tgIds = [];
    const rawTgIds = allSettings.tg_ids;
    if (Array.isArray(rawTgIds)) {
        tgIds = rawTgIds.map(String);
    } else {
        try { tgIds = JSON.parse(rawTgIds || '[]'); } catch (e) {
            if (allSettings.tg_id) tgIds = [allSettings.tg_id];
        }
    }
    return tgIds.map(id => String(id || '').trim()).filter(Boolean);
}

// Ready-to-copy guest message (Telegram only: it contains the guest's personal link and door code)
async function sendGuestMessageToTelegram(bookingId) {
    if (!tgBot) return;
    for (const id of telegramIds(db.getAllSettings())) {
        await tgCommands.showGuestMessage(tgBot, id, bookingId).catch(e => console.error('❌ Gästenachricht Telegram:', e.message));
    }
}

// Send to all configured notification recipients
/** Push device of `username` may get a message of `type`: door messages need the door right, chat messages
 *  the messages right, everything else the calendar right. Devices without a user (older versions) get all. */
function pushAllowed(username, type) {
    if (!username) return true;
    const user = db.getUser(username);
    if (!user) return false;
    const perms = permissions.forUser(user);
    const t = String(type || '');
    if (t.startsWith('nuki')) return permissions.can(perms, 'door');
    if (t.startsWith('guest_chat')) return permissions.can(perms, 'messages');
    if (t === 'invoice' || t.startsWith('invoice_')) return permissions.can(perms, 'invoices');
    if (t === 'expenses') return permissions.can(perms, 'finance');
    return permissions.can(perms, 'calendar');
}

async function sendToAllRecipients(message, opts = {}) {
    const allSettings = db.getAllSettings();
    let anySent = false;

    // WhatsApp Notifications
    let phones = [];
    const rawPhones = allSettings.wa_phones;
    if (Array.isArray(rawPhones)) {
        phones = rawPhones;
    } else {
        try { phones = JSON.parse(rawPhones || '[]'); } catch (e) {
            if (allSettings.wa_phone) phones = [allSettings.wa_phone];
        }
    }
    for (const phone of phones) {
        if (phone && String(phone).trim()) {
            if (await sendWhatsApp(String(phone).trim(), message)) anySent = true;
        }
    }

    // Telegram Notifications
    for (const id of telegramIds(allSettings)) {
        if (await sendTelegram(id, message, opts.tgKeyboard)) anySent = true;
    }

    // Web Push (installed web app on phones)
    try {
        if (await push.send(message, opts.type, { canReceive: pushAllowed })) anySent = true;
    } catch (e) {
        console.error('❌ Push Fehler:', e.message);
    }

    return anySent;
}

// 2FA Code Storage (in-memory, short-lived)
const pending2FA = new Map(); // sessionId -> { code, username, expiresAt }

// =======================
// 1c. SCHEDULED JOBS (Cron)
// =======================
const { parseEvents: parseIcalEvents } = require('./ical-events');

function formatDateDE(dateStr) {
    if (!dateStr) return '\u2014';
    const d = new Date(dateStr);
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// Job 1: iCal Polling (every 15 minutes) - Booking.com and Airbnb feeds
function getIcalFeeds(allSettings) {
    const feeds = [];
    const clean = v => (typeof v === 'string' ? v.trim() : '');
    if (clean(allSettings.booking_ical)) feeds.push({ source: 'Booking.com', url: clean(allSettings.booking_ical) });
    if (clean(allSettings.airbnb_ical)) feeds.push({ source: 'Airbnb', url: clean(allSettings.airbnb_ical) });
    return feeds;
}

const bookingMonitor = require('./booking-monitor')({
    db,
    axios,
    deleteNukiPin: (authId) => deleteNukiPin(authId),
    botLogic: require('./bot-logic'),
    formatDateDE: (d) => formatDateDE(d),
    notify: async (msg, type, opts = {}) => {
        const sent = await sendToAllRecipients(msg, { ...opts, type });
        db.logNotification(type, msg, sent ? 'sent' : 'failed');
    }
});

try {
    push.init();
} catch (e) {
    console.error('❌ Web-Push konnte nicht gestartet werden:', e.message);
}

async function pollIcalFeed(feed, todayYmd, adjusted) {
    // Booking.com/Airbnb links are public addresses: never fetch the home network or the server itself (safe-http.js)
    const response = await safeHttp.get(axios, feed.url, {
        timeout: 10000,
        maxContentLength: 5 * 1024 * 1024,
        headers: { 'User-Agent': 'RentalInvoice/1.0' }
    });
    // A calendar feed must be an iCal document - an error page or login redirect must never count as "no bookings"
    if (typeof response.data !== 'string' || !response.data.includes('BEGIN:VCALENDAR')) {
        throw new Error('Antwort ist kein iCal-Kalender (Link prüfen)');
    }
    // Every VEVENT counts on its own, even when the portal repeats a UID for several blocks
    const keepPlainUid = (uid, checkin, checkout) => {
        const b = db.getBookingByUid(uid);
        return !!b && b.checkin === checkin && b.checkout === checkout;
    };
    const list = parseIcalEvents(response.data, { keepPlainUid });
    let newCount = 0;
    let events = 0;
    const seen = new Set();
    const blocks = [];

    for (const ev of list) {
        events++;
        seen.add(ev.uid);

        const rawSummary = String(ev.summary || 'Buchung').substring(0, 500);
        // Airbnb exports blocked dates as "Airbnb (Not available)" - only "Reserved" are real stays.
        // The closed days still block the guest website's availability calendar.
        if (feed.source === 'Airbnb' && /not available/i.test(rawSummary)) {
            blocks.push({ checkin: ev.checkin, checkout: ev.checkout });
            continue;
        }

        const { checkin, checkout } = ev;
        const summary = feed.source === 'Airbnb' ? `Airbnb: ${rawSummary}` : rawSummary;

        const existing = db.getBookingByUid(ev.uid);
        // A direct booking from the guest website imported into the portal comes back as a block with the
        // exact same dates -> that is our own booking, not a new stay (no second door code)
        if (!existing && db.getDb().prepare("SELECT 1 FROM bookings WHERE source = 'Direkt' AND checkin = ? AND checkout = ?").get(checkin, checkout)) continue;
        const result = db.upsertBooking({
            uid: ev.uid,
            summary,
            checkin,
            checkout,
            description: String(ev.description || '').substring(0, 2000),
            source: feed.source
        });

        // Existing booking whose dates changed (booking modified, or corrected date parsing):
        // keep the already created door code in sync with the new period.
        if (existing && (existing.nuki_auth_id || existing.nuki_pin) && checkout >= todayYmd &&
            (existing.checkin !== checkin || existing.checkout !== checkout)) {
            try {
                const r = await require('./bot-logic').syncBookingCode(existing, { from: checkin, until: checkout });
                if (r.updated) adjusted.push(`${summary.split('(')[0].trim()}: ${formatDateDE(checkin)} – ${formatDateDE(checkout)}`);
                else console.warn(`⚠️ Türcode von Buchung ${existing.id} nicht mehr im Nuki-Schloss – Zeitraum nicht angepasst.`);
            } catch (ue) {
                console.warn(`⚠️ Nuki-Zeitraum für Buchung ${existing.id} konnte nicht angepasst werden:`, ue.message);
            }
        }

        if (result.inserted && !existing) {
            // Stays that are already over (old entries in a freshly connected feed) get no code and no message
            if (checkout < todayYmd) continue;
            // Further block of an entry the feed already listed under the same UID (e.g. a closed period
            // split into parts): it blocks the dates, but gets no second door code and no "new booking" message
            if (ev.uid !== ev.rawUid) continue;
            newCount++;

            // --- Brand New: Auto-Nuki PIN for iCal ---
            let pinMsg = '';
            let needsName = false;
            try {
                // Booking.com: guess guest name from summary (e.g., "Mustermann, Max (12345)")
                // Airbnb: no guest name in the feed -> unique placeholder per stay
                const guessedName = summary.split('(')[0].trim().replace('Buchung:', '').trim();
                const hasRealName = guessedName && !/not available|closed|reserved/i.test(guessedName);
                needsName = feed.source === 'Airbnb' || !hasRealName;
                const guestName = feed.source === 'Airbnb'
                    ? `Airbnb ${formatDateDE(checkin).slice(0, 6)}`
                    : (hasRealName ? guessedName : `Booking ${formatDateDE(checkin).slice(0, 6)}`);

                // Create Nuki PIN
                const nukiResult = await createNukiPin(checkin, checkout, guestName);

                if (nukiResult.success) {
                    // Find or create guest to link them
                    const guest = db.findOrCreateGuest(guestName, null, null);

                    // Update booking with PIN and GuestID
                    db.updateBookingNukiData(result.id, nukiResult.pin, nukiResult.authId);
                    // Also link guest_id
                    db.getDb().prepare('UPDATE bookings SET guest_id = ? WHERE id = ?').run(guest.id, result.id);

                    pinMsg = `\n🔑 Tür-Code: *${nukiResult.pin}* (ab ${botLogicShared.defaultFromTime()} Uhr)`;
                }
            } catch (ne) {
                console.warn('⚠️ Auto-Nuki PIN fehlgeschlagen:', ne.message);
            }

            // the booking sheet waits until name / screenshot are in, so it prints with the right data
            const printWaits = !!printJobs.queueBooking(result.id, 'portal');
            const printMsg = printWaits ? '\n🖨️ Ausdruck folgt, sobald du den Namen oder den Buchungs-Screenshot schickst.' : '';
            const msg = `🏠 *Neue Buchung (${feed.source})!*\n${summary}\n📅 ${formatDateDE(checkin)} – ${formatDateDE(checkout)}${pinMsg}${printMsg}`;
            // Calendars rarely contain the guest name -> offer to add it right from the Telegram message
            const tgRows = needsName
                ? [[{ text: '👤 Namen eintragen', callback_data: `nm:${result.id}` }]]
                : printWaits ? [[{ text: '📇 Anschrift / Screenshot', callback_data: `adr:${result.id}` }]] : [];
            // Not every check-in is at the usual time: the start of the door code can be changed right here
            if (pinMsg) tgRows.push([{ text: '🕒 Uhrzeit Türcode ändern', callback_data: `dt:${result.id}` }]);
            const tgKeyboard = tgRows.length ? { inline_keyboard: tgRows } : undefined;
            const sent = await sendToAllRecipients(msg, { tgKeyboard, type: 'new_booking' });
            db.logNotification('new_booking', msg, sent ? 'sent' : 'failed');
            await sendGuestMessageToTelegram(result.id);
        }
    }
    db.replaceCalendarBlocks(feed.source, blocks);
    return { newCount, events, seen };
}

let icalSyncRunning = false;

/**
 * Polls all configured calendars (Booking.com, Airbnb).
 * manual=true ignores the "notifications disabled" switch (used by the manual sync button / Telegram /sync).
 * Returns { busy, noFeeds, disabled, feeds:[{source, ok, events, newCount, error}], newCount, adjusted }
 */
async function runIcalSync({ manual = false } = {}) {
    if (icalSyncRunning) return { busy: true, feeds: [], newCount: 0, adjusted: [] };
    icalSyncRunning = true;
    try {
        const allSettings = db.getAllSettings();
        const feeds = getIcalFeeds(allSettings);
        if (feeds.length === 0) return { noFeeds: true, feeds: [], newCount: 0, adjusted: [] };
        if (!manual && allSettings.notifications_enabled === 'false') return { disabled: true, feeds: [], newCount: 0, adjusted: [] };

        console.log(`\ud83d\udcc5 iCal-Polling l\u00e4uft${manual ? ' (manuell)' : ''}...`);
        const adjusted = [];
        const todayYmd = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
        const results = [];
        let newCount = 0;

        // Each feed is isolated: an error in one calendar does not stop the other
        for (const feed of feeds) {
            try {
                const r = await pollIcalFeed(feed, todayYmd, adjusted);
                newCount += r.newCount;
                let cancelled = 0;
                try {
                    cancelled = (await bookingMonitor.processMissing(feed.source, r.seen)).cancelled || 0;
                } catch (me) {
                    console.error(`\u274c Storno-Erkennung (${feed.source}) Fehler:`, me.message);
                }
                results.push({ source: feed.source, ok: true, events: r.events, newCount: r.newCount, cancelled });
            } catch (fe) {
                console.error(`\u274c iCal-Polling (${feed.source}) Fehler:`, fe.message);
                results.push({ source: feed.source, ok: false, error: fe.message });
            }
        }

        try {
            await bookingMonitor.checkOverlaps();
        } catch (oe) {
            console.error('\u274c Doppelbuchungs-Prüfung Fehler:', oe.message);
        }

        if (adjusted.length > 0) {
            const adjMsg = `🔧 *Tür-Code-Zeitraum angepasst*\n${adjusted.map(a => '• ' + a).join('\n')}`;
            const adjSent = await sendToAllRecipients(adjMsg);
            db.logNotification('booking_adjusted', adjMsg, adjSent ? 'sent' : 'failed');
        }

        if (newCount > 0) {
            console.log(`\ud83c\udf89 ${newCount} neue Buchung(en) erkannt und benachrichtigt.`);
        }
        try {
            db.setSetting('ical_last_sync', { at: new Date().toISOString(), manual, feeds: results });
        } catch (se) { /* status only */ }
        return { feeds: results, newCount, adjusted };
    } finally {
        icalSyncRunning = false;
    }
}

cron.schedule('*/15 * * * *', () => {
    runIcalSync().catch(e => console.error('\u274c iCal-Polling Fehler:', e.message));
});

// Job 1b: delete expired door codes from the Nuki lock (hourly, plus once shortly after start)
//
// Nuki answers DELETE with 204 as soon as the *server* accepted the request; the entry stays in the
// list until the lock itself has synced the deletion. Therefore a delete is requested only once,
// remembered (setting `nuki_delete_requests`), retried after RETRY_MS and only reported again as
// "stuck" if the lock still has not removed it after STUCK_MS.
const NUKI_DELETE_RETRY_MS = 6 * 60 * 60 * 1000;
const NUKI_DELETE_STUCK_MS = 24 * 60 * 60 * 1000;
const NUKI_DELETE_FORGET_MS = 30 * 24 * 60 * 60 * 1000;

async function cleanupExpiredNukiCodes() {
    const settings = db.getAllSettings();
    const nuki = settings.nuki;
    if (!nuki || !nuki.token || !nuki.lockId) return { deleted: [], stuck: [], failed: 0, confirmed: 0 };

    const lockId = parseInt(nuki.lockId, 10) || nuki.lockId;
    const listRes = await axios.get(`https://api.nuki.io/smartlock/${lockId}/auth`, {
        headers: { 'Authorization': `Bearer ${nuki.token}`, 'Accept': 'application/json' },
        timeout: 15000
    });
    const auths = Array.isArray(listRes.data) ? listRes.data : [];

    const now = Date.now();
    const todayYmd = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
    const rawState = settings.nuki_delete_requests;
    // Deep copy: the entries are changed in place (warned, lastTry, gone). With a shallow copy those changes
    // also landed in rawState, the comparison below saw no difference and nothing was saved - so the
    // "stuck" warning was sent again every hour.
    const savedJson = JSON.stringify(rawState && typeof rawState === 'object' ? rawState : {});
    const state = JSON.parse(savedJson);
    const deleted = [];
    const stuck = [];
    let failed = 0;
    let confirmed = 0;

    // Requests the lock has completed (entry gone from the list) -> mark them done. They are kept for a
    // while because Nuki Web sometimes lists an already deleted code again; such a reappearing entry is
    // then only deleted again silently instead of being reported as a new expired code over and over.
    const liveIds = new Set(auths.map(a => String(a.id)));
    const liveCodes = new Set(auths.filter(a => a.code !== undefined && a.code !== null && String(a.code) !== '').map(a => String(a.code)));
    for (const id of Object.keys(state)) {
        const req = state[id];
        if (liveIds.has(id)) continue;
        if (!req || typeof req !== 'object') { delete state[id]; continue; }
        if (!req.gone) { req.gone = now; confirmed++; }
        else if (now - req.gone >= NUKI_DELETE_FORGET_MS) delete state[id];
    }

    for (const a of auths) {
        // Only keypad codes created by this system ("Gast: ...") whose validity has ended.
        // Codes without an end date or with other names (e.g. cleaning staff) are never touched.
        // Codes of a booking count too, even when renamed by hand in the admin.
        if (a.type !== 13 || !a.allowedUntilDate) continue;
        if (new Date(a.allowedUntilDate).getTime() >= now) continue;

        // Cross-check with the synced iCal booking: never delete while the booking still runs or lies ahead
        const booking = db.getDb().prepare(
            "SELECT id, checkout FROM bookings WHERE nuki_auth_id = ? OR (? != '' AND nuki_pin = ?) LIMIT 1"
        ).get(String(a.id), String(a.code || ''), String(a.code || ''));
        if (!booking && !/^gast|^airbnb/i.test(String(a.name || ''))) continue;
        if (booking && booking.checkout && booking.checkout > todayYmd) continue;

        const key = String(a.id);
        const req = state[key];
        const label = `${a.name} (bis ${formatDateDE(a.allowedUntilDate)})`;

        if (req) {
            // Delete already requested - waiting for the lock to sync (or the entry showed up again)
            if (req.gone) { delete req.gone; req.ts = now; req.warned = true; }
            if (now - req.ts >= NUKI_DELETE_STUCK_MS && !req.warned) {
                req.warned = true;
                stuck.push(label);
            }
            if (now - (req.lastTry || req.ts) < NUKI_DELETE_RETRY_MS) continue;
            try {
                await deleteNukiPin(a.id);
                req.lastTry = now;
            } catch (re) {
                req.lastTry = now;
                console.warn(`⚠️ Erneutes Löschen von Nuki-Code ${a.id} fehlgeschlagen:`, re.message);
            }
            continue;
        }

        try {
            await deleteNukiPin(a.id);
            state[key] = { ts: now, lastTry: now };
            if (booking) {
                db.clearNukiAuth(booking.id);
                db.getDb().prepare('UPDATE bookings SET nuki_pin = NULL WHERE id = ?').run(booking.id);
            }
            deleted.push(label);
            await new Promise(r => setTimeout(r, 500)); // be gentle with the Nuki API
        } catch (de) {
            failed++;
            console.warn(`⚠️ Nuki-Code ${a.id} konnte nicht gelöscht werden:`, de.message);
        }
    }

    // Past bookings whose code is no longer present in Nuki (deleted by hand or by the lock): drop the
    // stale reference. Also covers bookings that only kept the PIN (authId lookup failed on creation),
    // which otherwise stayed visible as "door code" forever.
    const stale = db.getDb().prepare(
        `SELECT id, nuki_auth_id, nuki_pin FROM bookings
         WHERE ((nuki_auth_id IS NOT NULL AND nuki_auth_id != '') OR (nuki_pin IS NOT NULL AND nuki_pin != ''))
           AND checkout < ?`
    ).all(todayYmd);
    for (const b of stale) {
        const authLive = b.nuki_auth_id && liveIds.has(String(b.nuki_auth_id));
        const pinLive = !b.nuki_auth_id && b.nuki_pin && liveCodes.has(String(b.nuki_pin));
        if (!authLive && !pinLive) {
            db.clearNukiAuth(b.id);
            db.getDb().prepare('UPDATE bookings SET nuki_pin = NULL WHERE id = ?').run(b.id);
        }
    }

    if (JSON.stringify(state) !== savedJson) db.setSetting('nuki_delete_requests', state);
    return { deleted, stuck, failed, confirmed };
}

async function runNukiCleanup() {
    try {
        const { deleted, stuck, failed, confirmed } = await cleanupExpiredNukiCodes();
        if (confirmed > 0) console.log(`✅ ${confirmed} Nuki-Code(s) vom Schloss entfernt (Löschung bestätigt).`);
        if (deleted.length > 0) {
            console.log(`🧹 Löschung von ${deleted.length} abgelaufenen Nuki-Code(s) angefordert.`);
            const msg = `🧹 *${deleted.length} abgelaufene${deleted.length === 1 ? 'r Türcode wird' : ' Türcodes werden'} gelöscht*\n${deleted.map(d => '• ' + d).join('\n')}\n_Nuki entfernt sie, sobald das Schloss synchronisiert hat. Die Codes sind bereits abgelaufen und nicht mehr nutzbar._`;
            const sent = await sendToAllRecipients(msg);
            db.logNotification('nuki_cleanup', msg, sent ? 'sent' : 'failed');
        }
        if (stuck.length > 0) {
            const msg = `⚠️ *Türcode nach 24 Stunden noch im Schloss*\n${stuck.map(d => '• ' + d).join('\n')}\nNuki konnte die Löschung noch nicht ausführen (Schloss/Bridge offline?). Bitte ggf. in der Nuki-App löschen. Der Code ist abgelaufen und nicht mehr nutzbar.`;
            const sent = await sendToAllRecipients(msg);
            db.logNotification('nuki_cleanup_stuck', msg, sent ? 'sent' : 'failed');
        }
        if (failed > 0) console.warn(`⚠️ ${failed} Nuki-Code(s) konnten nicht gelöscht werden (nächster Versuch in 1 Stunde).`);
        // Codes still called "Gast: Booking 12.03." although the guest has a real name -> rename them
        try {
            const { renamed, moved } = await require('./bot-logic').reconcileBookingCodes();
            if (renamed.length) console.log(`✏️ ${renamed.length} Türcode(s) umbenannt: ${renamed.join(', ')}`);
            if (moved.length) console.log(`🕚 ${moved.length} Türcode(s) auf 11 Uhr vorgezogen: ${moved.join(', ')}`);
        } catch (re) {
            console.warn('⚠️ Türcode-Namen konnten nicht abgeglichen werden:', re.message);
        }
    } catch (e) {
        console.error('❌ Nuki-Cleanup Fehler:', e.message);
    }
}

cron.schedule('10 * * * *', runNukiCleanup);

// Job 1c: detect first use of a guest's door code, then watch the lock (batteries, "not locked") - every 10 minutes
cron.schedule('*/10 * * * *', async () => {
    await bookingMonitor.checkArrivals().catch(e => console.error('\u274c Anreise-Erkennung Fehler:', e.message));
    await bookingMonitor.checkLock().catch(e => console.error('\u274c Schloss-Überwachung Fehler:', e.message));
});
setTimeout(runNukiCleanup, 90 * 1000);

// Running under PM2 without the watchdog (e.g. updated from the admin's update button, which does not run
// update.sh): start it once. WATCHDOG_AUTOSTART=0 in .env turns this off.
if (process.env.pm_id !== undefined && process.env.WATCHDOG_AUTOSTART !== '0') {
    setTimeout(() => {
        exec('pm2 jlist', { timeout: 20000, cwd: __dirname, maxBuffer: 20 * 1024 * 1024 }, (err, stdout) => {
            if (err) return; // pm2 not callable from here
            let list;
            try { const t = String(stdout); list = JSON.parse(t.slice(t.indexOf('['))); } catch (e) { return; }
            if (!Array.isArray(list) || list.some(p => p && p.name === 'beckhome-watchdog')) return;
            const script = path.join(__dirname, 'watchdog.js');
            exec(`pm2 start "${script}" --name beckhome-watchdog --cwd "${__dirname}" && pm2 save`, { timeout: 30000, cwd: __dirname }, (e2, out, errOut) => {
                if (e2) console.warn('⚠️ Server-Wächter konnte nicht gestartet werden:', String(errOut || e2.message).trim());
                else console.log('🛡️ Server-Wächter in PM2 gestartet (beckhome-watchdog)');
            });
        });
    }, 60 * 1000);
}

// Job 1d: is the server watchdog (own PM2 process, reports app/tunnel outages) still running? - every 10 minutes
cron.schedule('*/10 * * * *', () => {
    serverWatch.check(async (msg, type) => {
        const sent = await sendToAllRecipients(msg, { type });
        db.logNotification(type, msg, sent ? 'sent' : 'failed');
    }, { get: () => db.getSetting('watchdog_alert'), set: v => db.setSetting('watchdog_alert', v) })
        .catch(e => console.error('\u274c Server-Wächter-Prüfung Fehler:', e.message));
});

// Job 1e: daily encrypted backup (time + targets under Einstellungen -> Datensicherung, see BACKUP.md)
const backup = require('./backup');
backup.init({
    db,
    notify: (msg) => sendToAllRecipients(msg),
    telegram: () => ({ bot: tgBot, ids: telegramIds(db.getAllSettings()) })
});

// Job 2: Reminder Check (daily at 08:00)
cron.schedule('0 8 * * *', async () => {
    try {
        console.log('🧹 Nuki-Cleanup & Reminder Job läuft...');

        // 1. Expired Nuki codes are deleted by the hourly cleanup job (runNukiCleanup)
        await runNukiCleanup();

        // 1b. Double bookings that are still open -> remind once a day
        try {
            await bookingMonitor.remindOverlaps();
        } catch (oe) {
            console.error('\u274c Doppelbuchungs-Erinnerung Fehler:', oe.message);
        }

        // 2. Reminders (existing logic)
        // ...
        try {
            const allSettings = db.getAllSettings();
            const waPhone = allSettings.wa_phone;
            const notifyEnabled = allSettings.notifications_enabled;
            const reminderDays = parseInt(allSettings.reminder_days) || 2;

            if (notifyEnabled === 'false') return;

            console.log('\u23f0 Erinnerungs-Check l\u00e4uft...');
            const upcoming = db.getUpcomingBookings(reminderDays);

            for (const booking of upcoming) {
                const msg = `\u23f0 Erinnerung: ${booking.summary || 'Gast'} reist bald an!\n\ud83d\udcc5 Anreise: ${formatDateDE(booking.checkin)}\n\ud83d\udcc5 Abreise: ${formatDateDE(booking.checkout)}`;
                const sent = await sendToAllRecipients(msg);
                if (sent) {
                    db.markReminderSent(booking.id);
                }
                db.logNotification('reminder', msg, sent ? 'sent' : 'failed');
            }

            if (upcoming.length > 0) {
                console.log(`\u23f0 ${upcoming.length} Erinnerung(en) versendet.`);
            }
        } catch (e) {
            console.error('\u274c Reminder-Check Fehler:', e.message);
        }
    } catch (e) {
        console.error('\u274c Cron Job 2 Fehler:', e.message);
    }
});

// =======================
// Nuki Helpers
// =======================
/** Creates a keypad code; fromTime "HH:MM" (Berlin) = start on arrival day, else the default from Einstellungen → Nuki. */
async function createNukiPin(arrival, departure, guestName, fromTime) {
    return require('./bot-logic').createNukiPinDirect(arrival, departure, guestName, fromTime);
}

async function deleteNukiPin(authId) {
    const allSettings = db.getAllSettings();
    const nuki = allSettings.nuki;
    if (!nuki || !nuki.token || !nuki.lockId) throw new Error('Nuki-Zugangsdaten fehlen');

    await axios.delete(`https://api.nuki.io/smartlock/${nuki.lockId}/auth/${authId}`, {
        headers: {
            'Authorization': `Bearer ${nuki.token}`,
            'Accept': 'application/json'
        }
    });
    return { success: true };
}


console.log('\u2705 Cron-Jobs registriert (iCal Booking.com + Airbnb: alle 15 Min, Nuki-Cleanup: st\u00fcndlich, Reminder: t\u00e4glich 08:00)');

// =======================
// 2. SECURITY HEADERS (Helmet)
// =======================
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdnjs.cloudflare.com"], // Leaflet (map in the year review)
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "data:", "blob:", "https://tile.openstreetmap.org"], // map tiles of the year review
            connectSrc: ["'self'", "https://cdnjs.cloudflare.com"],
            frameSrc: ["https://www.google.com", "https://maps.google.com"], // map on the guest website (loads only after a click)
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            upgradeInsecureRequests: null
        }
    },
    crossOriginEmbedderPolicy: false,
    // Browsers only honour HSTS over https (beckhome.cloud, admin.beckhome.cloud), plain http in the home network is
    // unaffected. No includeSubDomains: other names of the domain (mail server …) stay as they are.
    hsts: { maxAge: 180 * 24 * 60 * 60, includeSubDomains: false },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));

// =======================
// 0. Init & Config
// =======================
console.log(`🏠 RentalInvoice v${packageJson.version}`);

// =======================
// 3. RATE LIMITING
// =======================
const globalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Zu viele Anfragen. Bitte warten.' },
    // The guest Wi-Fi router (openNDS authmon) polls /wlan about once a second from the house's shared IP;
    // those requests are checked by gateway hash / HMAC in wifi-portal.js and must never get a 429.
    // Logged-in admins are not counted here (apiLimiter below has a per-user limit): one page load of the admin
    // alone makes 30–40 requests, so after a minute of clicking around everything (saving settings, login) got a 429.
    // Static files (scripts, styles, pictures, fonts, video) are not counted either.
    skip: (req) => /^\/(gast\/)?wlan\.?$/.test(req.path)
        || !!(req.session && req.session.user)
        || (req.method === 'GET' && STATIC_ASSET_RE.test(req.path))
});
const STATIC_ASSET_RE = /^\/(icons\/|hintergrund-video\/)|\.(js|css|png|jpe?g|webp|svg|ico|woff2?|ttf|webmanifest|mp4|webm)$/i;

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Zu viele Login-Versuche. Bitte warte 15 Minuten.' },
    skipSuccessfulRequests: true
});

// Counted per logged-in user (not per IP: behind the tunnel or in the home network several people can share one),
// with room for the admin's polling and page changes; without a login per IP as before.
const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: (req) => (req.session && req.session.user ? 600 : 120),
    keyGenerator: (req) => (req.session && req.session.user && req.session.user.id != null
        ? 'user:' + req.session.user.id : ipKeyGenerator(req.ip || '')),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'API Rate-Limit erreicht. Bitte warten.' }
});

// =======================
// 4. MIDDLEWARE
// =======================
app.use(bodyParser.json({ limit: '10mb' }));
app.use(cookieParser());

const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) {
    console.warn('⚠️  Kein SESSION_SECRET in .env gesetzt! Zufälliger Key wird verwendet.');
}

// Logins live in SQLite so they survive restarts. "Angemeldet bleiben" extends a session to 30 days,
// otherwise it ends after 8 hours without activity (rolling: every request extends it).
const SESSION_MS = 8 * 60 * 60 * 1000;
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const sessionMiddleware = session({
    secret: sessionSecret,
    name: '__sid',
    store: require('./session-store')(session, db),
    resave: false,
    rolling: true,
    saveUninitialized: false,
    cookie: {
        // 'auto': secure cookie over https (domain via Cloudflare/proxy), still works over http in the home network
        secure: 'auto',
        httpOnly: true,
        sameSite: 'strict',
        maxAge: SESSION_MS
    }
});
app.use(sessionMiddleware);
// After the session: the global limit leaves logged-in admins out (see globalLimiter)
app.use(globalLimiter);

function startUserSession(req, user, remember) {
    req.session.user = user;
    req.session.cookie.maxAge = remember ? REMEMBER_MS : SESSION_MS;
}

app.disable('x-powered-by');

// Behind a reverse proxy or tunnel (nginx, Caddy, cloudflared …) every request arrives from the proxy's address.
// Trusting proxies on this machine and in the local network gives rate limits and logs the visitor's real IP
// (otherwise one visitor's failed logins lock out everyone). Override with TRUST_PROXY in .env, e.g. "1" or "false".
const trustProxy = process.env.TRUST_PROXY;
app.set('trust proxy', trustProxy === undefined || trustProxy === '' ? 'loopback, linklocal, uniquelocal'
    : trustProxy === 'false' ? false : trustProxy === 'true' ? true : /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);

// Answers of the API (logins, settings, bookings …) must never come from a cache: not from the browser and not from
// Cloudflare in front of admin.beckhome.cloud (a "Cache Everything" rule would hand one user's /api/me or an old
// /api/settings to the next request). Routes that want caching (e.g. /api/live) set their own header afterwards.
function noStore(res) {
    res.set('Cache-Control', 'no-store, private');
    res.set('CDN-Cache-Control', 'no-store');
    res.set('Cloudflare-CDN-Cache-Control', 'no-store');
}
app.use((req, res, next) => {
    if (/^\/(gast\/)?api\//i.test(req.path)) noStore(res);
    next();
});

// =======================
// 5. AUTHENTICATION
// =======================
function ensureAuthenticated(req, res, next) {
    const whitelist = ['/api/login', '/api/login/verify', '/api/login/recover', '/api/health'];
    if (whitelist.includes(req.path)) return next();

    if (req.session && req.session.user) return next();

    if (req.path === '/' || req.path === '/index.html') return next();

    const allowedLoginAssets = ['/styles.css', '/app.js'];
    if (allowedLoginAssets.includes(req.path)) return next();

    if (req.path.startsWith('/api/')) {
        return res.status(401).json({ error: 'Nicht authentifiziert' });
    }

    return res.status(404).send('Not Found');
}

// =======================
// 6. PUBLIC STATIC FILES (NO AUTH REQUIRED)
// =======================
// Serve welcome.html without authentication for TV Kiosk mode
// Only for the paired TV box (cookie from the app) or a logged-in admin (preview in Settings → TV-Box).
app.get('/welcome.html', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!tvboxViewAllowed(req)) {
        return res.status(403).type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
            + '<title>Nur für die TV-Box</title><body style="font-family:sans-serif;padding:2rem;max-width:32rem;margin:auto">'
            + '<h1>Nur für die TV-Box</h1><p>Diese Seite zeigt nur die gekoppelte TV-Box in der Ferienwohnung. '
            + 'Als Gastgeber siehst du die Vorschau im Admin unter Einstellungen → TV-Box.</p></body>');
    }
    res.sendFile(path.join(PUBLIC_DIR, 'welcome.html'));
});

// TV-Box app self-update. The box asks here which app version the host has approved
// (Settings → TV-Box) and reports its own version. Public like /api/welcome: no secrets,
// only version numbers and the public GitHub download link.
app.get('/api/tv-app', (req, res) => {
    try {
        const v = parseInt(req.query.v, 10);
        // Version and "last seen" of the box: once a box is paired only from that box (its sync reports them too),
        // otherwise anyone could make the admin show a made-up version / an online box
        const recordable = !db.getSetting('tvbox_paired') || tvboxDeviceAuthorized(req);
        if (recordable && Number.isFinite(v) && v > 0) {
            const prev = db.getSetting('tvbox_device') || {};
            const now = Date.now();
            // Write at most every 10 minutes or when the version changes
            if (prev.versionCode !== v || !prev.lastSeen || now - prev.lastSeen > 10 * 60 * 1000) {
                db.setSetting('tvbox_device', {
                    versionCode: v,
                    versionName: String(req.query.n || '').slice(0, 20),
                    lastSeen: now
                });
            }
        }
        const approved = db.getSetting('tvbox_approved');
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, approved: approved && approved.versionCode ? approved : null });
    } catch (e) {
        res.status(500).json({ success: false });
    }
});

// TV-Box remote control. The box calls this every minute with its own random device id + key
// (generated on the box). Only after the host paired it in Settings → TV-Box does it get the
// configuration (PIN, kiosk on/off, idle time) and remote commands. Unknown boxes are only
// listed as "waiting for pairing".
const TVBOX_COMMANDS = ['show_welcome', 'reload', 'open_settings', 'reboot', 'update_check'];
const TVBOX_DEFAULT_CONFIG = { kiosk: true, idleHours: 4, adminPin: '' };
let tvboxLive = null; // last status report (in memory, the DB copy is written at most every 10 min)
// Boxes waiting for pairing: deviceId -> { keyHash, code, model, ip, versionName, firstSeen, lastSeen }.
// In memory only: an unpaired box asks every few seconds, so after a restart it is back at once.
const tvboxPending = new Map();

/** Request comes from the paired TV box (cookie "tvbox_auth" = deviceId.key, set by the app). */
function tvboxDeviceAuthorized(req) {
    const paired = db.getSetting('tvbox_paired');
    const raw = String((req.cookies && req.cookies.tvbox_auth) || req.get('x-tvbox-auth') || '');
    const dot = raw.lastIndexOf('.');
    if (!paired || !paired.keyHash || dot < 1) return false;
    const id = raw.slice(0, dot), key = raw.slice(dot + 1);
    if (id !== paired.deviceId || !/^[a-f0-9]{64}$/.test(key)) return false;
    const h = crypto.createHash('sha256').update(key).digest();
    return crypto.timingSafeEqual(h, Buffer.from(paired.keyHash, 'hex'));
}
/** Welcome screen: only the paired box, or a logged-in admin (preview). */
function tvboxViewAllowed(req) {
    return !!(req.session && req.session.user) || tvboxDeviceAuthorized(req);
}

// Fernwartung: ws-scrcpy over an ADB tunnel the box opens itself (see tv-remote.js, tools/tv-fernwartung.sh)
const tvRemote = require('./tv-remote')({
    db, permissions, sessionMiddleware,
    deviceAuthorized: (req) => tvboxDeviceAuthorized(req),
    isAdminHost: (req) => { const g = guestDomain(); return !g || requestHost(req) !== g.host; }
});

// Own app tiles on the welcome screen: the box reports its installed apps, the host picks some (tv-apps.js)
const tvApps = require('./tv-apps')({ db });
// Apps as APK onto the box: upload in the admin, the box downloads and installs (tv-apk.js)
const tvApk = require('./tv-apk')({ db, express, addTile: pkg => tvApps.addTile(pkg), hasTile: pkg => tvApps.hasTile(pkg) });

function tvboxConfig() {
    return { ...TVBOX_DEFAULT_CONFIG, ...(db.getSetting('tvbox_config') || {}) };
}

app.post('/api/tv-box/sync', (req, res) => {
    try {
        const b = req.body || {};
        const id = String(b.deviceId || '');
        const key = String(b.key || '');
        if (!/^[a-f0-9-]{16,64}$/.test(id) || !/^[a-f0-9]{64}$/.test(key)) {
            return res.status(400).json({ success: false });
        }
        const keyHash = crypto.createHash('sha256').update(key).digest('hex');
        const paired = db.getSetting('tvbox_paired');
        const now = Date.now();
        const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
        const status = {
            deviceId: id,
            versionCode: parseInt(b.versionCode, 10) || 0,
            versionName: clip(b.versionName, 20),
            model: clip(b.model, 60),
            android: clip(b.android, 20),
            ip: clip(b.ip, 45),
            kioskActive: !!b.kioskActive,
            deviceOwner: !!b.deviceOwner,
            keyWatch: !!b.keyWatch,
            onWelcome: !!b.onWelcome,
            screenOn: b.screenOn !== false,
            idleMinutes: Math.max(0, parseInt(b.idleMinutes, 10) || 0),
            ackSeq: parseInt(b.ackSeq, 10) || 0,
            configVersion: parseInt(b.configVersion, 10) || 0,
            // network printers the box found in the WLAN (IPP/AirPrint via mDNS), for Settings → Drucker
            printers: (Array.isArray(b.printers) ? b.printers : []).slice(0, 10).map(x => ({
                name: clip(x && x.name, 80), host: clip(x && x.host, 64),
                port: parseInt(x && x.port, 10) || 631, path: clip(x && x.path, 100)
            })).filter(x => x.host),
            printError: clip(b.printError, 200),
            adbLocal: b.adbLocal === undefined ? null : !!b.adbLocal, // port 5555 open on the box (Fernwartung)
            lastSeen: now
        };
        res.set('Cache-Control', 'no-store');

        const isPaired = paired && paired.deviceId === id
            && crypto.timingSafeEqual(Buffer.from(paired.keyHash, 'hex'), Buffer.from(keyHash, 'hex'));
        if (!isPaired) {
            const code = String(b.pairCode || '');
            for (const [k, v] of tvboxPending) if (now - v.lastSeen > 15 * 60 * 1000) tvboxPending.delete(k);
            // Waiting list for pairing: at most 3 boxes per sender address and 200 in all, so one visitor can no
            // longer fill the list with made-up boxes (before: 20 in all, after that the real box could not be paired)
            const from = req.ip || '';
            const perIp = [...tvboxPending.values()].filter(v => v.from === from && v.deviceId !== id).length;
            if (/^[0-9]{6}$/.test(code) && (tvboxPending.has(id) || (tvboxPending.size < 200 && perIp < 3))) {
                const prev = tvboxPending.get(id);
                tvboxPending.set(id, { deviceId: id, keyHash, code, model: status.model, ip: status.ip, from,
                    versionName: status.versionName, firstSeen: prev && prev.keyHash === keyHash ? prev.firstSeen : now, lastSeen: now });
                if (!prev) liveEvents.changed('tvbox_pending'); // a new box waits for pairing
            }
            return res.json({ success: true, paired: false });
        }

        tvboxLive = status;
        liveEvents.changed('tvbox_live'); // open TV-Box page shows online/screen state right away
        let appsHash = '';
        try { appsHash = tvApps.fromBox(b); } catch (e) { console.error('TV-Box Apps:', e.message); }
        try { tvApk.fromBox(b.apkJob); } catch (e) { console.error('TV-Box APK:', e.message); }
        const prevDev = db.getSetting('tvbox_device') || {};
        if (prevDev.versionCode !== status.versionCode || !prevDev.lastSeen || now - prevDev.lastSeen > 10 * 60 * 1000) {
            db.setSetting('tvbox_device', { versionCode: status.versionCode, versionName: status.versionName, lastSeen: now });
        }
        const cfg = tvboxConfig();
        const cmd = db.getSetting('tvbox_command');
        res.json({
            success: true,
            paired: true,
            config: { version: cfg.version || 0, kiosk: cfg.kiosk !== false, idleHours: cfg.idleHours, adminPin: cfg.adminPin || '' },
            welcome: (() => { try { return welcomeData(); } catch (e) { return null; } })(), // offline copy on the box
            apkInstall: (() => { try { return tvApk.forBox(); } catch (e) { return null; } })(), // APK uploaded in the admin
            appsHash, // box resends its app list when this differs from its own
            remote: tvRemote.syncInfo(), // Fernwartung: tunnel to the box's ADB (tv-remote.js)
            command: cmd && cmd.seq > status.ackSeq && now - cmd.createdAt < 24 * 60 * 60 * 1000 ? { seq: cmd.seq, type: cmd.type } : null,
            print: (() => { try { return printJobs.forBox(); } catch (e) { console.error('Druckaufträge:', e.message); return null; } })()
        });
    } catch (e) {
        console.error('TV-Box sync:', e.message);
        res.status(500).json({ success: false });
    }
});

// Automatic printing of new bookings: the paired box fetches the sheet as PDF and prints it in the
// apartment's network (see print-jobs.js). Public paths, checked with the box's own key.
const printJobs = require('./print-jobs')({
    db, puppeteer,
    notify: async (msg, type) => {
        const sent = await sendToAllRecipients(msg);
        db.logNotification(type, msg, sent ? 'sent' : 'failed');
    },
    isPlaceholderName: (n) => require('./bot-logic').isPlaceholderGuestName(n),
    nightsBetween: (a, b) => nightsBetween(a, b),
    formatDateDE: (d) => formatDateDE(d),
    wifiFor: (bookingId) => guestWifi.printView(bookingId),
    wifiCardHtml: (codeId) => guestWifi.portalCardHtml(codeId)
});
printJobs.registerBoxRoutes(app, { authorized: tvboxDeviceAuthorized, limiter: apiLimiter });
tvApk.registerBoxRoutes(app, { authorized: tvboxDeviceAuthorized, limiter: apiLimiter });
// Portal bookings print once the name / Telegram screenshot is in (applyGuestName, address dialog)
require('./bot-logic').onGuestData((bookingId) => printJobs.releaseBooking(bookingId));
cron.schedule('*/15 * * * *', () => {
    printJobs.checkStale().catch(e => console.error('Druck-Prüfung:', e.message));
});

// Farewell on departure day + towel button on the TV, see tv-guest.js
const tvGuest = require('./tv-guest')({
    notify: async (msg, type) => {
        const sent = await sendToAllRecipients(msg, { type });
        db.logNotification(type, msg, sent ? 'sent' : 'failed');
        return sent;
    },
    berlinToday: () => berlinToday(),
    formatDateDE: (d) => formatDateDE(d)
});

// Notices for the guest on the TV ("Morgen wird der Rasen gemäht"), via Telegram /tv or Settings → TV-Box, see tv-notices.js
function tvCurrentGuest() {
    const s = db.getAllSettings();
    const c = tvGuest.pickCurrent(loadBookingRows(), s.site && s.site.checkout_time);
    return c ? { id: c.id, name: c.name || '', lang: guestLang.langOrDe(c) } : null;
}
const tvNotices = require('./tv-notices')({
    berlinToday: () => berlinToday(),
    current: tvCurrentGuest,
    // "OK, verstanden" on the TV: short message to the chat that sent it, otherwise to everyone
    notifyRead: async (n) => {
        const short = n.text.length > 80 ? n.text.slice(0, 80) + '…' : n.text;
        const time = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date());
        const msg = `👀 TV-Hinweis gelesen${n.guest ? ` von ${n.guest}` : ''} um ${time} Uhr:\n„${short}“`;
        if (n.chatId && tgBot && db.isTelegramIdAuthorized(n.chatId)) {
            await tgBot.sendMessage(n.chatId, msg, { disable_notification: true });
        } else {
            await sendToAllRecipients(msg, { type: 'tv_notice' });
        }
        db.logNotification('tv_notice', msg, 'sent');
    },
    // Optional translation into the guest's language with the Claude key of the receipt recognition
    translator: {
        available: () => { try { const a = receipts.getConfig().ai; return !!(a && a.enabled && a.apiKey); } catch (e) { return false; } },
        run: async (text, langName) => {
            const Anthropic = require('@anthropic-ai/sdk');
            const client = new Anthropic({ apiKey: receipts.getConfig().ai.apiKey, maxRetries: 1, timeout: 20000 });
            const m = await client.messages.create({
                model: 'claude-haiku-5-5',
                max_tokens: 600,
                system: `You translate short notices from a holiday apartment host to the guest. Translate the German text into ${langName}. Keep it polite and natural, keep names, times and numbers. Reply with the translation only.`,
                messages: [{ role: 'user', content: text }]
            });
            const t = (m.content || []).find(b => b.type === 'text');
            return t ? t.text.trim() : null;
        }
    }
});

// Public, minimal data for the TV welcome screen (no door codes, no invoices). The guest WLAN only while a guest stays
// and only when "Auf dem Fernseher zeigen" is on (Webseite → WLAN): with the FRITZ!Box it is that guest's own password.
// Name mode via setting welcome_name_mode: 'first' (default) | 'full' | 'none'
function welcomeData() {
    const s = db.getAllSettings();
    const today = berlinToday();
    const mode = ['first', 'full', 'none'].includes(s.welcome_name_mode) ? s.welcome_name_mode : 'first';
    const current = tvGuest.pickCurrent(loadBookingRows(), s.site && s.site.checkout_time);
    let name = '';
    if (current && current.name && mode !== 'none') {
        const parts = current.name.trim().split(/\s+/);
        name = mode === 'full' ? current.name : parts[0];
    }
    return {
        ...tvGuest.welcomeExtras(current), // farewell on departure day, towel button (tv-guest.js)
        success: true, today,
        guest: current ? { name, checkin: current.checkin, checkout: current.checkout, departureToday: current.checkout === today } : null,
        phone: (s.vermieter && s.vermieter.telefon) || '',
        checkinTime: (s.site && s.site.checkin_time) || '', checkoutTime: (s.site && s.site.checkout_time) || '',
        title: (s.site && s.site.title) || '',
        wifi: current ? guestWifi.tvView() : null,
        lang: current ? guestLang.langOrDe(current) : 'de',
        video: siteVideo.publicInfo('tv'),
        apps: tvApps.welcomeTiles(), // own tiles next to "Fernsehen schauen" (Settings → TV-Box)
        notices: tvNotices.forTv(current, current ? guestLang.langOrDe(current) : 'de')
    };
}

app.get('/api/welcome', (req, res) => {
    if (!tvboxViewAllowed(req)) return res.status(403).json({ success: false, error: 'Nur für die TV-Box' });
    try {
        res.set('Cache-Control', 'no-store');
        res.json(welcomeData());
    } catch (e) {
        res.status(500).json({ success: false });
    }
});

// App icons for the own tiles (box and admin); many small requests at once, so an own limit
const appIconLimiter = rateLimit({ windowMs: 60 * 1000, max: 400, standardHeaders: true, legacyHeaders: false });
tvApps.registerPublicRoutes(app, { allowed: tvboxViewAllowed, limiter: appIconLimiter });

// "Neue Handtücher" on the TV (see tv-guest.js): paired box or admin preview, at most every 30 min per booking
const towelLimiter = rateLimit({ windowMs: 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false });
tvGuest.registerRoutes(app, {
    allowed: tvboxViewAllowed,
    isAdmin: req => !!(req.session && req.session.user) && !tvboxDeviceAuthorized(req),
    current: () => { const s = db.getAllSettings(); return tvGuest.pickCurrent(loadBookingRows(), s.site && s.site.checkout_time); },
    limiter: towelLimiter
});

// TV notices: quick check every minute (only the notices, so a /tv message shows up fast) + "OK, verstanden"
const noticeLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false });
app.get('/api/tv-box/notices', noticeLimiter, (req, res) => {
    if (!tvboxViewAllowed(req)) return res.status(403).json({ success: false });
    try {
        const cur = tvCurrentGuest();
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, notices: tvNotices.forTv(cur, cur ? cur.lang : 'de') });
    } catch (e) {
        res.status(500).json({ success: false });
    }
});
tvNotices.registerRoutes(app, {
    allowed: tvboxViewAllowed,
    isAdmin: req => !!(req.session && req.session.user) && !tvboxDeviceAuthorized(req),
    limiter: noticeLimiter
});

// Live tips (weather, events, opening hours) for the TV welcome screen and "Meine Buchung", see local-live.js.
// Registered before the guest-domain rewrite, so /api/live also answers on the guest host (TV box, root mode).
const localLive = require('./local-live')({ db, axios, ical: require('node-ical') });
const liveLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });
app.get('/api/live', liveLimiter, localLive.publicHandler);
app.get('/gast/api/live', liveLimiter, localLive.publicHandler);
app.get('/live-icons.js', (req, res) => { res.set('Cache-Control', 'public, max-age=3600'); res.sendFile(path.join(__dirname, 'guest-site', 'live-icons.js')); });
app.get('/guest-i18n.js', (req, res) => { res.set('Cache-Control', 'public, max-age=3600'); res.sendFile(path.join(__dirname, 'guest-site', 'i18n.js')); });

// Web app (PWA) files: browsers and the OS fetch them without the session cookie
app.get('/sw.js', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(PUBLIC_DIR, 'sw.js'));
});
app.get('/manifest.webmanifest', (req, res) => {
    res.type('application/manifest+json');
    res.sendFile(path.join(PUBLIC_DIR, 'manifest.webmanifest'));
});
app.use('/icons', express.static(path.join(PUBLIC_DIR, 'icons'), { maxAge: '7d' }));

// Admin page and its script/styles. index.html links app.js and styles.css with a hash of their content
// (app.js?v=3f9c…), so after an update the browser and Cloudflare always fetch the new files: before, the fixed
// "?v=4.2" let an old app.js from a cache run against a new page (login without reaction, settings not loaded).
// Browsers still keep the files, but ask the server each time (no-cache → 304 when unchanged, so it stays fast).
const adminAssetVersion = (() => {
    const cache = {};
    return (file) => {
        const full = path.join(PUBLIC_DIR, file);
        try {
            const st = fs.statSync(full);
            const c = cache[file];
            if (c && c.mtime === st.mtimeMs && c.size === st.size) return c.v;
            const v = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 12);
            cache[file] = { mtime: st.mtimeMs, size: st.size, v };
            return v;
        } catch (e) { return packageJson.version; }
    };
})();
function sendAdminIndex(req, res) {
    let html;
    try { html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8'); } catch (e) { return res.status(500).send('index.html fehlt'); }
    html = html.replace(/(["'])(\/?)(app\.js|styles\.css)(\?v=[^"']*)?\1/g, (m, q, slash, file) => `${q}/${file}?v=${adminAssetVersion(file)}${q}`);
    res.set('Cache-Control', 'no-cache, private');
    res.set('CDN-Cache-Control', 'no-store');
    res.set('Cloudflare-CDN-Cache-Control', 'no-store');
    res.type('html').send(html);
}
const adminAssetOptions = {
    etag: true,
    lastModified: true,
    setHeaders: (res) => {
        res.set('Cache-Control', 'no-cache');
        res.set('CDN-Cache-Control', 'no-store');
        res.set('Cloudflare-CDN-Cache-Control', 'no-store');
    }
};
// Serve CSS and JS files without authentication
app.use('/styles.css', express.static(path.join(PUBLIC_DIR, 'styles.css'), adminAssetOptions));
app.use('/app.js', express.static(path.join(PUBLIC_DIR, 'app.js'), adminAssetOptions));

let guestChat = null; // created below, the guest pages ask it for the WhatsApp button
let arrivalGuide = null; // created below, "Meine Buchung" asks it for the tab Ankunft
// WLAN für Gäste: own password per booking via the FRITZ!Box, or the fixed one from Webseite → Inhalte (see wifi.js)
let guestPortalRef = null;
const guestWifi = require('./wifi')({
    db, axios, qrcode,
    botLogic: require('./bot-logic'),
    getSite: () => guestPortalRef.getSite(),
    guestBooking: (sess) => guestPortalRef.guestBooking(sess),
    chatButton: (booking) => guestChat ? guestChat.guestButton(booking) : null,
    telegram: { bot: () => tgBot, ids: () => telegramIds(db.getAllSettings()) },
    berlinToday: () => berlinToday(),
    addDays: (ymd, n) => addDays(ymd, n),
    formatDateDE: (d) => formatDateDE(d),
    // Start page after the WLAN login: towel button and check-out hints like on the TV (tv-guest.js)
    home: {
        towels: () => tvGuest.getConfig().towels,
        departure: () => { const c = tvGuest.getConfig(); return c.farewell ? { hints: c.hints, message: c.message } : null; },
        requestTowels: (b) => {
            const g = b.guest_id ? db.getGuestById(b.guest_id) : null;
            return tvGuest.requestTowels({ id: b.id, name: g && !require('./bot-logic').isPlaceholderGuestName(g.name) ? g.name : '', checkin: b.checkin, checkout: b.checkout }, { source: 'wlan' });
        }
    }
});
// Background video of the apartment (muted loop, slightly blurred) for the guest pages and the TV, see site-video.js.
// Served before the guest-domain rewrite, so the TV box gets it on the guest host too.
const siteVideo = require('./site-video')({ db, express });
app.get('/hintergrund-video/:file', siteVideo.serveFile);
app.get('/bg-video.js', (req, res) => { res.set('Cache-Control', 'public, max-age=3600'); res.sendFile(path.join(__dirname, 'guest-site', 'bg-video.js')); });

// Public guest website (description, availability, booking requests, guest login + status)
const guestPortal = require('./guest-portal')({
    videoFor: (where) => siteVideo.publicInfo(where),
    express, rateLimit, db, nodemailer, multer,
    botLogic: require('./bot-logic'),
    notify: async (msg, type) => {
        const sent = await sendToAllRecipients(msg);
        db.logNotification(type, msg, sent ? 'sent' : 'failed');
    },
    chatButton: (booking) => guestChat ? guestChat.guestButton(booking) : null,
    arrivalFor: (booking, pin) => arrivalGuide ? arrivalGuide.guestView(booking, pin) : null,
    wifiFor: (booking) => guestWifi.guestView(booking),
    createNukiPin: (arrival, departure, name) => createNukiPin(arrival, departure, name),
    deleteNukiPin: (authId) => deleteNukiPin(authId),
    onNewBooking: (bookingId) => printJobs.queueBooking(bookingId, 'direct'),
    berlinToday: () => berlinToday(),
    addDays: (ymd, n) => addDays(ymd, n),
    nightsBetween: (a, b) => nightsBetween(a, b),
    formatDateDE: (d) => formatDateDE(d)
});

guestPortalRef = guestPortal;
guestWifi.startScheduler();

// Emergency door opening for guests (QR code at the door, see emergency-door.js)
const emergencyDoor = require('./emergency-door')({
    express, rateLimit, db, qrcode,
    botLogic: require('./bot-logic'),
    getSite: () => guestPortal.getSite(),
    guestBooking: (sess) => guestPortal.guestBooking(sess),
    formatDateDE: (d) => formatDateDE(d),
    notify: async (msg, type) => {
        const sent = await sendToAllRecipients(msg, { type });
        db.logNotification(type, msg, sent ? 'sent' : 'failed');
    }
});
// Ready-to-copy guest message for Telegram + personal direct link without login (see guest-message.js)
const guestMessage = require('./guest-message')({
    express, rateLimit, db, emergencyDoor,
    botLogic: require('./bot-logic'),
    getSite: () => guestPortal.getSite(),
    ensureGuestCodes: () => guestPortal.ensureGuestCodes(),
    berlinToday: () => berlinToday(),
    addDays: (ymd, n) => addDays(ymd, n)
});
// Online-Meldeschein on "Meine Buchung" (see meldeschein.js)
const meldeschein = require('./meldeschein')({
    express, rateLimit, db,
    botLogic: require('./bot-logic'),
    getSite: () => guestPortal.getSite(),
    guestBooking: (sess) => guestPortal.guestBooking(sess),
    berlinToday: () => berlinToday(),
    nightsBetween: (a, b) => nightsBetween(a, b),
    formatDateDE: (d) => formatDateDE(d),
    notify: async (msg, type) => {
        const sent = await sendToAllRecipients(msg, { type });
        db.logNotification(type, msg, sent ? 'sent' : 'failed');
    }
});
// Guest chat: WhatsApp + SMS with guests in the admin (see guest-chat.js)
// Optional packages for reading guest e-mails (IMAP); without them the chat still sends e-mails
let imapPkg = null, mailParserPkg = null;
try { imapPkg = require('imapflow'); mailParserPkg = require('mailparser'); } catch (e) { console.warn('⚠️ imapflow/mailparser fehlen (npm install): Gast-E-Mails werden nicht abgerufen'); }
guestChat = require('./guest-chat')({
    express, rateLimit, db, push, guestMessage, imap: imapPkg, mailParser: mailParserPkg,
    botLogic: require('./bot-logic'),
    getSite: () => guestPortal.getSite(),
    berlinToday: () => berlinToday(),
    formatDateDE: (d) => formatDateDE(d),
    telegram: { bot: () => tgBot, ids: () => telegramIds(db.getAllSettings()) },
    wa: {
        status: () => ({ ready: waReady, number: (waReady && waClient && waClient.info && waClient.info.wid && waClient.info.wid.user) || '' }),
        chatIdFor: async (phone) => {
            if (!waReady || !waClient) throw new Error('WhatsApp ist nicht verbunden');
            return waChatIdFor(phone);
        },
        send: async (chatId, text) => {
            if (!waReady || !waClient) throw new Error('WhatsApp ist nicht verbunden');
            const m = await waClient.sendMessage(chatId, text);
            return m && m.id ? m.id._serialized : null;
        }
    }
});
// Own domain for the guest website, from "Öffentliche Adresse" under Webseite → Einrichtung:
// - https://beckhome.cloud      → the website lives at the root of that host (beckhome.cloud/, /meine-buchung …);
//   requests are mapped to /gast internally, old /gast/… links (QR code, iCal, e-mails) keep working.
// - https://beckhome.cloud/gast → the bare domain redirects to /gast/.
// The admin stays on any other host name (admin.beckhome.cloud, IP).
function guestDomain() {
    try {
        const u = guestPortal.getSite().public_url;
        if (!u) return null;
        const url = new URL(u);
        return { host: url.hostname.toLowerCase(), root: url.pathname.replace(/\/+$/, '') === '' };
    } catch (e) { return null; }
}
// Host name of the request from the Host header only. req.hostname would prefer X-Forwarded-Host (trusted proxy),
// which a visitor can set himself: "beckhome.cloud" + "X-Forwarded-Host: admin.beckhome.cloud" would reach the
// admin API past Cloudflare Access. cloudflared passes the real host name in Host.
function requestHost(req) {
    return String(req.headers.host || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}
app.use((req, res, next) => {
    const g = guestDomain();
    if (!g || requestHost(req) !== g.host) return next();
    const p = req.path;
    const qs = req.url.slice(req.path.length);
    if (p === '/api/health') return next(); // server watchdog checks the domain through the tunnel
    if (!g.root) {
        if (req.method === 'GET' && (p === '/' || p === '/index.html')) return res.redirect(302, '/gast/');
        if (p === '/gast' || p.startsWith('/gast/')) return next();
        // Public address with path (https://domain/gast): the guest host only serves the website. Admin login, admin
        // API and uploads stay on the admin host (behind Cloudflare Access); before, they were open on the guest host.
        if (req.method === 'GET' && p === '/admin') return res.redirect(302, `https://admin.${g.host}/`);
        return res.status(404).send('Not Found');
    }
    if (req.method === 'GET' && (p === '/gast' || p === '/gast/')) return res.redirect(301, '/' + qs);
    if (p === '/gast' || p.startsWith('/gast/')) return next();
    if (req.method === 'GET' && p === '/admin') return res.redirect(302, `https://admin.${g.host}/`);
    req.url = '/gast' + req.url;
    next();
});
app.get('/admin', sendAdminIndex);

// Anfahrts-Assistent: route, parking, door code and how to open the house door on the arrival day (see arrival-guide.js)
arrivalGuide = require('./arrival-guide')({
    express, rateLimit, db, multer, push, guestMessage, emergencyDoor, guestChat,
    wifiFor: (booking) => guestWifi.arrivalView(booking),
    botLogic: require('./bot-logic'),
    getSite: () => guestPortal.getSite(),
    guestBooking: (sess) => guestPortal.guestBooking(sess),
    telegram: { bot: () => tgBot, ids: () => telegramIds(db.getAllSettings()) },
    berlinToday: () => berlinToday(),
    formatDateDE: (d) => formatDateDE(d)
});
arrivalGuide.startScheduler();

// Login page of the guest WLAN (own router with openNDS, see wifi-portal.js): /wlan on the guest host
const wifiRouter = express.Router();
guestWifi.registerPublicRoutes(wifiRouter, { rateLimit });
app.use('/gast', wifiRouter);
app.use('/gast', guestChat.router);
app.use('/gast', arrivalGuide.router);
app.use('/gast', guestMessage.router);
app.use('/gast', meldeschein.router);
app.use('/gast', emergencyDoor.router);
app.use('/gast', guestPortal.router);


app.use(ensureAuthenticated);
// Roles & rights: every /api route (and /uploads) is checked here, see permissions.js
app.use(permissions.createGuard(db));

// =======================
// 7. PROTECTED STATIC FILE SERVING
// =======================
app.get(['/', '/index.html'], sendAdminIndex);
// The login form only posts here when the app script did not run: back to the page (never 404, never a password in the URL)
app.post(['/', '/index.html'], (req, res) => res.redirect(303, '/'));
app.use(express.static(PUBLIC_DIR, {
    dotfiles: 'deny',
    index: 'index.html',
    extensions: ['html']
}));

// =======================
// 6b. HEALTH CHECK
// =======================
// Also used by the server watchdog (watchdog.js): locally and through the Cloudflare Tunnel. Touches the database,
// so a broken/locked database counts as "down" too.
app.get('/api/health', (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        db.getSetting('__health__');
        res.json({ ok: true });
    } catch (e) {
        res.status(503).json({ ok: false });
    }
});

// =======================
// 7. AUTH API ROUTES
// =======================
app.post('/api/login', loginLimiter, async (req, res) => {
    const { username, password } = req.body;
    const remember = req.body.remember === true;

    if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ success: false, message: 'Ung\u00fcltige Eingabe' });
    }

    const sanitizedUsername = username.trim().substring(0, 50);
    if (!/^[a-zA-Z0-9_-]+$/.test(sanitizedUsername)) {
        return res.status(400).json({ success: false, message: 'Ung\u00fcltiger Benutzername' });
    }

    const user = db.getUser(sanitizedUsername);

    if (!user) {
        bcrypt.compareSync('dummy', '$2a$12$invalidhashforsecuritypurposesonly.');
        return res.status(401).json({ success: false, message: 'Ung\u00fcltige Anmeldedaten' });
    }

    const isMatch = bcrypt.compareSync(password, user.password);

    if (!isMatch) {
        return res.status(401).json({ success: false, message: 'Ung\u00fcltige Anmeldedaten' });
    }

    // Check if 2FA should be used (WhatsApp connected + user has phone)
    const allSettings = db.getAllSettings();
    const twoFaEnabled = allSettings.twofactor_enabled !== 'false';

    // 2FA for every user with a phone number, also while WhatsApp is disconnected (then the code goes by Telegram,
    // without any channel the login stops). Before, a disconnected WhatsApp skipped the second factor completely.
    if (twoFaEnabled && user.phone) {
        // Generate 6-digit code
        const code = crypto.randomInt(100000, 1000000).toString();
        const sessionId = crypto.randomBytes(16).toString('hex');
        pending2FA.set(sessionId, {
            code,
            username: user.username,
            remember,
            expiresAt: Date.now() + 5 * 60 * 1000, // 5 minutes
            attempts: 0
        });

        // Clean expired codes
        for (const [key, val] of pending2FA) {
            if (val.expiresAt < Date.now()) pending2FA.delete(key);
        }

        // Send code via WhatsApp to user's phone
        const msg = `\ud83d\udd10 Dein Login-Code: *${code}*\n\nG\u00fcltig f\u00fcr 5 Minuten.`;
        let sent = waReady ? await sendWhatsApp(user.phone, msg) : false;

        // WhatsApp failed: try Telegram (linked chat ID of the user). Without any channel the login stops here;
        // before it skipped the second factor, so the password alone was enough whenever WhatsApp hiccuped.
        let via = 'WhatsApp';
        if (!sent) {
            via = 'Telegram';
            sent = await sendLoginCodeTelegram(user, `\ud83d\udd10 Dein Login-Code: ${code}\n\nG\u00fcltig f\u00fcr 5 Minuten.`);
        }
        if (!sent && isHomeNetworkRequest(req)) {
            // No channel at all (e.g. WhatsApp logged out, no Telegram linked): from the home network (not through the
            // tunnel) the password is enough, so the host can still log in and reconnect WhatsApp.
            pending2FA.delete(sessionId);
            console.warn(`\u26a0\ufe0f 2FA-Code f\u00fcr ${user.username} nicht zustellbar, Anmeldung aus dem Heimnetz (${req.ip}) ohne Code`);
            return req.session.regenerate((err) => {
                if (err) return res.status(500).json({ success: false, message: 'Server-Fehler' });
                startUserSession(req, { id: user.id, username: user.username, role: user.role }, remember);
                res.json({ success: true, user: req.session.user });
            });
        }
        if (!sent) {
            pending2FA.delete(sessionId);
            console.warn(`\u26a0\ufe0f 2FA-Code f\u00fcr ${user.username} konnte weder per WhatsApp noch per Telegram gesendet werden`);
            return res.status(503).json({
                success: false,
                message: 'Der Login-Code konnte gerade nicht gesendet werden. Bitte gleich noch einmal versuchen oder mit dem Recovery-Key anmelden.'
            });
        }

        return res.json({
            success: true,
            requires2fa: true,
            sessionId,
            message: `Code per ${via} gesendet`
        });
    }

    // No 2FA — direct login
    req.session.regenerate((err) => {
        if (err) {
            console.error('Session regeneration error:', err);
            return res.status(500).json({ success: false, message: 'Server-Fehler' });
        }
        startUserSession(req, { id: user.id, username: user.username, role: user.role }, remember);
        res.json({ success: true, user: req.session.user });
    });
});

/**
 * Request straight from the local network (e.g. http://<container-IP>:3000 at home), not through the Cloudflare tunnel.
 * req.ip honours X-Forwarded-For only from trusted proxies, and Cloudflare appends the real address, so a visitor from
 * the internet cannot pose as a local address.
 */
function isHomeNetworkRequest(req) {
    if (req.headers['cf-connecting-ip'] || req.headers['cf-ray']) return false;
    const ip = String(req.ip || '').replace(/^::ffff:/, '');
    return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(ip) || ip === '::1' || /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip);
}

// 2FA Verify
app.post('/api/login/verify', loginLimiter, (req, res) => {
    const { sessionId, code } = req.body;

    if (!sessionId || !code || typeof sessionId !== 'string' || typeof code !== 'string') {
        return res.status(400).json({ success: false, message: 'Code und Session-ID erforderlich' });
    }

    const entry = pending2FA.get(sessionId);
    if (!entry) {
        return res.status(401).json({ success: false, message: 'Ung\u00fcltige oder abgelaufene Anfrage' });
    }

    if (entry.expiresAt < Date.now()) {
        pending2FA.delete(sessionId);
        return res.status(401).json({ success: false, message: 'Code abgelaufen. Bitte erneut anmelden.' });
    }

    const given = Buffer.from(String(code).trim());
    const expected = Buffer.from(entry.code);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
        // Max 5 tries per code, independent of the IP: then the login has to start again with the password
        entry.attempts = (entry.attempts || 0) + 1;
        if (entry.attempts >= 5) {
            pending2FA.delete(sessionId);
            return res.status(401).json({ success: false, message: 'Zu viele falsche Codes. Bitte erneut anmelden.' });
        }
        return res.status(401).json({ success: false, message: 'Falscher Code' });
    }

    // Code correct — create session
    pending2FA.delete(sessionId);
    const user = db.getUser(entry.username);

    req.session.regenerate((err) => {
        if (err) {
            console.error('Session regeneration error:', err);
            return res.status(500).json({ success: false, message: 'Server-Fehler' });
        }
        startUserSession(req, { id: user.id, username: user.username, role: user.role }, entry.remember);
        res.json({ success: true, user: req.session.user });
    });
});

// Recovery Key Login
app.post('/api/login/recover', loginLimiter, (req, res) => {
    const { username, recoveryKey } = req.body;

    if (!username || !recoveryKey || typeof username !== 'string' || typeof recoveryKey !== 'string') {
        return res.status(400).json({ success: false, message: 'Benutzername und Recovery-Key erforderlich' });
    }

    if (db.verifyRecoveryKey(username, recoveryKey)) {
        const user = db.getUser(username);
        req.session.regenerate((err) => {
            if (err) return res.status(500).json({ success: false, message: 'Server-Fehler' });
            startUserSession(req, { id: user.id, username: user.username, role: user.role }, req.body.remember === true);
            res.json({ success: true, message: 'Wiederherstellung erfolgreich', user: req.session.user });
        });
    } else {
        res.status(401).json({ success: false, message: 'Ungültiger Recovery-Key' });
    }
});

app.post('/api/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) return res.status(500).json({ success: false, message: 'Logout fehlgeschlagen' });
        res.clearCookie('__sid');
        res.json({ success: true });
    });
});

app.get('/api/logout', (req, res) => {
    req.session.destroy(() => {
        res.clearCookie('__sid');
        res.redirect('/');
    });
});

// Live updates: the admin page listens here and reloads what changed (see live-events.js)
app.get('/api/events', (req, res) => liveEvents.handler(req, res));

app.get('/api/me', (req, res) => {
    if (req.session && req.session.user && req.user) {
        res.json({
            authenticated: true,
            user: { id: req.user.id, username: req.user.username, role: req.user.role, permissions: req.user.permissions, theme: req.user.theme || 'auto' }
        });
    } else {
        res.json({ authenticated: false });
    }
});

// Darstellung (Hell/Dunkel/Automatisch) des angemeldeten Benutzers
app.put('/api/me/theme', (req, res) => {
    if (!req.user) return res.status(401).json({ success: false });
    const theme = String((req.body && req.body.theme) || '');
    if (!db.setUserTheme(req.user.id, theme)) return res.status(400).json({ success: false, error: 'Ungültige Darstellung' });
    res.json({ success: true, theme });
});

// Version Info
app.get('/api/version', (req, res) => {
    res.json({
        success: true,
        version: packageJson.version,
        name: packageJson.name
    });
});

// =======================
// 7b. USER MANAGEMENT API
// =======================
// Who may do what is checked by the guard (area "users"); the rules here protect the owner and stop
// anyone from handing out more rights than they hold themselves.
function userView(u) {
    return {
        id: u.id, username: u.username, role: u.role, phone: u.phone || '', telegramId: u.telegram_id || '',
        permissions: permissions.forUser(u), hasRecoveryKey: !!u.has_recovery_key, createdAt: u.created_at
    };
}

/** Validates role + permissions from a form; returns { role, perms } or { error }. */
function readRoleInput(body, actor) {
    const role = String(body.role || '');
    if (!permissions.ROLES[role] || role === 'owner') return { error: 'Ungültige Rolle' };
    const perms = role === 'custom' ? permissions.normalize(body.permissions) : { ...permissions.ROLES[role].permissions };
    if (!permissions.within(perms, actor.permissions)) {
        return { error: 'Du kannst keine Rechte vergeben, die du selbst nicht hast' };
    }
    return { role, perms };
}

function readUserFields(body) {
    const out = {};
    if (body.username !== undefined) {
        const name = String(body.username || '').trim();
        if (!/^[a-zA-Z0-9_-]{2,50}$/.test(name)) return { error: 'Benutzername: 2–50 Zeichen, nur Buchstaben, Ziffern, - und _' };
        out.username = name;
    }
    if (body.phone !== undefined) out.phone = String(body.phone || '').trim().slice(0, 30);
    if (body.telegramId !== undefined) {
        const tg = String(body.telegramId || '').trim();
        if (tg && !/^-?\d{3,20}$/.test(tg)) return { error: 'Telegram-ID besteht nur aus Ziffern' };
        out.telegram_id = tg;
    }
    if (body.password) {
        if (String(body.password).length < 8) return { error: 'Passwort: mindestens 8 Zeichen' };
        // bcrypt only uses the first 72 bytes; longer input would just be cut off silently
        if (Buffer.byteLength(String(body.password)) > 72) return { error: 'Passwort: höchstens 72 Zeichen' };
        if (/^(.)\1+$/.test(String(body.password)) || ['12345678', '123456789', 'passwort', 'password', 'admin123', 'qwertzui'].includes(String(body.password).toLowerCase())) {
            return { error: 'Passwort ist zu leicht zu erraten' };
        }
        out.password = bcrypt.hashSync(String(body.password), 12);
    }
    return out;
}

function usernameTaken(name, exceptId) {
    const u = db.getUser(name);
    return !!u && String(u.id) !== String(exceptId);
}

app.get('/api/users', (req, res) => {
    try {
        res.json({
            success: true,
            users: db.getAllUsers().map(userView),
            areas: permissions.AREAS,
            roles: Object.fromEntries(Object.entries(permissions.ROLES).map(([k, r]) => [k, { label: r.label, permissions: r.permissions }])),
            me: req.user.id
        });
    } catch (e) {
        res.status(500).json({ error: 'Fehler beim Laden der Benutzer' });
    }
});

app.post('/api/users', apiLimiter, (req, res) => {
    const body = req.body || {};
    if (!body.username || !body.password) return res.status(400).json({ error: 'Benutzername und Passwort erforderlich' });
    const fields = readUserFields(body);
    if (fields.error) return res.status(400).json({ error: fields.error });
    const r = readRoleInput(body, req.user);
    if (r.error) return res.status(400).json({ error: r.error });
    if (usernameTaken(fields.username)) return res.status(400).json({ error: 'Benutzername ist schon vergeben' });

    try {
        const recoveryKey = db.createUser(fields.username, fields.password, r.role, fields.phone || '', fields.telegram_id || '',
            r.role === 'custom' ? r.perms : null);
        console.log(`👤 Benutzer "${fields.username}" (${r.role}) angelegt von ${req.user.username}`);
        res.json({ success: true, message: 'Benutzer erstellt', recoveryKey });
    } catch (e) {
        res.status(500).json({ error: 'Benutzer konnte nicht erstellt werden' });
    }
});

app.put('/api/users/:id', (req, res) => {
    const target = db.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    const body = req.body || {};
    const actorIsOwner = req.user.role === 'owner';
    if (target.role === 'owner' && !actorIsOwner) return res.status(403).json({ error: 'Nur der Inhaber kann sein Konto ändern' });
    // A user with full rights can only be changed by the owner or by someone with full rights
    if (!permissions.within(permissions.forUser(target), req.user.permissions)) {
        return res.status(403).json({ error: 'Dieser Benutzer hat mehr Rechte als du' });
    }

    const fields = readUserFields(body);
    if (fields.error) return res.status(400).json({ error: fields.error });
    if (fields.username && usernameTaken(fields.username, target.id)) return res.status(400).json({ error: 'Benutzername ist schon vergeben' });

    const data = { ...fields };
    if (body.role !== undefined && target.role !== 'owner') {
        if (String(target.id) === String(req.user.id)) return res.status(400).json({ error: 'Die eigene Rolle kann man nicht ändern' });
        const r = readRoleInput(body, req.user);
        if (r.error) return res.status(400).json({ error: r.error });
        data.role = r.role;
        data.permissions = r.role === 'custom' ? r.perms : null;
    }

    try {
        db.updateUser(target.id, data);
        // New password: every other login of this user ends (a stolen or forgotten session stops working)
        if (data.password) db.deleteUserSessions(target.id, String(target.id) === String(req.user.id) ? req.sessionID : null);
        if (data.username && data.username !== target.username) {
            try { db.getDb().prepare('UPDATE push_subscriptions SET username = ? WHERE username = ?').run(data.username, target.username); } catch (e) { /* no push table */ }
        }
        console.log(`👤 Benutzer "${target.username}" geändert von ${req.user.username}`);
        res.json({ success: true, message: 'Benutzer aktualisiert' });
    } catch (e) {
        res.status(500).json({ error: 'Benutzer konnte nicht aktualisiert werden' });
    }
});

// New recovery key; the plain key is returned only in this response
app.post('/api/users/:id/recovery-key', loginLimiter, (req, res) => {
    const target = db.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    if (target.role === 'owner' && req.user.role !== 'owner') return res.status(403).json({ error: 'Nur der Inhaber kann sein Konto ändern' });
    if (!permissions.within(permissions.forUser(target), req.user.permissions)) return res.status(403).json({ error: 'Dieser Benutzer hat mehr Rechte als du' });
    try {
        const recoveryKey = db.resetRecoveryKey(target.id);
        res.json({ success: true, recoveryKey });
    } catch (e) {
        res.status(500).json({ error: 'Schlüssel konnte nicht erzeugt werden' });
    }
});

app.delete('/api/users/:id', (req, res) => {
    const target = db.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    if (target.role === 'owner') return res.status(400).json({ error: 'Der Inhaber kann nicht gelöscht werden' });
    if (String(target.id) === String(req.user.id)) return res.status(400).json({ error: 'Das eigene Konto kann man nicht löschen' });
    if (!permissions.within(permissions.forUser(target), req.user.permissions)) return res.status(403).json({ error: 'Dieser Benutzer hat mehr Rechte als du' });
    try {
        db.deleteUser(target.id);
        // Push devices of the removed user stop getting notifications
        try { db.getDb().prepare('DELETE FROM push_subscriptions WHERE username = ?').run(target.username); } catch (e) { /* no push table */ }
        console.log(`👤 Benutzer "${target.username}" gelöscht von ${req.user.username}`);
        res.json({ success: true, message: 'Benutzer gelöscht' });
    } catch (e) {
        res.status(500).json({ error: 'Benutzer konnte nicht gelöscht werden' });
    }
});

// =======================
// 8b. OVERVIEW / BOOKINGS / STATUS API (web UI)
// =======================
const botLogicShared = require('./bot-logic');

function berlinToday() {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
}
function addDays(ymd, n) {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + n));
    return dt.toISOString().slice(0, 10);
}
function nightsBetween(a, b) {
    if (!a || !b) return 0;
    return Math.max(0, Math.round((Date.UTC(...b.split('-').map((x, i) => i === 1 ? x - 1 : +x)) - Date.UTC(...a.split('-').map((x, i) => i === 1 ? x - 1 : +x))) / 86400000));
}

function loadBookingRows() {
    guestPortal.ensureGuestCodes();
    guestLang.migrate();
    const rows = db.getDb().prepare(`
        SELECT b.id, b.uid, b.summary, b.checkin, b.checkout, b.source, b.nuki_pin, b.nuki_auth_id, b.guest_code, b.door_time,
               b.arrived_at, b.guest_id, g.name AS guest_name, g.email AS guest_email, g.phone AS guest_phone, g.address AS guest_address,
               b.guest_lang, b.guest_lang_pick,
               (SELECT id FROM guest_registrations r WHERE r.booking_id = b.id) AS meldeschein_id,
               (SELECT code FROM vouchers v WHERE v.booking_id = b.id AND v.status = 'redeemed' ORDER BY v.id LIMIT 1) AS voucher_code
        FROM bookings b LEFT JOIN guests g ON g.id = b.guest_id
        WHERE b.checkin IS NOT NULL AND b.checkout IS NOT NULL
        ORDER BY b.checkin DESC
        LIMIT 1000
    `).all();
    const today = berlinToday();
    return rows.map(r => {
        const source = r.source || (/^airbnb/i.test(r.summary || '') ? 'Airbnb' : (String(r.uid).startsWith('manual-') ? 'manual' : 'Booking.com'));
        const guessed = String(r.summary || '').split('(')[0].replace(/^(Buchung|Gast|Airbnb):/i, '').trim();
        const name = r.guest_name || guessed;
        const needsName = botLogicShared.isPlaceholderGuestName(name);
        let state = 'upcoming';
        if (r.checkout < today) state = 'past';
        else if (r.checkin <= today) state = r.checkout === today ? 'departing' : 'inhouse';
        return {
            id: r.id, source, name: needsName ? '' : name, needsName,
            checkin: r.checkin, checkout: r.checkout, nights: nightsBetween(r.checkin, r.checkout),
            hasCode: !!(r.nuki_auth_id || r.nuki_pin), pin: r.nuki_pin || null,
            arrivedAt: r.arrived_at || null, guestId: r.guest_id || null, guestEmail: r.guest_email || null, state,
            guestCode: r.guest_code || null, meldescheinId: r.meldeschein_id || null, voucherCode: r.voucher_code || null,
            manualEntry: String(r.uid).startsWith('direct-manual-'),
            guestPhone: r.guest_phone || null, guestAddress: r.guest_address || null,
            lang: r.guest_lang || '', langPick: r.guest_lang_pick || '',
            doorTime: r.door_time || null
        };
    });
}

// Guest website admin: settings, photos, booking requests
guestPortal.registerAdminRoutes(app, apiLimiter);
siteVideo.registerAdminRoutes(app, apiLimiter);
guestChat.registerAdminRoutes(app, apiLimiter);
emergencyDoor.registerAdminRoutes(app, apiLimiter);
// Printable emergency card for the apartment (WLAN, emergency numbers, QR codes), see emergency-card.js
require('./emergency-card')({ db, qrcode, getSite: () => guestPortal.getSite(), emergencyDoor, wifi: guestWifi }).registerAdminRoutes(app, apiLimiter);
meldeschein.registerAdminRoutes(app, apiLimiter);
vouchers.registerAdminRoutes(app, apiLimiter, { getSite: () => guestPortal.getSite(), permissions });
localLive.registerAdminRoutes(app, apiLimiter);
arrivalGuide.registerAdminRoutes(app, apiLimiter);
printJobs.registerAdminRoutes(app, apiLimiter, {
    boxPrinters: () => (tvboxLive ? { printers: tvboxLive.printers || [], error: tvboxLive.printError || '', lastSeen: tvboxLive.lastSeen } : null)
});
guestWifi.registerAdminRoutes(app, apiLimiter);
// WLAN card of a private guest / visitor code straight to the printer at the apartment (via the TV box)
app.post('/api/site/wifi/portal/codes/:id/print', apiLimiter, (req, res) => {
    const x = guestWifi.portal.getExtraCode(parseInt(req.params.id, 10));
    if (!x) return res.status(404).json({ success: false, error: 'Zugang nicht gefunden' });
    const id = printJobs.queueWifiCard(x.id, `WLAN-Karte ${x.note || x.code}`);
    if (!id) return res.status(400).json({ success: false, noPrinter: true, error: 'Der Drucker ist noch nicht eingerichtet (Einstellungen → Drucker).' });
    res.json({ success: true, id });
});

app.get('/api/bookings', apiLimiter, (req, res) => {
    try {
        let rows = loadBookingRows();
        const filter = String(req.query.filter || 'upcoming');
        if (filter === 'upcoming') rows = rows.filter(r => r.state !== 'past').sort((a, b) => a.checkin.localeCompare(b.checkin));
        else if (filter === 'past') rows = rows.filter(r => r.state === 'past');
        else if (filter === 'noname') rows = rows.filter(r => r.needsName && r.state !== 'past').sort((a, b) => a.checkin.localeCompare(b.checkin));
        const q = String(req.query.q || '').trim().toLowerCase();
        if (q) rows = rows.filter(r => `${r.name} ${r.source} ${r.checkin} ${r.checkout}`.toLowerCase().includes(q));
        res.json({ success: true, bookings: rows.slice(0, 300).map(r => permissions.redactBooking(r, req.user.permissions)) });
    } catch (e) {
        console.error('Bookings API Error:', e.message);
        res.status(500).json({ success: false, error: 'Buchungen konnten nicht geladen werden' });
    }
});

// Assign a real guest name to a booking (also renames the Nuki code)
// Occupancy calendar: bookings of one month, occupancy rate and free gaps for the next 120 days
app.get('/api/calendar', apiLimiter, (req, res) => {
    try {
        const today = berlinToday();
        const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : today.slice(0, 7);
        const first = `${month}-01`;
        const next = addDays(first, 32).slice(0, 7) + '-01';
        const daysInMonth = nightsBetween(first, next);
        const all = loadBookingRows();

        const bookings = all.filter(r => r.checkin < next && r.checkout > first)
            .sort((a, b) => a.checkin.localeCompare(b.checkin));
        const booked = new Set();
        bookings.forEach(r => {
            for (let d = r.checkin < first ? first : r.checkin; d < r.checkout && d < next; d = addDays(d, 1)) booked.add(d);
        });

        // Gaps between stays from today on; touching or overlapping stays are merged first
        const horizon = addDays(today, 120);
        const stays = all.filter(r => r.checkout > today && r.checkin < horizon)
            .map(r => [r.checkin < today ? today : r.checkin, r.checkout])
            .sort((a, b) => a[0].localeCompare(b[0]));
        const gaps = [];
        let free = today;
        stays.forEach(([from, to]) => {
            if (from > free) gaps.push({ from: free, to: from, nights: nightsBetween(free, from), open: false });
            if (to > free) free = to;
        });
        if (free < horizon) gaps.push({ from: free, to: horizon, nights: nightsBetween(free, horizon), open: true });

        res.json({
            success: true, today, month, first, daysInMonth,
            bookings: bookings.map(r => permissions.redactBooking(r, req.user.permissions)),
            occupancy: { nights: booked.size, days: daysInMonth, rate: Math.round(booked.size / daysInMonth * 100) },
            gaps
        });
    } catch (e) {
        console.error('Calendar API Error:', e.message);
        res.status(500).json({ success: false, error: 'Kalender konnte nicht geladen werden' });
    }
});

// Manually entered booking ("Buchung eintragen" in the admin top bar): stored as a direct booking,
// so it blocks the portals via the exported calendar and the guest gets a booking code
app.post('/api/bookings', apiLimiter, async (req, res) => {
    try {
        const b = req.body || {};
        const name = String(b.name || '').trim();
        const email = String(b.email || '').trim().toLowerCase();
        const phone = String(b.phone || '').trim().substring(0, 40);
        const checkin = String(b.checkin || '');
        const checkout = String(b.checkout || '');
        const ymd = /^\d{4}-\d{2}-\d{2}$/;
        if (name.length < 2 || name.length > 80) return res.status(400).json({ success: false, error: 'Bitte einen Namen angeben (2–80 Zeichen).' });
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, error: 'Die E-Mail-Adresse sieht nicht gültig aus.' });
        if (!ymd.test(checkin) || !ymd.test(checkout) || checkout <= checkin) return res.status(400).json({ success: false, error: 'Bitte gültige An- und Abreise angeben.' });
        const clash = db.getDb().prepare('SELECT checkin, checkout, source FROM bookings WHERE checkin IS NOT NULL AND checkout IS NOT NULL AND checkin < ? AND checkout > ? LIMIT 1').get(checkout, checkin);
        if (clash && !b.force) {
            return res.status(409).json({ success: false, conflict: true, error: `Zeitraum überschneidet sich mit ${clash.source || 'einer Buchung'} ${formatDateDE(clash.checkin)} – ${formatDateDE(clash.checkout)}.` });
        }

        // Optional voucher: checked before anything is saved, redeemed for the new booking
        let voucher = null;
        if (String(b.voucherCode || '').trim()) {
            voucher = vouchers.check(b.voucherCode, { checkin, checkout });
            if (!voucher.ok) return res.status(400).json({ success: false, error: `Gutschein: ${voucher.error}` });
        }

        const guest = db.findOrCreateGuest(name, email || null, null);
        if (phone && !guest.phone) db.updateGuest(guest.id, { ...guest, phone });
        const note = String(b.note || '').trim().substring(0, 1000);
        const ins = db.getDb().prepare(`
            INSERT INTO bookings (uid, summary, checkin, checkout, description, source, guest_id)
            VALUES (?, ?, ?, ?, ?, 'Direkt', ?)
        `).run(`direct-manual-${Date.now()}`, `Direkt: ${name}`, checkin, checkout, note || 'Im Admin eingetragen', guest.id);
        const bookingId = Number(ins.lastInsertRowid);
        if (voucher) vouchers.redeem(voucher.voucher.id, { bookingId, checkin, checkout, value: voucher.discount, via: 'Buchung eingetragen', guestId: guest.id });

        let pin = null, pinError = null;
        const doorTime = botLogicShared.parseClock(b.doorTime);
        if (doorTime) botLogicShared.setBookingDoorTime(bookingId, doorTime);
        if (b.createPin) {
            try {
                const n = await createNukiPin(checkin, checkout, name, doorTime);
                if (n && n.success) { db.updateBookingNukiData(bookingId, n.pin, n.authId); pin = n.pin; }
            } catch (e) { pinError = e.message; }
        }
        printJobs.queueBooking(bookingId, 'manual');
        res.json({ success: true, bookingId, pin, pinError, voucher: voucher ? { code: voucher.voucher.code, label: voucher.label, discount: voucher.discount } : null });
    } catch (e) {
        console.error('Manual booking Error:', e.message);
        res.status(500).json({ success: false, error: 'Buchung konnte nicht gespeichert werden' });
    }
});

// Only bookings entered by hand in the admin can be removed here; portal bookings come from the iCal feeds
app.delete('/api/bookings/:id', apiLimiter, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const row = db.getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
        if (!row) return res.status(404).json({ success: false, error: 'Buchung nicht gefunden' });
        if (!String(row.uid).startsWith('direct-manual-')) return res.status(400).json({ success: false, error: 'Nur selbst eingetragene Buchungen können hier gelöscht werden.' });
        if (row.nuki_auth_id) {
            try { await deleteNukiPin(row.nuki_auth_id); } catch (e) { console.warn('Nuki PIN Löschen fehlgeschlagen:', e.message); }
        }
        db.getDb().prepare('DELETE FROM bookings WHERE id = ?').run(id);
        vouchers.releaseBooking(id);
        res.json({ success: true });
    } catch (e) {
        console.error('Booking delete Error:', e.message);
        res.status(500).json({ success: false, error: 'Buchung konnte nicht gelöscht werden' });
    }
});

// Activity feed for the calendar home: new bookings, website requests, invoices, arrivals
app.get('/api/activity', apiLimiter, (req, res) => {
    try {
        const sqlTs = s => s ? (String(s).includes('T') ? String(s) : String(s).replace(' ', 'T') + 'Z') : null;
        const byId = new Map(loadBookingRows().map(r => [r.id, r]));
        const items = [];
        db.getDb().prepare('SELECT id, uid, created_at, arrived_at FROM bookings WHERE checkin IS NOT NULL ORDER BY created_at DESC LIMIT 40').all().forEach(r => {
            const b = byId.get(r.id);
            if (!b) return;
            const base = { bookingId: b.id, name: b.name, source: b.source, checkin: b.checkin, checkout: b.checkout, nights: b.nights };
            items.push({ type: String(r.uid).startsWith('direct-manual-') ? 'manual' : 'booking', at: sqlTs(r.created_at), ...base });
        });
        db.getDb().prepare('SELECT id, arrived_at FROM bookings WHERE arrived_at IS NOT NULL ORDER BY arrived_at DESC LIMIT 15').all().forEach(r => {
            const b = byId.get(r.id);
            if (b) items.push({ type: 'arrival', at: sqlTs(r.arrived_at), bookingId: b.id, name: b.name, source: b.source, checkin: b.checkin, checkout: b.checkout, nights: b.nights });
        });
        db.getDb().prepare('SELECT id, name, checkin, checkout, price_total, status, created_at FROM booking_requests ORDER BY created_at DESC LIMIT 15').all().forEach(r => {
            items.push({ type: 'request', at: sqlTs(r.created_at), name: r.name, source: 'Direkt', checkin: r.checkin, checkout: r.checkout, nights: nightsBetween(r.checkin, r.checkout), amount: r.price_total || 0, status: r.status });
        });
        db.getDb().prepare('SELECT invoice_number, guest_name, arrival, departure, total_amount, is_paid, created_at FROM invoices ORDER BY created_at DESC LIMIT 15').all().forEach(r => {
            items.push({ type: 'invoice', at: sqlTs(r.created_at), name: r.guest_name || '', number: r.invoice_number, checkin: r.arrival, checkout: r.departure, amount: r.total_amount || 0, paid: !!r.is_paid });
        });
        items.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
        const perms = req.user.permissions;
        const visible = items.filter(i => (i.type !== 'invoice' || permissions.can(perms, 'invoices'))
            && (i.type !== 'request' || permissions.can(perms, 'bookings')));
        res.json({ success: true, items: visible.slice(0, 25) });
    } catch (e) {
        console.error('Activity API Error:', e.message);
        res.status(500).json({ success: false, error: 'Aktivitäten konnten nicht geladen werden' });
    }
});

app.put('/api/bookings/:id/guest', apiLimiter, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const name = String((req.body && req.body.name) || '').trim();
        if (!id || name.length < 2 || name.length > 80) return res.status(400).json({ success: false, error: 'Bitte einen gültigen Namen angeben (2–80 Zeichen).' });
        const r = await botLogicShared.applyGuestName(id, name);
        res.json({ success: true, name: r.name, nukiRenamed: r.nukiRenamed, nukiError: r.nukiError });
    } catch (e) {
        console.error('Booking guest name Error:', e.message);
        res.status(500).json({ success: false, error: e.message });
    }
});

// Language of the guest pages, TV and guest messages: '' = automatic (guest's choice or guessed from the guest data)
app.get('/api/bookings/:id/lang', apiLimiter, (req, res) => {
    const id = parseInt(req.params.id, 10);
    const b = db.getDb().prepare('SELECT id FROM bookings WHERE id = ?').get(id);
    if (!b) return res.status(404).json({ success: false, error: 'Buchung nicht gefunden' });
    res.json({ success: true, ...guestLang.forBooking(b) });
});
app.put('/api/bookings/:id/lang', apiLimiter, (req, res) => {
    const id = parseInt(req.params.id, 10);
    const lang = String((req.body && req.body.lang) || '');
    if (lang && !guestLang.LANGS.includes(lang)) return res.status(400).json({ success: false, error: 'Unbekannte Sprache' });
    if (!guestLang.setHost(id, lang)) return res.status(404).json({ success: false, error: 'Buchung nicht gefunden' });
    res.json({ success: true, ...guestLang.forBooking({ id }) });
});

// Door code of a booking: show the live entry from Nuki and change it by hand (name, valid from/until)
app.get('/api/bookings/:id/nuki', apiLimiter, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const b = db.getDb().prepare('SELECT b.*, g.name AS guest_name FROM bookings b LEFT JOIN guests g ON g.id = b.guest_id WHERE b.id = ?').get(id);
        if (!b) return res.status(404).json({ success: false, error: 'Buchung nicht gefunden' });
        const guestName = b.guest_name && !botLogicShared.isPlaceholderGuestName(b.guest_name) ? b.guest_name : '';
        const base = {
            success: true, bookingId: id, checkin: b.checkin, checkout: b.checkout,
            editableBooking: /^(direct-manual-|manual-)/.test(String(b.uid)) || b.source === 'Direkt',
            suggestedName: botLogicShared.nukiCodeName(guestName || 'Gast'),
            doorTime: b.door_time || null, defaultTime: botLogicShared.defaultFromTime(),
            siteCheckinTime: (guestPortal.getSite() || {}).checkin_time || ''
        };
        if (!b.nuki_auth_id && !b.nuki_pin) return res.json({ ...base, hasCode: false });
        const auths = await botLogicShared.fetchNukiAuths();
        let cur = null;
        if (b.nuki_auth_id) cur = auths.find(a => String(a.id) === String(b.nuki_auth_id));
        if (!cur && b.nuki_pin) cur = auths.find(a => a.type === 13 && String(a.code) === String(b.nuki_pin));
        if (!cur) return res.json({ ...base, hasCode: false, lost: true, pin: b.nuki_pin || null });
        if (String(cur.id) !== String(b.nuki_auth_id || '')) db.updateBookingNukiData(id, b.nuki_pin || String(cur.code), String(cur.id));
        res.json({
            ...base, hasCode: true, pin: String(cur.code || b.nuki_pin || ''), name: cur.name || '',
            ...(() => {
                const f = botLogicShared.berlinParts(cur.allowedFromDate);
                const u = botLogicShared.berlinParts(cur.allowedUntilDate);
                return { from: f ? f.day : null, fromTime: f ? f.time : null, until: u ? u.day : null, untilTime: u ? u.time : null };
            })(),
            enabled: cur.enabled !== false
        });
    } catch (e) {
        console.error('Booking Nuki GET Error:', e.message);
        res.status(500).json({ success: false, error: 'Türcode konnte nicht geladen werden: ' + e.message });
    }
});

app.put('/api/bookings/:id/nuki', apiLimiter, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const b = db.getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
        if (!b) return res.status(404).json({ success: false, error: 'Buchung nicht gefunden' });
        const body = req.body || {};
        const from = String(body.from || '');
        const until = String(body.until || '');
        const name = String(body.name || '').trim();
        const ymd = /^\d{4}-\d{2}-\d{2}$/;
        if (!ymd.test(from) || !ymd.test(until) || until <= from) return res.status(400).json({ success: false, error: 'Bitte gültige Daten angeben (Ende nach Beginn).' });
        if (name.length < 2 || name.length > 20) return res.status(400).json({ success: false, error: 'Der Name im Schloss muss 2–20 Zeichen lang sein.' });
        const fromTime = body.fromTime ? botLogicShared.parseClock(body.fromTime) : null;
        const untilTime = body.untilTime ? botLogicShared.parseClock(body.untilTime) : null;
        if ((body.fromTime && !fromTime) || (body.untilTime && !untilTime)) return res.status(400).json({ success: false, error: 'Bitte eine gültige Uhrzeit angeben (z. B. 15:00).' });

        let result = await botLogicShared.syncBookingCode(b, { from, until, name, fromTime, untilTime });
        let created = false;
        if (!result.updated) {
            if (!body.createIfMissing) return res.status(409).json({ success: false, missing: true, error: 'Für diese Buchung gibt es keinen Türcode mehr im Schloss.' });
            const plain = name.replace(/^gast\s*:\s*/i, '');
            const n = await createNukiPin(from, until, plain, fromTime);
            db.updateBookingNukiData(id, n.pin, n.authId);
            if (botLogicShared.nukiCodeName(plain) !== name || untilTime) {
                // Custom name without the "Gast: " prefix / own end time; may fail while Nuki Web still lists the new code
                const fresh = db.getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
                try { await botLogicShared.syncBookingCode(fresh, { name, untilTime }); } catch (e) { console.warn('Türcode-Name/Ende nicht gesetzt:', e.message); }
            }
            result = { updated: true, pin: n.pin };
            created = true;
        }
        // The chosen start time is also the check-in time the guest sees; "default" clears it
        if (body.resetTime) botLogicShared.setBookingDoorTime(id, null);
        else if (fromTime) botLogicShared.setBookingDoorTime(id, fromTime);
        // Bookings entered by hand: their period follows the code. Portal bookings keep the calendar dates.
        if (body.alsoBooking && /^(direct-manual-|manual-)/.test(String(b.uid))) {
            db.getDb().prepare('UPDATE bookings SET checkin = ?, checkout = ? WHERE id = ?').run(from, until, id);
        }
        res.json({ success: true, pin: result.pin, created });
    } catch (e) {
        console.error('Booking Nuki PUT Error:', e.message);
        res.status(500).json({ success: false, error: 'Türcode konnte nicht geändert werden: ' + e.message });
    }
});

app.get('/api/overview', apiLimiter, (req, res) => {
    try {
        const today = berlinToday();
        const horizon = addDays(today, 14);
        const all = loadBookingRows();
        const active = all.filter(r => r.state !== 'past');

        const inHouse = active.filter(r => r.state === 'inhouse' || r.state === 'departing');
        const events = [];
        active.forEach(r => {
            if (r.checkin >= today && r.checkin <= horizon) events.push({ date: r.checkin, type: 'arrival', booking: r });
            if (r.checkout >= today && r.checkout <= horizon) events.push({ date: r.checkout, type: 'departure', booking: r });
        });
        events.sort((a, b) => a.date.localeCompare(b.date) || (a.type === 'departure' ? -1 : 1));

        const open = db.getOpenInvoices();
        const openTotal = open.reduce((s, i) => s + (Number(i.total_amount) || 0), 0);

        const warnings = [];
        try {
            bookingMonitor.openOverlaps().forEach(({ a, b, key, identical }) => {
                warnings.push({
                    type: 'overlap', key,
                    text: `${identical ? 'Gleicher Zeitraum' : 'Mögliche Doppelbuchung'}: ${a.source || 'Booking.com'} ${formatDateDE(a.checkin)}–${formatDateDE(a.checkout)} ↔ ${b.source || 'Airbnb'} ${formatDateDE(b.checkin)}–${formatDateDE(b.checkout)}`
                });
            });
        } catch (e) { /* ignore */ }
        try {
            bookingMonitor.lockWarnings().forEach(w => warnings.push(w));
        } catch (e) { /* ignore */ }
        active.filter(r => !r.hasCode && r.source !== 'manual' && r.checkin <= addDays(today, 7) && r.state !== 'departing').forEach(r => {
            warnings.push({ type: 'nocode', text: `Kein Türcode für ${r.name || r.source + '-Buchung'} (${formatDateDE(r.checkin)})` });
        });
        const sync = db.getAllSettings().ical_last_sync || null;
        if (sync && Array.isArray(sync.feeds)) {
            sync.feeds.filter(f => !f.ok).forEach(f => warnings.push({ type: 'sync', text: `${f.source}: Kalenderabfrage fehlgeschlagen (${f.error})` }));
        }

        if (permissions.isFull(req.user.permissions)) {
            const bw = backup.warning();
            if (bw) warnings.push({ type: 'backup', text: bw });
        }

        const perms = req.user.permissions;
        const redact = r => permissions.redactBooking(r, perms);
        res.json({
            success: true, today,
            inHouse: inHouse.map(redact), events: events.slice(0, 12).map(e => ({ ...e, booking: redact(e.booking) })),
            namesMissing: active.filter(r => r.needsName && r.source !== 'manual').length,
            openInvoices: permissions.can(perms, 'invoices') ? { count: open.length, total: openTotal } : null,
            addressIssues: permissions.can(perms, 'invoices', 'edit') ? (() => {
                try { const r = addressCheck.audit(); return r.invoices.length + (permissions.can(perms, 'bookings', 'edit') ? r.guests.length : 0); }
                catch (e) { return 0; }
            })() : 0,
            warnings, sync
        });
    } catch (e) {
        console.error('Overview API Error:', e.message);
        res.status(500).json({ success: false, error: 'Übersicht konnte nicht geladen werden' });
    }
});

// Double booking checked and in order (e.g. calendars linked): no more reminders, hidden on the dashboard
app.post('/api/overlaps/ack', apiLimiter, (req, res) => {
    const key = String((req.body && req.body.key) || '');
    if (!/^\d+-\d+(:|$)/.test(key)) return res.status(400).json({ success: false, error: 'Ungültige Angabe' });
    res.json({ success: true, changed: bookingMonitor.ackOverlap(key) });
});

// Connection status (Nuki is cached for 2 minutes to spare the API)
let nukiStatusCache = { at: 0, value: null };
app.get('/api/status', apiLimiter, async (req, res) => {
    try {
        const s = db.getAllSettings();
        const result = { telegram: { configured: !!s.tg_token, running: !!tgBot }, watchdog: serverWatch.status() };

        const nuki = s.nuki;
        if (!nuki || !nuki.token || !nuki.lockId) {
            result.nuki = { configured: false };
        } else {
            if (Date.now() - nukiStatusCache.at > 2 * 60 * 1000 || req.query.refresh === '1') {
                try {
                    const codes = await botLogicShared.listNukiCodes();
                    nukiStatusCache = { at: Date.now(), value: { configured: true, ok: true, codes: codes.length } };
                } catch (e) {
                    nukiStatusCache = { at: Date.now(), value: { configured: true, ok: false, error: e.message } };
                }
            }
            result.nuki = nukiStatusCache.value;
        }

        const feeds = getIcalFeeds(s);
        const last = s.ical_last_sync || null;
        result.calendars = {
            configured: feeds.map(f => f.source),
            lastSync: last ? last.at : null,
            feeds: last && Array.isArray(last.feeds) ? last.feeds : []
        };
        res.json({ success: true, ...result });
    } catch (e) {
        console.error('Status API Error:', e.message);
        res.status(500).json({ success: false, error: 'Status konnte nicht geladen werden' });
    }
});

// =======================
// 8. SETTINGS API
// =======================
// Passwords and tokens never go back to the browser: a stored one is sent as SECRET_MASK, and the form sends
// the mask back unchanged when it was not edited. Server-only settings are neither sent nor accepted.
const SECRET_MASK = '••••••••';
const SECRET_SETTINGS = [['paperless', 'token'], ['smtp', 'pass'], ['nuki', 'token'], ['tg_token']];
const SERVER_ONLY_SETTINGS = ['watchdog_alert', 'backup', 'backup_state', 'push_vapid', 'emergency_door', 'site_ical_token', 'nuki_delete_requests', 'guest_chat', 'guest_chat_mail_state',
    'tvbox_paired', 'tvbox_config', 'tvbox_command', 'guest_wifi', 'guest_wifi_state',
    // own endpoints; 'receipts' holds the API key of the AI receipt reader
    'receipts', 'printer', 'emergency_card', 'arrival_guide', 'tv_guest', 'towel_requests', 'site_live', 'site_video', 'tvbox_remote', 'tvbox_apps', 'tvbox_tiles', 'tv_notices', 'tvbox_apk_jobs'];
const FULL_RIGHTS_SETTINGS = ['tg_ids', 'wa_phones', 'twofactor_enabled'];
// The only keys the form under Einstellungen saves through PUT /api/settings. The page sends back everything it read
// (also 'site', 'tvbox_approved', …); every other key has its own endpoint with its own right check and is ignored
// here, so "Einstellungen bearbeiten" cannot change e.g. the website, the approved TV app or the backup state.
const FORM_SETTINGS = ['vermieter', 'bank', 'paperless', 'smtp', 'pricing', 'booking_ical', 'airbnb_ical', 'nuki', 'tg_token',
    'reminder_days', 'notifications_enabled', 'welcome_name_mode', 'wa_phone', ...FULL_RIGHTS_SETTINGS];

function secretPath(settings, [key, field]) {
    const holder = field ? settings[key] : settings;
    const name = field || key;
    return holder && typeof holder === 'object' ? { holder, name } : null;
}

function maskSettings(settings) {
    for (const key of SERVER_ONLY_SETTINGS) delete settings[key];
    for (const p of SECRET_SETTINGS) {
        const at = secretPath(settings, p);
        if (at && at.holder[at.name]) at.holder[at.name] = SECRET_MASK;
    }
    return settings;
}

// Where a stored secret is sent to. The mask only stands for the stored secret while these fields stay the same:
// otherwise someone with the right to edit settings (but not to see the secret) could point the address at his own
// server and receive the stored password/token there.
const SECRET_DESTINATION = { paperless: ['url'], smtp: ['host', 'user'] };
const normDest = v => String(v == null ? '' : v).trim().replace(/\/+$/, '').toLowerCase();

/** true when the destination fields of a secret (SECRET_DESTINATION) are unchanged compared with the stored settings. */
function sameSecretDestination(key, incomingHolder, storedHolder) {
    const fields = SECRET_DESTINATION[key];
    if (!fields) return true;
    if (!storedHolder || typeof storedHolder !== 'object') return false;
    return fields.every(f => normDest(incomingHolder[f]) === normDest(storedHolder[f]));
}

/** Replaces masks in incoming settings with the stored secret and drops server-only keys. */
function unmaskSettings(incoming) {
    const stored = db.getAllSettings();
    for (const key of SERVER_ONLY_SETTINGS) delete incoming[key];
    for (const p of SECRET_SETTINGS) {
        const at = secretPath(incoming, p);
        if (!at || at.holder[at.name] !== SECRET_MASK) continue;
        const old = secretPath(stored, p);
        const had = old ? old.holder[old.name] || '' : '';
        if (had && !sameSecretDestination(p[0], at.holder, stored[p[0]])) {
            const label = { paperless: 'Paperless: Adresse geändert, bitte den API-Token', smtp: 'E-Mail: Server oder Benutzer geändert, bitte das Passwort' }[p[0]] || 'Bitte das Passwort';
            throw Object.assign(new Error(`${label} neu eintragen.`), { status: 400 });
        }
        at.holder[at.name] = had;
    }
    return incoming;
}

/** A token from a test form: the mask stands for the stored token, but only for the stored destination. */
function formSecret(value, dest, ...p) {
    if (value !== SECRET_MASK) return value;
    const stored = db.getAllSettings();
    if (dest && !sameSecretDestination(p[0], dest, stored[p[0]])) return '';
    const at = secretPath(stored, p);
    return at ? at.holder[at.name] : '';
}

app.get('/api/settings', apiLimiter, (req, res) => {
    try {
        const settings = maskSettings(db.getAllSettings());
        if (!permissions.can(req.user.permissions, 'settings')) {
            // Without the settings right only what the invoice form needs (landlord, bank, prices)
            const reduced = {};
            if (permissions.can(req.user.permissions, 'invoices')) {
                for (const key of ['vermieter', 'bank', 'pricing']) if (settings[key] !== undefined) reduced[key] = settings[key];
            }
            return res.json({ success: true, settings: reduced, reduced: true });
        }
        res.json({ success: true, settings });
    } catch (e) {
        console.error('Settings GET Error:', e.message);
        res.status(500).json({ error: 'Einstellungen konnten nicht geladen werden' });
    }
});

// =======================
// DATENSICHERUNG (only owner/admin: these paths match no permission rule)
// =======================
app.get('/api/backup', apiLimiter, async (req, res) => {
    try { res.json({ success: true, ...(await backup.status()) }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.put('/api/backup', apiLimiter, (req, res) => {
    try { res.json({ success: true, config: backup.saveConfig(req.body && req.body.config) }); } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

app.post('/api/backup/run', apiLimiter, async (req, res) => {
    try {
        const entry = await backup.runNow('manual');
        res.json({ success: entry.ok, entry, error: entry.ok ? undefined : (entry.error || 'Nicht alle Ziele erreicht') });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

app.post('/api/backup/test', apiLimiter, async (req, res) => {
    const { kind, config } = req.body || {};
    if (!['s3', 'webdav', 'telegram'].includes(kind)) return res.status(400).json({ success: false, error: 'Unbekanntes Ziel' });
    const r = await backup.testTarget(kind, config && typeof config === 'object' ? config : {});
    res.json({ success: r.ok, message: r.message });
});

app.get('/api/backup/download/:name', apiLimiter, (req, res) => {
    const p = backup.localFile(req.params.name);
    if (!p) return res.status(404).json({ success: false, error: 'Datei nicht gefunden' });
    res.download(p, path.basename(p));
});

// =======================
// WEB PUSH (Handy-Benachrichtigungen)
// =======================
app.get('/api/push/key', apiLimiter, (req, res) => {
    const key = push.publicKey();
    if (!key) return res.status(503).json({ success: false, error: 'Push nicht verfügbar' });
    res.json({ success: true, publicKey: key });
});

app.get('/api/push/devices', apiLimiter, (req, res) => {
    const devices = push.list().map(d => ({
        id: d.id, label: d.label, mode: d.mode, username: d.username,
        lastSentAt: d.last_sent_at, createdAt: d.created_at,
        endpointHash: crypto.createHash('sha256').update(d.endpoint).digest('hex').slice(0, 16)
    }));
    res.json({ success: true, devices });
});

app.post('/api/push/subscribe', apiLimiter, (req, res) => {
    try {
        const { subscription, label, mode } = req.body || {};
        const id = push.subscribe(subscription, { label, mode, username: req.session.user.username });
        res.json({ success: true, id });
    } catch (e) {
        res.status(400).json({ success: false, error: e.message });
    }
});

app.post('/api/push/unsubscribe', apiLimiter, (req, res) => {
    const { endpoint } = req.body || {};
    if (typeof endpoint !== 'string') return res.status(400).json({ success: false });
    res.json({ success: true, removed: push.removeByEndpoint(endpoint) });
});

app.put('/api/push/devices/:id', apiLimiter, (req, res) => {
    const ok = push.setMode(parseInt(req.params.id, 10), req.body && req.body.mode);
    res.status(ok ? 200 : 404).json({ success: ok });
});

app.delete('/api/push/devices/:id', apiLimiter, (req, res) => {
    const ok = push.removeById(parseInt(req.params.id, 10));
    res.status(ok ? 200 : 404).json({ success: ok });
});

app.post('/api/push/test', apiLimiter, async (req, res) => {
    const id = parseInt(req.body && req.body.id, 10);
    if (!id) return res.status(400).json({ success: false });
    const sent = await push.send('🔔 *Test-Benachrichtigung*\nSo sieht eine Meldung bei neuer Buchung aus.', 'test', { only: id });
    res.json({ success: sent, error: sent ? undefined : 'Zustellung fehlgeschlagen' });
});

app.put('/api/settings', apiLimiter, (req, res) => {
    try {
        const { settings } = req.body;
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
            return res.status(400).json({ error: 'Ungültige Einstellungen' });
        }
        const toSave = unmaskSettings(settings);
        for (const k of Object.keys(toSave)) if (!FORM_SETTINGS.includes(k)) delete toSave[k]; // own endpoints
        // Who may use the Telegram/WhatsApp bot (IDs in these lists get full rights there) and the 2FA switch:
        // only users with full rights, else "Einstellungen bearbeiten" would be a way to every other area.
        if (!permissions.isFull(req.user.permissions)) for (const k of FULL_RIGHTS_SETTINGS) delete toSave[k];
        db.setAllSettings(toSave);

        // Re-init Telegram if token changed
        if (settings.tg_token) {
            initTelegram().catch(e => console.error('Error re-init Telegram:', e));
        } else if (currentTgToken && !settings.tg_token) {
            // If token was removed, stop polling
            if (tgBot) {
                tgBot.stopPolling();
                console.log('🛑 Telegram Bot Polling gestoppt (Token entfernt).');
                tgBot = null;
                currentTgToken = null;
            }
        }

        res.json({ success: true, message: 'Einstellungen gespeichert' });
    } catch (e) {
        if (e.status === 400) return res.status(400).json({ error: e.message });
        console.error('Settings PUT Error:', e.message);
        res.status(500).json({ error: 'Einstellungen konnten nicht gespeichert werden' });
    }
});

// TV-Box app: newest build on GitHub (release "tvbox", see .github/workflows/tv-kiosk-apk.yml),
// the version the host approved and the version the box last reported.
const TVBOX_RELEASE_API = 'https://api.github.com/repos/germanbeast/RentalInvoice/releases/tags/tvbox';

function httpsJson(url, redirects = 3) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { 'User-Agent': 'beckhome-rentalinvoice', 'Accept': 'application/json' }, timeout: 10000 }, r => {
            if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && redirects > 0) {
                r.resume();
                return resolve(httpsJson(new URL(r.headers.location, url).toString(), redirects - 1));
            }
            let body = '';
            r.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
            r.on('end', () => {
                if (r.statusCode !== 200) return reject(new Error('HTTP ' + r.statusCode));
                try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
            });
        });
        req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
        req.on('error', reject);
    });
}

async function tvboxLatest() {
    const rel = await httpsJson(TVBOX_RELEASE_API);
    const assets = rel.assets || [];
    const apk = assets.find(a => a.name === 'beckhome-tv.apk');
    const ver = assets.find(a => a.name === 'version.json');
    if (!apk || !ver) throw new Error('Release unvollständig');
    const info = await httpsJson(ver.browser_download_url);
    return {
        versionCode: parseInt(info.versionCode, 10) || 0,
        versionName: String(info.versionName || ''),
        sha256: String(info.sha256 || ''),
        url: apk.browser_download_url,
        published: apk.updated_at || rel.published_at || null
    };
}

tvGuest.registerAdminRoutes(app, apiLimiter); // Abreisetag & Handtücher (Settings → TV-Box)
tvNotices.registerAdminRoutes(app, apiLimiter); // Hinweise an den Gast (Settings → TV-Box)

// The newest build on GitHub takes two requests to GitHub (several seconds, 60 per hour without a token).
// Before, the whole TV-Box page waited for them and showed only "–" until then. Now the answer is kept for
// 10 minutes and the page waits at most 2.5 s; a slower answer comes later (latestPending → the page asks again).
const TVBOX_LATEST_TTL = 10 * 60 * 1000;
let tvboxLatestCache = null; // { at, latest, error }
let tvboxLatestInflight = null;
function tvboxLatestCached(force) {
    if (!force && tvboxLatestCache && Date.now() - tvboxLatestCache.at < TVBOX_LATEST_TTL) return Promise.resolve(tvboxLatestCache);
    if (!tvboxLatestInflight) {
        tvboxLatestInflight = tvboxLatest()
            .then(latest => ({ at: Date.now(), latest, error: null }))
            // On an error keep the last good build, try again after a minute
            .catch(e => ({ at: Date.now() - TVBOX_LATEST_TTL + 60 * 1000, latest: tvboxLatestCache ? tvboxLatestCache.latest : null, error: 'GitHub nicht erreichbar: ' + e.message }))
            .then(r => { tvboxLatestCache = r; tvboxLatestInflight = null; liveEvents.changed('tvbox_latest'); return r; });
    }
    return tvboxLatestInflight;
}

app.get('/api/settings/tvbox', apiLimiter, async (req, res) => {
    const fresh = tvboxLatestCached(req.query.refresh === '1');
    const r = await Promise.race([fresh, new Promise(resolve => setTimeout(() => resolve(null), 2500))]);
    const known = r || tvboxLatestCache;
    const latest = known ? known.latest : null, error = known ? known.error : null;
    res.json({
        success: true, latest, error, latestPending: !r,
        approved: db.getSetting('tvbox_approved') || null,
        device: db.getSetting('tvbox_device') || null,
        ...tvboxRemoteState()
    });
});

function tvboxRemoteState() {
    const paired = db.getSetting('tvbox_paired');
    const strip = o => o ? { deviceId: o.deviceId, model: o.model, ip: o.ip, versionName: o.versionName,
        firstSeen: o.firstSeen, lastSeen: o.lastSeen, pairedAt: o.pairedAt } : null;
    return {
        paired: strip(paired),
        pending: [...tvboxPending.values()].filter(p => !paired || p.deviceId !== paired.deviceId).map(strip),
        live: tvboxLive && paired && tvboxLive.deviceId === paired.deviceId ? tvboxLive : null,
        config: (({ adminPin, ...rest }) => ({ ...rest, adminPin: adminPin ? true : '' }))(tvboxConfig()), // PIN stays on the server
        command: db.getSetting('tvbox_command') || null,
        commands: TVBOX_COMMANDS
    };
}

app.post('/api/settings/tvbox/pair', apiLimiter, (req, res) => {
    // The 6-digit code is shown on the TV; only whoever sees the TV can pair it
    const code = String((req.body || {}).code || '').replace(/\s+/g, '');
    const matches = /^[0-9]{6}$/.test(code) ? [...tvboxPending.values()].filter(p => p.code === code) : [];
    if (!matches.length) {
        return res.status(400).json({ error: 'Kein Fernseher zeigt diesen Code. Bitte den Code vom Bildschirm der Box abtippen.' });
    }
    // Two boxes with the same code: never guess (a made-up box could otherwise be paired instead of the real one)
    if (matches.length > 1) {
        for (const m of matches) tvboxPending.delete(m.deviceId);
        return res.status(409).json({ error: 'Diesen Code melden gerade mehrere Geräte. Bitte auf dem Fernseher einen neuen Code anzeigen lassen (App neu starten) und den neuen Code eintippen.' });
    }
    const pending = matches[0];
    const { code: _c, from: _f, ...rest } = pending;
    db.setSetting('tvbox_paired', { ...rest, pairedAt: Date.now() });
    tvboxPending.delete(pending.deviceId);
    tvboxLive = null;
    res.json({ success: true, ...tvboxRemoteState() });
});

app.post('/api/settings/tvbox/unpair', apiLimiter, (req, res) => {
    db.setSetting('tvbox_paired', null);
    tvboxLive = null;
    res.json({ success: true, ...tvboxRemoteState() });
});

app.put('/api/settings/tvbox/config', apiLimiter, (req, res) => {
    const b = req.body || {};
    const cur = tvboxConfig();
    const next = { ...cur };
    if (b.kiosk !== undefined) next.kiosk = !!b.kiosk;
    if (b.idleHours !== undefined) {
        const h = Number(b.idleHours);
        if (!Number.isFinite(h) || h < 0 || h > 48) return res.status(400).json({ error: 'Ruhezeit: 0 bis 48 Stunden (0 = aus).' });
        next.idleHours = Math.round(h * 2) / 2;
    }
    if (b.adminPin !== undefined && b.adminPin !== '') {
        const pin = String(b.adminPin).trim();
        if (!/^[0-9]{4,10}$/.test(pin)) return res.status(400).json({ error: 'Die PIN muss 4 bis 10 Ziffern haben.' });
        next.adminPin = pin;
    }
    next.version = (cur.version || 0) + 1;
    next.updatedAt = Date.now();
    db.setSetting('tvbox_config', next);
    res.json({ success: true, ...tvboxRemoteState() });
});

// Own app tiles: list of the box's apps, choice of the host (tv-apps.js)
tvApps.registerAdminRoutes(app, { limiter: apiLimiter });
tvApk.registerAdminRoutes(app, apiLimiter);

// Fernwartung (ws-scrcpy): on/off, status, and the page itself under /tv-fernwartung/ (right: settings, edit)
tvRemote.registerAdminRoutes(app, { limiter: apiLimiter });

app.post('/api/settings/tvbox/command', apiLimiter, (req, res) => {
    const type = String((req.body || {}).type || '');
    if (!TVBOX_COMMANDS.includes(type)) return res.status(400).json({ error: 'Unbekannter Befehl' });
    const prev = db.getSetting('tvbox_command') || {};
    const cmd = { seq: Math.max(Date.now(), (prev.seq || 0) + 1), type, createdAt: Date.now() };
    db.setSetting('tvbox_command', cmd);
    res.json({ success: true, command: cmd });
});

app.post('/api/settings/tvbox/approve', apiLimiter, async (req, res) => {
    try {
        const latest = await tvboxLatest();
        if (!latest.versionCode || !/^[0-9a-f]{64}$/.test(latest.sha256)) {
            return res.status(400).json({ error: 'Die Version auf GitHub hat keine gültige Prüfsumme.' });
        }
        const approved = { ...latest, approvedAt: Date.now() };
        db.setSetting('tvbox_approved', approved);
        res.json({ success: true, approved });
    } catch (e) {
        res.status(502).json({ error: 'GitHub nicht erreichbar: ' + e.message });
    }
});

// Telegram Requests API
app.get('/api/settings/telegram/requests', apiLimiter, (req, res) => {
    try {
        const requests = db.getPendingTelegramRequests();
        res.json({ success: true, requests });
    } catch (e) {
        res.status(500).json({ error: 'Anfragen konnten nicht geladen werden' });
    }
});

app.post('/api/settings/telegram/approve', apiLimiter, (req, res) => {
    try {
        const { id } = req.body;
        const success = db.approveTelegramRequest(id);
        if (success) {
            res.json({ success: true, message: 'Anfrage genehmigt' });
        } else {
            res.status(400).json({ error: 'Konnte nicht genehmigt werden (evtl. schon genehmigt)' });
        }
    } catch (e) {
        console.error('Telegram Approve Error:', e.message);
        res.status(500).json({ error: 'Fehler beim Genehmigen: ' + e.message });
    }
});

app.post('/api/settings/telegram/deny', apiLimiter, (req, res) => {
    try {
        const { id } = req.body;
        db.denyTelegramRequest(id);
        res.json({ success: true, message: 'Anfrage abgelehnt' });
    } catch (e) {
        res.status(500).json({ error: 'Fehler beim Ablehnen' });
    }
});

app.get('/api/settings/telegram/history', apiLimiter, (req, res) => {
    try {
        const history = db.getTelegramRequestHistory();
        res.json({ success: true, history });
    } catch (e) {
        res.status(500).json({ error: 'Verlauf konnte nicht geladen werden' });
    }
});

app.post('/api/settings/telegram/delete', apiLimiter, (req, res) => {
    try {
        const { id } = req.body;
        if (!id) return res.status(400).json({ error: 'id fehlt' });
        db.deleteTelegramRequest(id);
        res.json({ success: true, message: 'Eintrag gelöscht' });
    } catch (e) {
        console.error('Telegram Delete Error:', e.message);
        res.status(500).json({ error: 'Fehler beim Löschen: ' + e.message });
    }
});

app.get('/api/telegram/status', apiLimiter, (req, res) => {
    try {
        let status = 'offline';
        let botInfo = null;

        if (tgBot && currentTgToken) {
            status = 'online';
            // Try to get bot info
            tgBot.getMe()
                .then(info => {
                    res.json({
                        success: true,
                        status: 'online',
                        botInfo: {
                            username: info.username,
                            first_name: info.first_name
                        }
                    });
                })
                .catch(() => {
                    res.json({ success: true, status: 'online' });
                });
        } else {
            res.json({ success: true, status: 'offline' });
        }
    } catch (e) {
        res.json({ success: true, status: 'offline' });
    }
});

app.post('/api/settings/telegram/revoke', apiLimiter, (req, res) => {
    try {
        const { chatId } = req.body;
        if (!chatId) return res.status(400).json({ error: 'chatId fehlt' });
        db.revokeTelegramAccess(chatId);
        res.json({ success: true, message: 'Zugriff entzogen' });
    } catch (e) {
        console.error('Telegram Revoke Error:', e.message);
        res.status(500).json({ error: 'Fehler beim Entziehen: ' + e.message });
    }
});

// Upload Cloudflare/Custom Certificate for Paperless
app.post('/api/settings/paperless/upload-cert', apiLimiter, uploadCert.single('certificate'), (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Kein Zertifikat hochgeladen' });
        }
        res.json({
            success: true,
            message: 'Zertifikat erfolgreich hochgeladen',
            filename: req.file.filename,
            path: req.file.path
        });
    } catch (e) {
        console.error('Certificate Upload Error:', e.message);
        res.status(500).json({ error: 'Zertifikat konnte nicht hochgeladen werden: ' + e.message });
    }
});

// Check if certificate exists
app.get('/api/settings/paperless/cert-status', apiLimiter, (req, res) => {
    try {
        const certPath = path.join(CERTS_DIR, 'paperless-cert.pem');
        const exists = fs.existsSync(certPath);

        let certInfo = null;
        if (exists) {
            const stats = fs.statSync(certPath);
            certInfo = {
                exists: true,
                uploadedAt: stats.mtime,
                size: stats.size
            };
        }

        res.json({
            success: true,
            certificate: certInfo || { exists: false }
        });
    } catch (e) {
        console.error('Certificate Status Error:', e.message);
        res.status(500).json({ error: 'Zertifikat-Status konnte nicht abgerufen werden' });
    }
});

// Delete certificate
app.delete('/api/settings/paperless/cert', apiLimiter, (req, res) => {
    try {
        const certPath = path.join(CERTS_DIR, 'paperless-cert.pem');
        if (fs.existsSync(certPath)) {
            fs.unlinkSync(certPath);
            res.json({ success: true, message: 'Zertifikat gelöscht' });
        } else {
            res.status(404).json({ error: 'Kein Zertifikat vorhanden' });
        }
    } catch (e) {
        console.error('Certificate Delete Error:', e.message);
        res.status(500).json({ error: 'Zertifikat konnte nicht gelöscht werden: ' + e.message });
    }
});

// Test Paperless connection (server-side proxy to use custom cert)
app.post('/api/settings/paperless/test', apiLimiter, async (req, res) => {
    try {
        const { url } = req.body;
        const token = formSecret(req.body.token, { url }, 'paperless', 'token');
        if (url && !token && req.body.token === SECRET_MASK) {
            return res.status(400).json({ error: 'Die Adresse wurde geändert: bitte den API-Token neu eintragen.' });
        }
        if (!url || !token) {
            return res.status(400).json({ error: 'URL und Token erforderlich' });
        }

        // Create HTTPS agent with custom certificate if available
        const httpsAgent = createPaperlessHttpsAgent();
        const axiosConfig = {
            headers: {
                'Authorization': `Token ${token}`,
                'User-Agent': 'Ferienwohnung-Rechnung/1.0',
                'Accept': 'application/json'
            },
            timeout: 10000, // 10 second timeout
            validateStatus: (status) => status < 500 // Don't throw on 4xx errors
        };
        if (httpsAgent) {
            axiosConfig.httpsAgent = httpsAgent;
        }

        const cleanUrl = url.replace(/\/+$/, '');
        console.log('🔍 Paperless Test:', {
            url: `${cleanUrl}/api/`,
            headers: { ...axiosConfig.headers, Authorization: 'Token ***' }
        });

        const response = await axios.get(`${cleanUrl}/api/`, axiosConfig);

        console.log('✅ Paperless Response:', {
            status: response.status,
            statusText: response.statusText,
            data: response.data ? Object.keys(response.data) : 'no data'
        });

        if (response.status === 200) {
            res.json({ success: true, message: 'Paperless-Verbindung erfolgreich!' });
        } else {
            console.error('❌ Paperless Test Failed:', {
                status: response.status,
                data: response.data
            });
            res.json({
                success: false,
                error: `HTTP ${response.status}`,
                details: response.data?.detail || JSON.stringify(response.data)
            });
        }
    } catch (e) {
        console.error('❌ Paperless Test Error:', {
            message: e.message,
            status: e.response?.status,
            data: e.response?.data
        });
        res.status(500).json({
            success: false,
            error: paperlessTlsHint(e) || e.response?.data?.detail || e.message || 'Verbindungsfehler',
            details: e.response?.data ? JSON.stringify(e.response.data) : undefined
        });
    }
});

// =======================
// 9. GUESTS API
// =======================
app.get('/api/guests', apiLimiter, (req, res) => {
    try {
        const search = req.query.search || '';
        const guests = db.getAllGuests(search);
        res.json({ success: true, guests });
    } catch (e) {
        console.error('Guests GET Error:', e.message);
        res.status(500).json({ error: 'Gäste konnten nicht geladen werden' });
    }
});

app.get('/api/guests/:id', apiLimiter, (req, res) => {
    try {
        const guest = db.getGuestById(parseInt(req.params.id));
        if (!guest) return res.status(404).json({ error: 'Gast nicht gefunden' });
        const invoices = db.getInvoicesByGuestId(guest.id);
        const bookings = db.getBookingsByGuestId(guest.id);
        res.json({ success: true, guest, invoices, bookings });
    } catch (e) {
        console.error('Guest GET Error:', e.message);
        res.status(500).json({ error: 'Gast konnte nicht geladen werden' });
    }
});

app.post('/api/guests', apiLimiter, async (req, res) => {
    try {
        const { id, name, email, address, phone, notes } = req.body;
        if (!name || typeof name !== 'string' || name.trim().length === 0) {
            return res.status(400).json({ error: 'Name ist erforderlich' });
        }

        const data = { name: name.trim(), email, address, phone, notes };

        if (id) {
            const before = db.getGuestById(parseInt(id));
            db.updateGuest(parseInt(id), data);
            let codesRenamed = 0;
            if (before && before.name !== data.name) {
                try { codesRenamed = await botLogicShared.renameGuestCodes(parseInt(id), data.name); }
                catch (e) { console.warn('Türcodes konnten nicht umbenannt werden:', e.message); }
            }
            res.json({ success: true, message: 'Gast aktualisiert', guest: { id: parseInt(id), ...data }, codesRenamed });
        } else {
            const guest = db.createGuest(data);
            res.json({ success: true, message: 'Gast erstellt', guest });
        }
    } catch (e) {
        console.error('Guest POST Error:', e.message);
        res.status(500).json({ error: 'Gast konnte nicht gespeichert werden' });
    }
});

app.delete('/api/guests/:id', apiLimiter, async (req, res) => {
    try {
        const guestId = parseInt(req.params.id);
        // Cascade: delete all active Nuki PINs for this guest before deleting
        const bookings = db.getBookingsByGuestId(guestId);
        for (const booking of bookings) {
            if (booking.nuki_auth_id) {
                try {
                    await deleteNukiPin(booking.nuki_auth_id);
                } catch (nukiErr) {
                    console.warn(`Nuki PIN Löschen fehlgeschlagen für Booking ${booking.id}:`, nukiErr.message);
                }
                db.clearNukiAuth(booking.id);
            }
        }
        db.deleteGuest(guestId);
        res.json({ success: true, message: 'Gast gelöscht' });
    } catch (e) {
        console.error('Guest DELETE Error:', e.message);
        res.status(500).json({ error: 'Gast konnte nicht gelöscht werden' });
    }
});

// Delete a single Nuki PIN by booking ID
app.delete('/api/nuki/pin/:bookingId', apiLimiter, async (req, res) => {
    try {
        const bookingId = parseInt(req.params.bookingId);
        const booking = db.getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
        if (!booking) {
            return res.status(404).json({ error: 'Buchung nicht gefunden' });
        }
        // Try to revoke from Nuki API — find auth_id from DB or look it up live by PIN code
        let nukiAuthId = booking.nuki_auth_id;
        if (!nukiAuthId && booking.nuki_pin) {
            try {
                const allSettings = db.getAllSettings();
                const nuki = allSettings.nuki;
                if (nuki && nuki.token && nuki.lockId) {
                    const lockId = parseInt(nuki.lockId, 10) || nuki.lockId;
                    const listRes = await axios.get(`https://api.nuki.io/smartlock/${lockId}/auth`, {
                        headers: { 'Authorization': `Bearer ${nuki.token}`, 'Accept': 'application/json' }
                    });
                    const auths = Array.isArray(listRes.data) ? listRes.data : [];
                    const match = auths.find(a => String(a.code) === String(booking.nuki_pin));
                    if (match) nukiAuthId = match.id;
                }
            } catch (lookupErr) {
                console.warn('Nuki authId Lookup beim Löschen fehlgeschlagen:', lookupErr.message);
            }
        }
        if (nukiAuthId) {
            try {
                await deleteNukiPin(nukiAuthId);
            } catch (nukiErr) {
                console.warn(`Nuki API Löschen fehlgeschlagen (lokal trotzdem gelöscht):`, nukiErr.message);
            }
        }
        db.clearNukiAuth(bookingId);
        db.getDb().prepare('UPDATE bookings SET nuki_pin = NULL WHERE id = ?').run(bookingId);
        res.json({ success: true, message: 'Nuki-PIN gelöscht' });
    } catch (e) {
        console.error('Nuki PIN Delete Error:', e.message);
        res.status(500).json({ error: 'Nuki-PIN konnte nicht gelöscht werden: ' + e.message });
    }
});

// Create a new Nuki PIN for a guest (from the Guests UI)
app.post('/api/nuki/pin/create-for-guest', apiLimiter, async (req, res) => {
    try {
        const { guestId, arrival, departure } = req.body;
        if (!guestId || !arrival || !departure) {
            return res.status(400).json({ error: 'guestId, arrival und departure erforderlich' });
        }
        const guest = db.getGuestById(parseInt(guestId));
        if (!guest) return res.status(404).json({ error: 'Gast nicht gefunden' });

        // A code for this stay already exists (maybe with old dates) -> move it instead of adding a second one
        const fromTime = botLogicShared.parseClock(req.body.fromTime);
        const reused = await botLogicShared.reuseStayCode(guest.name, arrival, departure, fromTime);
        if (reused) {
            const rb = db.getDb().prepare('SELECT guest_id FROM bookings WHERE id = ?').get(reused.bookingId);
            if (rb && !rb.guest_id) db.getDb().prepare('UPDATE bookings SET guest_id = ? WHERE id = ?').run(guest.id, reused.bookingId);
            if (fromTime) botLogicShared.setBookingDoorTime(reused.bookingId, fromTime);
            return res.json({ success: true, pin: reused.pin, authId: reused.authId, updated: true });
        }
        const nukiResult = await createNukiPin(arrival, departure, guest.name, fromTime);
        // Check if a booking for this stay already exists
        const existingBooking = db.findBookingForStay(guest.name, arrival, departure);
        if (existingBooking) {
            db.updateBookingNukiData(existingBooking.id, nukiResult.pin, nukiResult.authId);
            if (!existingBooking.guest_id) {
                db.getDb().prepare('UPDATE bookings SET guest_id = ? WHERE id = ?').run(guest.id, existingBooking.id);
            }
        } else {
            db.createManualBooking(guest.id, guest.name, arrival, departure, nukiResult.pin, nukiResult.authId);
        }
        if (fromTime) {
            const bk = db.getDb().prepare('SELECT id FROM bookings WHERE nuki_pin = ? ORDER BY id DESC LIMIT 1').get(String(nukiResult.pin));
            if (bk) botLogicShared.setBookingDoorTime(bk.id, fromTime);
        }
        res.json({ success: true, pin: nukiResult.pin, authId: nukiResult.authId });
    } catch (e) {
        console.error('Nuki PIN Create for Guest Error:', e.message);
        res.status(500).json({ error: 'Nuki-PIN konnte nicht erstellt werden: ' + e.message });
    }
});

// Extend (update dates of) an existing Nuki PIN by booking ID
app.put('/api/nuki/pin/:bookingId/extend', apiLimiter, async (req, res) => {
    try {
        const bookingId = parseInt(req.params.bookingId);
        const { arrival, departure } = req.body;
        if (!arrival || !departure) return res.status(400).json({ error: 'arrival und departure erforderlich' });

        const booking = db.getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
        if (!booking) return res.status(404).json({ error: 'Buchung nicht gefunden' });

        const allSettings = db.getAllSettings();
        const nuki = allSettings.nuki;
        if (!nuki || !nuki.token || !nuki.lockId) throw new Error('Nuki-Zugangsdaten fehlen');

        // Existing code (found by id or by its PIN) -> change it in place; only without any code create one
        const synced = await botLogicShared.syncBookingCode(booking, { from: arrival, until: departure });
        if (synced.updated) {
            // Update local dates
            db.getDb().prepare('UPDATE bookings SET checkin = ?, checkout = ? WHERE id = ?').run(arrival, departure, bookingId);
            res.json({ success: true, pin: synced.pin });
        } else {
            // No code left in Nuki — create a new PIN
            const g = booking.guest_id ? db.getGuestById(booking.guest_id) : null;
            const guestName = (g && g.name) || (booking.summary ? booking.summary.replace(/^(Gast|Direkt|Buchung):\s*/, '') : 'Gast');
            const nukiResult = await createNukiPin(arrival, departure, guestName);
            db.updateBookingNukiData(bookingId, nukiResult.pin, nukiResult.authId);
            db.getDb().prepare('UPDATE bookings SET checkin = ?, checkout = ? WHERE id = ?').run(arrival, departure, bookingId);
            res.json({ success: true, pin: nukiResult.pin });
        }
    } catch (e) {
        console.error('Nuki PIN Extend Error:', e.message);
        res.status(500).json({ error: 'Nuki-PIN konnte nicht verlängert werden: ' + e.message });
    }
});

// =======================
// 10. INVOICES API
// =======================

app.post('/api/nuki/test', apiLimiter, async (req, res) => {
    const { lockId } = req.body;
    const token = formSecret(req.body.token, null, 'nuki', 'token');
    if (!token || !lockId) return res.status(400).json({ error: 'Token und LockID benötigt' });

    try {
        const response = await axios.get(`https://api.nuki.io/smartlock/${lockId}`, {
            headers: {
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/json'
            },
            timeout: 5000
        });
        res.json({ success: true, name: response.data.name });
    } catch (e) {
        console.error('Nuki Test Error:', e.message);
        res.status(500).json({
            error: e.response && e.response.data ? (e.response.data.message || 'API Error') : e.message
        });
    }
});

app.get('/api/invoices', apiLimiter, (req, res) => {
    try {
        const search = req.query.search || '';
        const invoices = db.getAllInvoices(search);
        // Parse JSON data for each invoice
        const parsed = invoices.map(inv => ({
            ...inv,
            data: typeof inv.data === 'string' ? JSON.parse(inv.data) : inv.data
        }));
        res.json({ success: true, invoices: parsed });
    } catch (e) {
        console.error('Invoices GET Error:', e.message);
        res.status(500).json({ error: 'Rechnungen konnten nicht geladen werden' });
    }
});

app.get('/api/invoices/guest/:guestId', apiLimiter, (req, res) => {
    try {
        const invoices = db.getInvoicesByGuestId(parseInt(req.params.guestId));
        const parsed = invoices.map(inv => ({
            ...inv,
            data: typeof inv.data === 'string' ? JSON.parse(inv.data) : inv.data
        }));
        res.json({ success: true, invoices: parsed });
    } catch (e) {
        console.error('Guest Invoices GET Error:', e.message);
        res.status(500).json({ error: 'Rechnungen konnten nicht geladen werden' });
    }
});

// Start data for "Rechnung erstellen" at a booking: always the guest of THIS booking (fresh from the database),
// plus the next free invoice number when the number in the form is already used.
app.get('/api/invoices/prefill/:bookingId', apiLimiter, (req, res) => {
    try {
        const g = addressCheck.bookingGuest(parseInt(req.params.bookingId, 10));
        if (!g) return res.status(404).json({ success: false, error: 'Buchung nicht gefunden' });
        const current = String(req.query.current || '').trim();
        const numberTaken = !current || !!db.findInvoiceByNumber(current);
        res.json({ success: true, ...g, numberTaken, nextNumber: db.getNextInvoiceNumber() });
    } catch (e) {
        console.error('Invoice prefill Error:', e.message);
        res.status(500).json({ success: false, error: 'Gastdaten konnten nicht geladen werden' });
    }
});

// Check of saved invoices/guests for another guest's address (see address-check.js)
app.get('/api/invoices/address-check', apiLimiter, (req, res) => {
    try {
        const r = addressCheck.audit();
        const canGuests = permissions.can(req.user.permissions, 'bookings', 'edit');
        res.json({ success: true, invoices: r.invoices, guests: canGuests ? r.guests : [], canGuests });
    } catch (e) {
        console.error('Address check Error:', e.message);
        res.status(500).json({ success: false, error: 'Prüfung fehlgeschlagen' });
    }
});

app.post('/api/invoices/address-check/ack', apiLimiter, (req, res) => {
    const key = String((req.body && req.body.key) || '');
    if (!/^(inv|guest):\d+:/.test(key)) return res.status(400).json({ success: false, error: 'Ungültig' });
    addressCheck.acknowledge(key);
    res.json({ success: true });
});

app.post('/api/invoices/:id/address', apiLimiter, (req, res) => {
    const address = String((req.body && req.body.address) || '').trim().slice(0, 400);
    if (address.length < 5) return res.status(400).json({ success: false, error: 'Bitte eine vollständige Anschrift angeben.' });
    const ok = addressCheck.fixInvoiceAddress(parseInt(req.params.id, 10), address);
    if (!ok) return res.status(404).json({ success: false, error: 'Rechnung nicht gefunden' });
    console.log(`🧾 Anschrift von Rechnung ${req.params.id} korrigiert (${req.user.username})`);
    res.json({ success: true });
});

app.post('/api/guests/:id/address', apiLimiter, (req, res) => {
    const address = String((req.body && req.body.address) || '').trim().slice(0, 400);
    const g = db.getGuestById(parseInt(req.params.id, 10));
    if (!g) return res.status(404).json({ success: false, error: 'Gast nicht gefunden' });
    db.updateGuest(g.id, { ...g, address: address || null });
    res.json({ success: true });
});

// Who already carries an invoice number (for the message in the form)
function invoiceClashInfo(clash) {
    if (!clash) return null;
    let d = {};
    try { d = JSON.parse(clash.data || '{}') || {}; } catch (e) { /* ignore */ }
    return { id: clash.id, number: clash.invoice_number, guest: clash.guest_name || d.gName || '', date: clash.invoice_date || null, arrival: clash.arrival || null, departure: clash.departure || null };
}

// Live check in the invoice form: is this number free? (id = the invoice being edited, it may keep its own number)
app.get('/api/invoices/number-check', apiLimiter, (req, res) => {
    try {
        const number = String(req.query.number || '').trim();
        const id = parseInt(req.query.id, 10) || null;
        const clash = number ? db.findInvoiceByNumber(number, id) : null;
        res.json({ success: true, number, taken: !!clash, takenBy: invoiceClashInfo(clash), nextNumber: db.getNextInvoiceNumber() });
    } catch (e) {
        console.error('Invoice number check Error:', e.message);
        res.status(500).json({ success: false, error: 'Prüfung fehlgeschlagen' });
    }
});

app.post('/api/invoices', apiLimiter, async (req, res) => {
    try {
        const data = req.body;
        if (!data.rNummer && !data.invoice_number) {
            return res.status(400).json({ error: 'Rechnungsnummer ist erforderlich' });
        }
        // Tie the invoice to the guest of its booking (or the guest picked in the form)
        try { await addressCheck.bindInvoiceGuest(data); }
        catch (e) { console.warn('Rechnung: Gast der Buchung nicht zuordenbar:', e.message); }
        // Voucher redeemed in the invoice form ("Gutschein einlösen")
        let voucherWarning = null, redeemVoucher = null;
        if (data.voucherCode) {
            const arrival = data.aAnreise || data.arrival || null;
            const departure = data.aAbreise || data.departure || null;
            const known = vouchers.getByCode(data.voucherCode);
            const sameInvoice = known && known.invoice_id && db.getDb().prepare('SELECT 1 FROM invoices WHERE id = ? AND invoice_number = ?').get(known.invoice_id, data.rNummer || data.invoice_number);
            const c = sameInvoice ? { ok: true, voucher: known } : vouchers.check(data.voucherCode, { checkin: arrival, checkout: departure });
            if (!c.ok) { voucherWarning = c.error; delete data.voucherCode; }
            else {
                data.voucherCode = c.voucher.code;
                redeemVoucher = c.voucher;
            }
        }
        // Which invoice is this? The form sends the id of the invoice it shows (opened from the archive or already saved).
        // Older drafts without id: the invoice with the same number counts as the same one only if it is the same stay.
        let invoiceId = parseInt(data.invoiceId, 10) || null;
        delete data.invoiceId;
        if (!invoiceId) {
            const same = db.findInvoiceByNumber(data.rNummer || data.invoice_number);
            if (same) {
                let sd = {};
                try { sd = JSON.parse(same.data || '{}') || {}; } catch (e) { /* ignore */ }
                const arrival = data.aAnreise || data.arrival || null, departure = data.aAbreise || data.departure || null;
                const sameBooking = data.bookingId && sd.bookingId && String(data.bookingId) === String(sd.bookingId);
                const sameStay = arrival && same.arrival === arrival && same.departure === departure
                    && String(same.guest_name || '').trim().toLowerCase() === String(data.gName || data.guest_name || '').trim().toLowerCase();
                if (sameBooking || sameStay) invoiceId = same.id;
            }
        }
        let result;
        try {
            result = db.saveInvoice(data, { id: invoiceId });
        } catch (e) {
            if (e.code !== 'INVOICE_NUMBER_TAKEN') throw e;
            const takenBy = invoiceClashInfo(e.clash);
            return res.status(409).json({
                success: false, numberTaken: true, takenBy, nextNumber: db.getNextInvoiceNumber(),
                error: `Rechnungsnummer ${e.number} ist schon vergeben${takenBy && takenBy.guest ? ` (${takenBy.guest})` : ''}.`
            });
        }
        if (redeemVoucher) {
            const line = (data.positions || []).filter(p => String(p.desc || '').startsWith(`Gutschein ${redeemVoucher.code}`));
            const net = -line.reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.price) || 0), 0);
            const gross = data.kleinunternehmer ? net : net * (1 + (Number(data.mwstSatz) || 0) / 100);
            const stay = data.bookingId ? { id: data.bookingId } : db.getDb().prepare('SELECT id FROM bookings WHERE checkin = ? AND checkout = ? LIMIT 1').get(data.aAnreise || null, data.aAbreise || null);
            vouchers.redeem(redeemVoucher.id, {
                invoiceId: result.id, bookingId: stay ? stay.id : null, checkin: data.aAnreise || null, checkout: data.aAbreise || null,
                value: gross > 0 ? Math.round(gross * 100) / 100 : null, via: 'Rechnung'
            });
        }
        const message = result.updated ? 'Rechnung aktualisiert' : 'Rechnung archiviert';
        res.json({ success: true, message, id: result.id, number: result.number, voucherWarning });
    } catch (e) {
        console.error('Invoice POST Error:', e.message);
        res.status(500).json({ error: 'Rechnung konnte nicht gespeichert werden' });
    }
});

app.get('/api/invoices/:id/pdf', apiLimiter, async (req, res) => {
    try {
        const invoices = db.getAllInvoices();
        const invoice = invoices.find(i => i.id === parseInt(req.params.id));
        if (!invoice) return res.status(404).json({ error: 'Rechnung nicht gefunden' });

        const data = typeof invoice.data === 'string' ? JSON.parse(invoice.data) : (invoice.data || {});
        const botLogic = require('./bot-logic');
        const { filePath } = await botLogic.generateInvoicePdf(data);

        const filename = `Rechnung-${(data.rNummer || invoice.invoice_number || 'download').replace(/[^a-zA-Z0-9-_]/g, '_')}.pdf`;
        res.download(filePath, filename, (err) => {
            fs.unlink(filePath, () => { });
            if (err && !res.headersSent) {
                res.status(500).json({ error: 'Download fehlgeschlagen' });
            }
        });
    } catch (e) {
        console.error('Invoice PDF Download Error:', e.message);
        if (!res.headersSent) res.status(500).json({ error: 'PDF-Generierung fehlgeschlagen: ' + e.message });
    }
});

app.delete('/api/invoices/:id', apiLimiter, (req, res) => {
    try {
        db.deleteInvoice(parseInt(req.params.id));
        res.json({ success: true, message: 'Rechnung gelöscht' });
    } catch (e) {
        console.error('Invoice DELETE Error:', e.message);
        res.status(500).json({ error: 'Rechnung konnte nicht gelöscht werden' });
    }
});

// =======================
// 11. BRANDING API
// =======================
app.get('/api/branding', apiLimiter, (req, res) => {
    try {
        const branding = db.getBranding();
        res.json({ success: true, branding });
    } catch (e) {
        console.error('Branding GET Error:', e.message);
        res.status(500).json({ error: 'Branding konnte nicht geladen werden' });
    }
});

app.post('/api/branding', apiLimiter, (req, res) => {
    try {
        const { logo_base64, primary_color, template_config } = req.body;

        // Validate base64 size (max 2MB)
        if (logo_base64 && logo_base64.length > 2 * 1024 * 1024) {
            return res.status(400).json({ error: 'Logo ist zu groß (max 2MB)' });
        }

        // Only overwrite what was sent: saving the settings sends just the logo and must keep the invoice template
        const current = db.getBranding() || {};
        db.saveBranding({
            logo_base64: logo_base64 !== undefined ? logo_base64 : current.logo_base64,
            primary_color: primary_color !== undefined ? primary_color : current.primary_color,
            template_config: template_config !== undefined ? template_config : current.template_config
        });
        res.json({ success: true, message: 'Branding gespeichert' });
    } catch (e) {
        console.error('Branding POST Error:', e.message);
        res.status(500).json({ error: 'Branding konnte nicht gespeichert werden' });
    }
});

// Template-specific endpoint
app.post('/api/branding/template', apiLimiter, (req, res) => {
    try {
        const { template_config } = req.body;
        const currentBranding = db.getBranding() || {};

        db.saveBranding({
            logo_base64: currentBranding.logo_base64 || null,
            primary_color: currentBranding.primary_color || null,
            template_config
        });

        res.json({ success: true, message: 'Template-Konfiguration gespeichert' });
    } catch (e) {
        console.error('Template Config POST Error:', e.message, e.stack);
        res.status(500).json({ success: false, error: 'Template-Konfiguration konnte nicht gespeichert werden' });
    }
});

// =======================
// 12. MIGRATION API (localStorage → DB)
// =======================
app.post('/api/migrate', apiLimiter, (req, res) => {
    try {
        const data = req.body;
        const results = db.migrateFromLocalStorage(data);
        res.json({
            success: true,
            message: `Migration abgeschlossen: ${results.settings} Einstellungen, ${results.invoices} Rechnungen importiert`,
            results
        });
    } catch (e) {
        console.error('Migration Error:', e.message);
        res.status(500).json({ error: 'Migration fehlgeschlagen' });
    }
});

// =======================
// 12. EXPENSES API
// =======================
// Ausgaben (Liste, Belege, Paperless): receipts.js
receipts.registerRoutes(app, { apiLimiter, multerUpload: receiptUpload, permissions });
receipts.startAutoImport();

// =======================
// 13. STATS API
// =======================
app.get('/api/stats', apiLimiter, (req, res) => {
    try {
        const stats = db.getStats();
        res.json({ success: true, stats });
    } catch (e) {
        console.error('Stats GET Error:', e.message);
        res.status(500).json({ error: 'Statistiken konnten nicht geladen werden' });
    }
});

// Jahresrückblick: key figures of one year, guest origins for the map
const yearReview = require('./year-review')({ db, axios });
const reviewYear = q => {
    const y = parseInt(q, 10);
    const now = new Date().getFullYear();
    return y >= 2000 && y <= now + 1 ? y : now;
};
app.get('/api/review', apiLimiter, (req, res) => {
    try {
        res.json({ success: true, review: { ...yearReview.build(reviewYear(req.query.year)), history: yearReview.history() } });
    } catch (e) {
        console.error('Jahresrückblick Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Jahresrückblick konnte nicht erstellt werden' });
    }
});
// Looks up a few more places on the map (OpenStreetMap, only postcode + town are sent), then returns the origins
app.post('/api/review/geo', apiLimiter, async (req, res) => {
    try {
        const year = reviewYear(req.body && req.body.year);
        const r = await yearReview.geocode(year);
        res.json({ success: true, ...r, origins: yearReview.build(year).origins });
    } catch (e) {
        console.error('Jahresrückblick Karte Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Orte konnten nicht gesucht werden' });
    }
});

// Auslastung as Excel: months of the year, channels, comparison of all years
app.get('/api/review/export.xlsx', apiLimiter, (req, res) => {
    try {
        const year = reviewYear(req.query.year);
        const r = yearReview.build(year);
        const hist = yearReview.history();
        const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
        const months = r.months.map((n, i) => {
            const days = new Date(Date.UTC(year, i + 1, 0)).getUTCDate();
            return {
                month: MONTHS[i], nights: n, days, occ: n / days, arrivals: r.arrivals[i], revenue: r.revenueByMonth[i],
                perNight: n ? r.revenueByMonth[i] / n : null,
                prevNights: r.previous ? r.previous.months[i] : null, prevRevenue: r.previous ? r.previous.revenueByMonth[i] : null
            };
        });
        const sum = k => months.reduce((s, m) => s + (m[k] || 0), 0);
        const buf = xlsxWriter.xlsx([
            {
                name: `Monate ${year}`, title: `Auslastung ${year}`, notes: [`Stand ${new Date().toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })}. Umsatz = Rechnungen nach Rechnungsdatum.`],
                columns: [
                    { header: 'Monat', key: 'month', type: 'text' }, { header: 'Belegte Nächte', key: 'nights', type: 'int' },
                    { header: 'Tage', key: 'days', type: 'int' }, { header: 'Auslastung', key: 'occ', type: 'pct' },
                    { header: 'Anreisen', key: 'arrivals', type: 'int' }, { header: 'Umsatz', key: 'revenue', type: 'money' },
                    { header: 'Umsatz pro Nacht', key: 'perNight', type: 'money' },
                    { header: `Nächte ${year - 1}`, key: 'prevNights', type: 'int' }, { header: `Umsatz ${year - 1}`, key: 'prevRevenue', type: 'money' }
                ],
                rows: months,
                totals: {
                    month: 'Jahr', nights: r.nights, days: r.days, occ: r.nights / r.days, arrivals: sum('arrivals'), revenue: r.revenue,
                    perNight: r.perNight || null, prevNights: r.previous ? r.previous.nights : null, prevRevenue: r.previous ? r.previous.revenue : null
                }
            },
            {
                name: `Kanäle ${year}`,
                columns: [
                    { header: 'Kanal', key: 'label', type: 'text' }, { header: 'Aufenthalte', key: 'stays', type: 'int' },
                    { header: 'Nächte', key: 'nights', type: 'int' }, { header: 'Umsatz (Rechnungen)', key: 'revenue', type: 'money' }
                ],
                rows: r.channels
            },
            {
                name: 'Jahresvergleich',
                columns: [
                    { header: 'Jahr', key: 'year', type: 'int' }, { header: 'Aufenthalte', key: 'stays', type: 'int' },
                    { header: 'Belegte Nächte', key: 'nights', type: 'int' }, { header: 'Auslastung', key: 'occ', type: 'pct' },
                    { header: 'Ø Nächte', key: 'avgStay', type: 'num' }, { header: 'Umsatz', key: 'revenue', type: 'money' },
                    { header: 'Umsatz pro Nacht', key: 'perNight', type: 'money' }, { header: 'Ausgaben', key: 'expenses', type: 'money' },
                    { header: 'Ergebnis', key: 'result', type: 'money' }, { header: 'Gäste', key: 'guests', type: 'int' },
                    { header: 'Stammgäste', key: 'returning', type: 'int' }
                ],
                rows: hist.map(h => ({ ...h, occ: h.occupancy / 100 }))
            }
        ]);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="Auslastung-${year}.xlsx"`);
        res.send(buf);
    } catch (e) {
        console.error('Auslastung Export Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Export fehlgeschlagen' });
    }
});

// Finanz-Auswertung: figures of a period and bulk exports (Excel, CSV, invoice PDFs as ZIP)
const xlsxWriter = require('./xlsx-writer');
const financeReport = require('./finance-report')({ db });
app.get('/api/finance', apiLimiter, (req, res) => {
    try {
        const r = financeReport.report(req.query);
        res.json({ success: true, report: r, years: yearReview.years(), tables: financeReport.tables });
    } catch (e) {
        console.error('Finanz-Auswertung Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Auswertung konnte nicht erstellt werden' });
    }
});
app.get('/api/finance/export.xlsx', apiLimiter, (req, res) => {
    try {
        const r = financeReport.report(req.query);
        const buf = financeReport.workbook(r);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="Finanzen_${financeReport.fileBase(r)}.xlsx"`);
        res.send(buf);
    } catch (e) {
        console.error('Finanz-Export Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Export fehlgeschlagen' });
    }
});
app.get('/api/finance/export.csv', apiLimiter, (req, res) => {
    try {
        const r = financeReport.report(req.query);
        const kind = String(req.query.kind || 'invoices');
        const text = financeReport.csvOf(r, kind);
        if (text == null) return res.status(400).json({ success: false, error: 'Unbekannte Tabelle' });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${financeReport.tables[kind]}_${financeReport.fileBase(r)}.csv"`);
        res.send(text);
    } catch (e) {
        console.error('Finanz-CSV Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Export fehlgeschlagen' });
    }
});
// All CSV tables in one ZIP
app.get('/api/finance/export-csv.zip', apiLimiter, (req, res) => {
    try {
        const r = financeReport.report(req.query);
        const files = Object.entries(financeReport.tables).map(([kind, file]) => ({ name: `${file}_${financeReport.fileBase(r)}.csv`, data: financeReport.csvOf(r, kind) }));
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="Finanzen-CSV_${financeReport.fileBase(r)}.zip"`);
        res.send(xlsxWriter.zip(files));
    } catch (e) {
        console.error('Finanz-CSV-ZIP Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Export fehlgeschlagen' });
    }
});
// Belege (Fotos/PDFs) der Ausgaben eines Zeitraums als ZIP, Dateiname Datum_Händler_Betrag
app.get('/api/finance/receipts.zip', apiLimiter, (req, res) => {
    try {
        const r = financeReport.report(req.query);
        const files = receipts.receiptFilesBetween(r.from, r.to);
        if (!files.length) return res.status(404).json({ success: false, error: 'Keine Belegdateien im Zeitraum' });
        files.push({ name: `Ausgaben_${financeReport.fileBase(r)}.csv`, data: financeReport.csvOf(r, 'expenses') });
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="Belege_${financeReport.fileBase(r)}.zip"`);
        res.send(xlsxWriter.zip(files));
    } catch (e) {
        console.error('Beleg-ZIP Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Export fehlgeschlagen' });
    }
});
// Invoice PDFs of the period as ZIP (made one after another, a few seconds per invoice)
let financePdfBusy = false;
app.get('/api/finance/invoices.zip', apiLimiter, async (req, res) => {
    if (financePdfBusy) return res.status(429).json({ success: false, error: 'Es läuft schon ein PDF-Export. Bitte kurz warten.' });
    financePdfBusy = true;
    try {
        const r = financeReport.report(req.query);
        const numbers = new Set(r.invoices.map(i => i.number));
        if (!numbers.size) return res.status(404).json({ success: false, error: 'Keine Rechnungen im Zeitraum' });
        if (numbers.size > 300) return res.status(400).json({ success: false, error: 'Mehr als 300 Rechnungen. Bitte einen kürzeren Zeitraum wählen.' });
        const botLogic = require('./bot-logic');
        const rows = db.getDb().prepare(`SELECT invoice_number, invoice_date, data FROM invoices WHERE invoice_number IN (${[...numbers].map(() => '?').join(',')}) ORDER BY invoice_date, invoice_number`).all(...numbers);
        const files = [];
        const failed = [];
        for (const row of rows) {
            let filePath = null;
            try {
                const data = JSON.parse(row.data || '{}');
                ({ filePath } = await botLogic.generateInvoicePdf(data));
                const safe = String(row.invoice_number).replace(/[^a-zA-Z0-9-_]/g, '_');
                files.push({ name: `${row.invoice_date || 'ohne-Datum'}_Rechnung-${safe}.pdf`, data: fs.readFileSync(filePath) });
            } catch (e) {
                failed.push(`${row.invoice_number}: ${e.message}`);
            } finally {
                if (filePath) fs.unlink(filePath, () => { });
            }
        }
        if (failed.length) files.push({ name: 'FEHLER.txt', data: 'Diese Rechnungen konnten nicht als PDF erstellt werden:\r\n' + failed.join('\r\n') });
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="Rechnungen_${financeReport.fileBase(r)}.zip"`);
        res.send(xlsxWriter.zip(files));
    } catch (e) {
        console.error('Rechnungs-ZIP Fehler:', e.message);
        if (!res.headersSent) res.status(500).json({ success: false, error: 'PDF-Export fehlgeschlagen' });
    } finally {
        financePdfBusy = false;
    }
});

// =======================
// 12b. ESTATE MANAGEMENT API
// =======================

// Fahrtkostenabrechnung
app.get('/api/estate/mileage', apiLimiter, (req, res) => {
    try {
        const mileage = db.getAllEstateMileage();
        res.json({ success: true, mileage });
    } catch (e) {
        console.error('Estate Mileage GET Error:', e.message);
        res.status(500).json({ error: 'Fahrtkostenabrechnung konnte nicht geladen werden' });
    }
});

app.post('/api/estate/mileage', apiLimiter, (req, res) => {
    try {
        const { date, from_location, to_location, purpose, distance_km, rate_per_km, notes } = req.body;

        if (!date || !from_location || !to_location || !purpose || !distance_km) {
            return res.status(400).json({ error: 'Alle Pflichtfelder müssen ausgefüllt werden' });
        }

        if (isNaN(distance_km) || distance_km <= 0) {
            return res.status(400).json({ error: 'Ungültige Kilometerangabe' });
        }

        const mileage = db.createEstateMileage({ date, from_location, to_location, purpose, distance_km, rate_per_km, notes });
        res.json({ success: true, message: 'Fahrtkosten gespeichert', mileage });
    } catch (e) {
        console.error('Estate Mileage POST Error:', e.message);
        res.status(500).json({ error: 'Fahrtkosten konnten nicht gespeichert werden' });
    }
});

app.delete('/api/estate/mileage/:id', apiLimiter, (req, res) => {
    try {
        db.deleteEstateMileage(parseInt(req.params.id));
        res.json({ success: true, message: 'Fahrtkosten gelöscht' });
    } catch (e) {
        console.error('Estate Mileage DELETE Error:', e.message);
        res.status(500).json({ error: 'Fahrtkosten konnten nicht gelöscht werden' });
    }
});

// Aufwendungen/Auslagen
app.get('/api/estate/expenses', apiLimiter, (req, res) => {
    try {
        const expenses = db.getAllEstateExpenses();
        res.json({ success: true, expenses });
    } catch (e) {
        console.error('Estate Expenses GET Error:', e.message);
        res.status(500).json({ error: 'Aufwendungen konnten nicht geladen werden' });
    }
});

app.post('/api/estate/expenses', apiLimiter, (req, res) => {
    try {
        const { date, category, description, amount, receipt_file, notes } = req.body;

        if (!date || !category || !description || !amount) {
            return res.status(400).json({ error: 'Alle Pflichtfelder müssen ausgefüllt werden' });
        }

        if (isNaN(amount) || amount <= 0) {
            return res.status(400).json({ error: 'Ungültiger Betrag' });
        }

        const expense = db.createEstateExpense({ date, category, description, amount, receipt_file, notes });
        res.json({ success: true, message: 'Aufwendung gespeichert', expense });
    } catch (e) {
        console.error('Estate Expense POST Error:', e.message);
        res.status(500).json({ error: 'Aufwendung konnte nicht gespeichert werden' });
    }
});

app.delete('/api/estate/expenses/:id', apiLimiter, (req, res) => {
    try {
        db.deleteEstateExpense(parseInt(req.params.id));
        res.json({ success: true, message: 'Aufwendung gelöscht' });
    } catch (e) {
        console.error('Estate Expense DELETE Error:', e.message);
        res.status(500).json({ error: 'Aufwendung konnte nicht gelöscht werden' });
    }
});

// Rechnungen
app.get('/api/estate/invoices', apiLimiter, (req, res) => {
    try {
        const invoices = db.getAllEstateInvoices();
        res.json({ success: true, invoices });
    } catch (e) {
        console.error('Estate Invoices GET Error:', e.message);
        res.status(500).json({ error: 'Rechnungen konnten nicht geladen werden' });
    }
});

app.post('/api/estate/invoices', apiLimiter, (req, res) => {
    try {
        const { date, vendor, invoice_number, description, amount, file_path, category, notes } = req.body;

        if (!date || !vendor || !description || !amount) {
            return res.status(400).json({ error: 'Alle Pflichtfelder müssen ausgefüllt werden' });
        }

        if (isNaN(amount) || amount <= 0) {
            return res.status(400).json({ error: 'Ungültiger Betrag' });
        }

        const invoice = db.createEstateInvoice({ date, vendor, invoice_number, description, amount, file_path, category, notes });
        res.json({ success: true, message: 'Rechnung gespeichert', invoice });
    } catch (e) {
        console.error('Estate Invoice POST Error:', e.message);
        res.status(500).json({ error: 'Rechnung konnte nicht gespeichert werden' });
    }
});

app.delete('/api/estate/invoices/:id', apiLimiter, (req, res) => {
    try {
        db.deleteEstateInvoice(parseInt(req.params.id));
        res.json({ success: true, message: 'Rechnung gelöscht' });
    } catch (e) {
        console.error('Estate Invoice DELETE Error:', e.message);
        res.status(500).json({ error: 'Rechnung konnte nicht gelöscht werden' });
    }
});

// Statistiken & PDF-Vorbereitung
app.get('/api/estate/stats', apiLimiter, (req, res) => {
    try {
        const stats = db.getEstateStats();
        res.json({ success: true, stats });
    } catch (e) {
        console.error('Estate Stats GET Error:', e.message);
        res.status(500).json({ error: 'Statistiken konnten nicht geladen werden' });
    }
});

// PDF-Abrechnung generieren
app.post('/api/estate/generate-report', apiLimiter, async (req, res) => {
    try {
        const mileage = db.getAllEstateMileage();
        const expenses = db.getAllEstateExpenses();
        const invoices = db.getAllEstateInvoices();
        const stats = db.getEstateStats();

        const html = renderEstateReportHtml({ mileage, expenses, invoices, stats });

        const browser = await puppeteer.launch({
            headless: 'new',
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
        });
        const page = await browser.newPage();
        await page.setRequestInterception(true);
        page.on('request', (request) => {
            // only the page itself and inline data: no iframes to file://, localhost or the local network
            const mainDoc = request.resourceType() === 'document' && request.frame() === page.mainFrame() && request.url() === 'about:blank';
            if (mainDoc || request.url().startsWith('data:')) request.continue();
            else request.abort();
        });
        await page.setContent(html, { waitUntil: 'load', timeout: 60000 });
        const pdf = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '20mm', right: '15mm', bottom: '20mm', left: '15mm' }
        });
        await browser.close();

        res.contentType('application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Erbverwaltung-Abrechnung-${new Date().toISOString().split('T')[0]}.pdf"`);
        res.send(pdf);
    } catch (e) {
        console.error('Estate Report Generation Error:', e.message);
        res.status(500).json({ error: 'PDF-Generierung fehlgeschlagen: ' + e.message });
    }
});

// UPDATE Endpoints for Edit Feature
app.put('/api/estate/mileage/:id', apiLimiter, (req, res) => {
    try {
        const { id } = req.params;
        const { date, from_location, to_location, purpose, distance_km, rate_per_km, notes } = req.body;

        if (!date || !from_location || !to_location || !purpose || !distance_km) {
            return res.status(400).json({ error: 'Alle Pflichtfelder müssen ausgefüllt werden' });
        }

        if (isNaN(distance_km) || distance_km <= 0) {
            return res.status(400).json({ error: 'Ungültige Kilometerangabe' });
        }

        db.updateEstateMileage(parseInt(id), { date, from_location, to_location, purpose, distance_km, rate_per_km, notes });
        res.json({ success: true, message: 'Fahrtkosten aktualisiert' });
    } catch (e) {
        console.error('Estate Mileage PUT Error:', e.message);
        res.status(500).json({ error: 'Fahrtkosten konnten nicht aktualisiert werden' });
    }
});

app.put('/api/estate/expenses/:id', apiLimiter, (req, res) => {
    try {
        const { id } = req.params;
        const { date, category, description, amount, receipt_file, notes } = req.body;

        if (!date || !category || !description || !amount) {
            return res.status(400).json({ error: 'Alle Pflichtfelder müssen ausgefüllt werden' });
        }

        if (isNaN(amount) || amount <= 0) {
            return res.status(400).json({ error: 'Ungültiger Betrag' });
        }

        db.updateEstateExpense(parseInt(id), { date, category, description, amount, receipt_file, notes });
        res.json({ success: true, message: 'Aufwendung aktualisiert' });
    } catch (e) {
        console.error('Estate Expense PUT Error:', e.message);
        res.status(500).json({ error: 'Aufwendung konnte nicht aktualisiert werden' });
    }
});

app.put('/api/estate/invoices/:id', apiLimiter, (req, res) => {
    try {
        const { id } = req.params;
        const { date, vendor, invoice_number, description, amount, file_path, category, notes } = req.body;

        if (!date || !vendor || !description || !amount) {
            return res.status(400).json({ error: 'Alle Pflichtfelder müssen ausgefüllt werden' });
        }

        if (isNaN(amount) || amount <= 0) {
            return res.status(400).json({ error: 'Ungültiger Betrag' });
        }

        db.updateEstateInvoice(parseInt(id), { date, vendor, invoice_number, description, amount, file_path, category, notes });
        res.json({ success: true, message: 'Rechnung aktualisiert' });
    } catch (e) {
        console.error('Estate Invoice PUT Error:', e.message);
        res.status(500).json({ error: 'Rechnung konnte nicht aktualisiert werden' });
    }
});

// File Upload for Estate Expenses/Invoices
app.post('/api/estate/upload', apiLimiter, upload.single('file'), (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Keine Datei hochgeladen' });
        }

        const filePath = `/uploads/estate/${req.file.filename}`;
        res.json({ success: true, filePath, filename: req.file.originalname });
    } catch (e) {
        console.error('Estate Upload Error:', e.message);
        res.status(500).json({ error: 'Datei konnte nicht hochgeladen werden' });
    }
});

// Serve uploaded files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Paperless NGX Sync for Estate Invoices
app.post('/api/estate/paperless-sync', apiLimiter, async (req, res) => {
    try {
        const allSettings = db.getAllSettings();
        const pl = allSettings.paperless || {};
        const tag = allSettings.paperless_estate_tag || 'Erbverwaltung';
        const amountFieldName = allSettings.paperless_amount_field || 'Betrag';

        if (!pl.url || !pl.token) {
            return res.status(400).json({ error: 'Paperless-Zugangsdaten nicht konfiguriert' });
        }

        // Create HTTPS agent with custom certificate if available
        const httpsAgent = createPaperlessHttpsAgent();
        const axiosConfig = {
            headers: {
                'Authorization': `Token ${pl.token}`,
                'User-Agent': 'Ferienwohnung-Rechnung/1.0',
                'Accept': 'application/json'
            }
        };
        if (httpsAgent) {
            axiosConfig.httpsAgent = httpsAgent;
        }

        // 1. Get Tag ID from Paperless
        const tagsRes = await axios.get(`${pl.url}/api/tags/?name__icontains=${encodeURIComponent(tag)}`, axiosConfig);
        const tagObj = tagsRes.data.results.find(t => t.name.toLowerCase() === tag.toLowerCase());
        if (!tagObj) return res.json({ success: true, message: `Tag "${tag}" nicht in Paperless gefunden.`, count: 0 });

        // 2. Search documents with this tag
        const docsRes = await axios.get(`${pl.url}/api/documents/?tags__id__all=${tagObj.id}`, axiosConfig);

        // 3. Get Custom Fields definitions
        const fieldsRes = await axios.get(`${pl.url}/api/custom_fields/`, axiosConfig);
        const amountFieldDef = fieldsRes.data.results.find(f => f.name.toLowerCase() === amountFieldName.toLowerCase());

        let count = 0;
        for (const doc of docsRes.data.results) {
            // Check if already synced
            if (db.getEstateInvoiceByPaperlessId(doc.id)) continue;

            let amount = 0;
            if (amountFieldDef && doc.custom_fields) {
                const fieldVal = doc.custom_fields.find(cf => cf.field === amountFieldDef.id);
                if (fieldVal && fieldVal.value) amount = parseFloat(fieldVal.value);
            }

            db.createEstateInvoice({
                date: doc.created ? doc.created.split('T')[0] : (doc.added ? doc.added.split('T')[0] : new Date().toISOString().split('T')[0]),
                vendor: 'Paperless Import',
                invoice_number: doc.id.toString(),
                description: doc.title,
                amount: amount,
                file_path: `${pl.url}/api/documents/${doc.id}/download/`,
                category: 'Paperless',
                notes: `Importiert von Paperless NGX (Doc ID: ${doc.id})`
            });
            count++;
        }

        res.json({ success: true, message: `${count} neue Rechnungen aus Paperless synchronisiert`, count });
    } catch (e) {
        console.error('Estate Paperless Sync Error:', e.message);
        res.status(500).json({ error: 'Synchronisierung fehlgeschlagen: ' + e.message });
    }
});

// =======================
// 13. PROTECTED SERVICE API ROUTES
// =======================

// API: Generate PDF
app.post('/api/generate-pdf', apiLimiter, async (req, res) => {
    try {
        const { html } = req.body;
        if (!html) return res.status(400).json({ error: 'HTML content is required' });

        if (html.length > 1024 * 1024) {
            return res.status(400).json({ error: 'HTML content too large' });
        }

        const browser = await puppeteer.launch({
            headless: 'new',
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu',
                '--no-first-run',
                '--no-zygote',
                '--single-process'
            ]
        });
        const page = await browser.newPage();

        await page.setRequestInterception(true);
        // Only the page itself and inline data: nothing from the network or the server (no iframes to
        // http://localhost/…, file:// or the local network)
        page.on('request', (request) => {
            const mainDoc = request.resourceType() === 'document' && request.frame() === page.mainFrame() && request.url() === 'about:blank';
            if (mainDoc || request.url().startsWith('data:')) {
                request.continue();
            } else {
                request.abort();
            }
        });

        await page.setContent(html, { waitUntil: 'load', timeout: 60000 });

        const pdf = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '0', right: '0', bottom: '0', left: '0' },
            preferCSSPageSize: true,
            scale: 0.85
        });

        await browser.close();

        res.contentType('application/pdf');
        res.send(pdf);
    } catch (error) {
        console.error('PDF Generation Error:', error.message);
        res.status(500).json({ error: 'PDF-Generierung fehlgeschlagen' });
    }
});

// API: Nuki Create PIN (Server-side)
app.post('/api/nuki/create-pin', apiLimiter, async (req, res) => {
    try {
        const { arrival, departure, guestName } = req.body;
        const ymd = /^\d{4}-\d{2}-\d{2}$/;
        if (!ymd.test(String(arrival || '')) || !ymd.test(String(departure || '')) || departure <= arrival) {
            return res.status(400).json({ error: 'Bitte gültige An- und Abreise angeben' });
        }
        const fromTime = botLogicShared.parseClock(req.body.fromTime);
        const reused = await botLogicShared.reuseStayCode(guestName, arrival, departure, fromTime);
        if (reused) {
            if (fromTime) botLogicShared.setBookingDoorTime(reused.bookingId, fromTime);
            return res.json({ success: true, pin: reused.pin, authId: reused.authId, updated: true });
        }
        const result = await createNukiPin(arrival, departure, guestName, fromTime);
        if (fromTime && result && result.pin) {
            const bk = db.getDb().prepare('SELECT id FROM bookings WHERE nuki_pin = ? ORDER BY id DESC LIMIT 1').get(String(result.pin))
                || db.findBookingForStay(guestName, arrival, departure);
            if (bk) botLogicShared.setBookingDoorTime(bk.id, fromTime);
        }
        res.json(result);
    } catch (error) {
        console.error('Nuki Server API Error:', error.message);
        res.status(500).json({ error: 'Nuki PIN-Generierung fehlgeschlagen', details: error.message });
    }
});

// API: Delete Nuki PIN by PIN code (for form reset cleanup)
app.post('/api/nuki/delete-pin-by-code', apiLimiter, async (req, res) => {
    try {
        const { pin } = req.body;
        if (!pin) return res.status(400).json({ error: 'PIN-Code fehlt' });

        const allSettings = db.getAllSettings();
        const nuki = allSettings.nuki;
        if (!nuki || !nuki.token || !nuki.lockId) {
            return res.json({ success: false, error: 'Nuki-Zugangsdaten fehlen' });
        }

        // Look up auth_id by PIN code
        const lockId = parseInt(nuki.lockId, 10) || nuki.lockId;
        const listRes = await axios.get(`https://api.nuki.io/smartlock/${lockId}/auth`, {
            headers: { 'Authorization': `Bearer ${nuki.token}`, 'Accept': 'application/json' }
        });
        const auths = Array.isArray(listRes.data) ? listRes.data : [];
        const match = auths.find(a => String(a.code) === String(pin));

        if (match) {
            await deleteNukiPin(match.id);
            res.json({ success: true, message: 'Nuki-PIN gelöscht' });
        } else {
            res.json({ success: false, error: 'PIN nicht bei Nuki gefunden' });
        }
    } catch (error) {
        console.error('Nuki Delete by Code Error:', error.message);
        res.status(500).json({ error: 'Fehler beim Löschen: ' + error.message });
    }
});

// SMTP: one transport for every mail from the admin app. Port 465 speaks TLS from the start, 587/25 use STARTTLS.
function smtpTransport(m, timeout = 10000) {
    const port = parseInt(m.port, 10) || 587;
    return nodemailer.createTransport({
        host: String(m.host).trim(), port, secure: port === 465,
        auth: m.user ? { user: String(m.user).trim(), pass: m.pass || '' } : undefined,
        connectionTimeout: timeout, greetingTimeout: timeout, socketTimeout: timeout * 2
    });
}

/** "Absender Name" may be a plain name ("Ferienwohnung Beckhome") or a whole address: a name goes in front of the login address. */
function smtpFrom(m) {
    const from = String(m.from || '').trim();
    if (/@/.test(from)) return from;
    return from ? { name: from, address: String(m.user || '').trim() } : String(m.user || '').trim();
}

/** Plain German explanation of a nodemailer error, for the test button. */
function smtpErrorText(e, m) {
    const code = e && e.code;
    const rc = e && e.responseCode;
    const raw = String((e && (e.response || e.message)) || '').slice(0, 300);
    const port = parseInt(m.port, 10) || 587;
    if (code === 'EAUTH' || rc === 535 || rc === 534) return `Anmeldung abgelehnt: Benutzer oder Passwort stimmt nicht (bei Gmail/Outlook/GMX ggf. ein App-Passwort nötig). Server: ${raw}`;
    if (code === 'EDNS' || /ENOTFOUND|EAI_AGAIN/.test(raw)) return `Server „${m.host}“ nicht gefunden – Host prüfen.`;
    if (code === 'ETIMEDOUT' || /timeout/i.test(raw)) return `Keine Antwort von ${m.host}:${port}. Port prüfen (meist 587, sonst 465) oder ob der Server ausgehende Mails auf diesem Port sperrt.`;
    if (/ECONNREFUSED/.test(raw)) return `Verbindung zu ${m.host}:${port} abgelehnt – Port prüfen (587 oder 465).`;
    if (/wrong version number|ssl3_get_record|EPROTO/i.test(raw)) return `Verschlüsselung passt nicht zum Port ${port}: Port 465 = SSL/TLS, Port 587 = STARTTLS. Bitte den anderen Port versuchen.`;
    if (/certificate|self.signed|CERT_/i.test(raw)) return `Das Zertifikat des Mailservers ist ungültig (${raw}). Host-Name genau so eintragen, wie er im Zertifikat steht.`;
    if (e && Array.isArray(e.rejected) && e.rejected.length) return `Der Server hat den Empfänger ${e.rejected.join(', ')} abgelehnt. Server: ${raw}`;
    if (code === 'EENVELOPE' || (rc >= 550 && rc < 560)) return `Der Server hat die Mail nicht angenommen (oft: Absender passt nicht zum Konto). Server: ${raw}`;
    return `Versand fehlgeschlagen: ${raw}`;
}

// API: send a test mail with the access in the form (also before saving). The password mask stands for the stored
// password only while host and user are unchanged (see formSecret).
app.post('/api/settings/smtp/test', apiLimiter, async (req, res) => {
    const b = req.body || {};
    const m = {
        host: String(b.host || '').trim(),
        port: String(b.port || '').trim(),
        user: String(b.user || '').trim(),
        from: String(b.from || '').trim()
    };
    m.pass = formSecret(String(b.pass || ''), { host: m.host, user: m.user }, 'smtp', 'pass');
    const to = String(b.to || '').trim();
    if (!m.host) return res.status(400).json({ success: false, error: 'Bitte zuerst den SMTP-Host eintragen.' });
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return res.status(400).json({ success: false, error: 'Bitte eine gültige Empfänger-Adresse für die Test-Mail eintragen.' });
    if (b.pass === SECRET_MASK && !m.pass) {
        return res.status(400).json({ success: false, error: 'Server oder Benutzer wurde geändert: bitte das Passwort neu eintragen.' });
    }
    const steps = [];
    const transporter = smtpTransport(m, 15000);
    try {
        try {
            await transporter.verify();
            steps.push(`Verbindung zu ${m.host}:${parseInt(m.port, 10) || 587} und Anmeldung als ${m.user || '(ohne Anmeldung)'} erfolgreich`);
        } catch (e) {
            return res.json({ success: false, stage: 'connect', steps, error: smtpErrorText(e, m) });
        }
        let title = 'Ferienwohnung';
        try { title = (guestPortal.getSite() || {}).title || title; } catch (e) { /* keep default */ }
        const now = new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
        const info = await transporter.sendMail({
            from: smtpFrom(m),
            to,
            subject: `Test-Mail von ${title} (${now})`,
            text: `Hallo,\n\ndies ist eine Test-Mail aus den Einstellungen → E-Mail (SMTP).\n\n` +
                `Wenn sie angekommen ist, funktioniert der E-Mail-Versand (Rechnungen, Gäste-Chat, Zugangscodes).\n` +
                `Bitte auch kurz im Spam-Ordner nachsehen, falls sie dort gelandet ist.\n\n` +
                `Server: ${m.host}:${parseInt(m.port, 10) || 587}\nGesendet: ${now}\n`
        });
        const rejected = (info.rejected || []).map(String);
        if (rejected.length) {
            return res.json({ success: false, stage: 'send', steps, error: `Der Server hat den Empfänger abgelehnt: ${rejected.join(', ')}. ${String(info.response || '').slice(0, 200)}` });
        }
        steps.push(`Mail an ${to} vom Server angenommen${info.response ? ` (${String(info.response).slice(0, 120)})` : ''}`);
        res.json({ success: true, steps, messageId: info.messageId || '' });
    } catch (e) {
        console.error('SMTP-Test:', e.message);
        res.json({ success: false, stage: 'send', steps, error: smtpErrorText(e, m) });
    } finally {
        transporter.close();
    }
});

// API: Send Email
app.post('/api/send-email', apiLimiter, async (req, res) => {
    try {
        const { to, subject, body, pdfBuffer, fileName } = req.body;
        // The SMTP access saved in the settings wins; the password never has to come from the browser
        const stored = db.getAllSettings().smtp;
        const smtpConfig = stored && stored.host ? stored : req.body.smtpConfig;

        if (!to || !subject || !smtpConfig || !smtpConfig.host) {
            return res.status(400).json({ error: 'Pflichtfelder fehlen' });
        }

        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(to)) {
            return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
        }

        const transporter = smtpTransport(smtpConfig);

        const mailOptions = {
            from: smtpFrom(smtpConfig),
            to,
            subject: String(subject).substring(0, 200),
            text: String(body || '').substring(0, 10000),
            attachments: pdfBuffer ? [
                {
                    filename: String(fileName || 'Rechnung.pdf').replace(/[^a-zA-Z0-9._-]/g, '_'),
                    content: Buffer.from(pdfBuffer, 'base64')
                }
            ] : []
        };

        await transporter.sendMail(mailOptions);
        res.json({ success: true, message: 'E-Mail erfolgreich gesendet' });
    } catch (error) {
        console.error('Email Error:', error.message);
        res.status(500).json({ error: 'E-Mail-Versand fehlgeschlagen' });
    }
});

// API: manual calendar sync (Booking.com + Airbnb) - same logic as the 15-minute job
app.post('/api/ical/sync', apiLimiter, async (req, res) => {
    try {
        // Optionally persist freshly entered calendar links (only these two keys are touched)
        const body = req.body || {};
        for (const key of ['booking_ical', 'airbnb_ical']) {
            if (typeof body[key] === 'string') {
                const url = body[key].trim();
                if (url && !/^https?:\/\//i.test(url)) {
                    return res.status(400).json({ success: false, error: `Ungültiger Link (${key === 'airbnb_ical' ? 'Airbnb' : 'Booking.com'}): muss mit https:// beginnen.` });
                }
                db.setSetting(key, url);
            }
        }
        const result = await runIcalSync({ manual: true });
        if (result.busy) return res.status(409).json({ success: false, error: 'Eine Abfrage läuft bereits – bitte kurz warten.' });
        if (result.noFeeds) return res.status(400).json({ success: false, error: 'Kein iCal-Link hinterlegt (Booking.com oder Airbnb).' });
        res.json({ success: true, ...result });
    } catch (e) {
        console.error('Manuelle iCal-Abfrage Fehler:', e.message);
        res.status(500).json({ success: false, error: 'Abfrage fehlgeschlagen: ' + e.message });
    }
});

// API: Fetch iCal Calendar
app.post('/api/calendar/fetch', apiLimiter, async (req, res) => {
    const { url } = req.body;

    if (!url || typeof url !== 'string') {
        return res.status(400).json({ error: 'URL is required' });
    }

    // Public addresses only, checked again on every connection and redirect (safe-http.js). The old name-only check
    // let through e.g. a host name pointing to 127.0.0.1, [::ffff:127.0.0.1] or a redirect into the home network.
    try {
        safeHttp.checkUrl(url);
    } catch (e) {
        return res.status(400).json({ error: e.code === 'EBLOCKED' ? 'Interne URLs sind nicht erlaubt' : e.message });
    }

    try {
        const response = await safeHttp.get(axios, url, {
            timeout: 10000,
            maxContentLength: 5 * 1024 * 1024,
            headers: { 'User-Agent': 'RentalInvoice/1.0' }
        });
        const events = parseIcalEvents(response.data).map(ev => ({
            summary: String(ev.summary || '').substring(0, 500),
            start: ev.start,
            end: ev.end,
            description: String(ev.description || '').substring(0, 2000),
            uid: ev.uid.substring(0, 200)
        }));

        events.sort((a, b) => new Date(b.start) - new Date(a.start));
        res.json({ success: true, events });
    } catch (error) {
        console.error('iCal Fetch Error:', error.message);
        if (error.code === 'EBLOCKED') return res.status(400).json({ error: 'Interne URLs sind nicht erlaubt' });
        res.status(500).json({ error: 'Kalender konnte nicht geladen werden' });
    }
});

// =======================
// System & Updates
// =======================
app.get('/api/changelog', (req, res) => {
    try {
        const changelogPath = path.join(__dirname, 'changelog.json');
        if (fs.existsSync(changelogPath)) {
            const data = JSON.parse(fs.readFileSync(changelogPath, 'utf8'));
            const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
            res.json({ success: true, currentVersion: packageJson.version, releases: data.releases || [] });
        } else {
            res.json({ success: false, message: 'Changelog nicht gefunden' });
        }
    } catch (e) {
        res.json({ success: false, message: e.message });
    }
});

// Prüft per git fetch, ob auf origin/main neuere Commits liegen (ohne zu installieren)
app.get('/api/update/check', apiLimiter, (req, res) => {
    const execOpts = { timeout: 30000, cwd: __dirname };
    exec('git fetch origin main', execOpts, (fetchErr, _o, fetchStderr) => {
        if (fetchErr) {
            const detail = (fetchStderr || fetchErr.message || '').trim();
            return res.status(500).json({ success: false, message: `Update-Prüfung fehlgeschlagen: ${detail}` });
        }
        exec('git rev-list --count HEAD..origin/main', execOpts, (countErr, countOut) => {
            if (countErr) return res.status(500).json({ success: false, message: countErr.message });
            const behind = parseInt(String(countOut).trim(), 10) || 0;
            const currentVersion = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version;
            exec('git show origin/main:package.json', execOpts, (showErr, showOut) => {
                let remoteVersion = currentVersion;
                if (!showErr) {
                    try { remoteVersion = JSON.parse(showOut).version || currentVersion; } catch (e) { /* ignore */ }
                }
                res.json({ success: true, updateAvailable: behind > 0, behind, currentVersion, remoteVersion });
            });
        });
    });
});

// The server checkout is a pure deployment copy (database, .env, sessions are git-ignored), so the update
// does not merge: it fetches origin/main and resets to it. A former `git pull` + `git stash pop` could end in
// a merge conflict (e.g. package-lock.json changed by npm install) which then blocked every later update
// ("you have unmerged files"). Local changes to tracked files are kept in `git stash list` for recovery.
app.post('/api/update', apiLimiter, (req, res) => {
    const execOpts = { timeout: 10000, cwd: __dirname };
    const run = (cmd, opts = {}) => new Promise((resolve, reject) => {
        exec(cmd, { ...execOpts, ...opts }, (err, stdout, stderr) => {
            if (err) { err.detail = String(stderr || err.message || '').trim(); return reject(err); }
            resolve(String(stdout).trim());
        });
    });
    const tryRun = (cmd, opts) => run(cmd, opts).catch(e => { console.warn(`Git Warnung (${cmd}):`, e.detail); return null; });

    (async () => {
        console.log('📥 Update gestartet. Arbeitsverzeichnis:', __dirname);
        // Leftover conflict from an earlier update -> clear it, otherwise stash and reset refuse to work
        await tryRun('git reset --merge');
        await tryRun(`git stash push -m "update ${new Date().toISOString()}"`);

        try {
            await run('git fetch origin main', { timeout: 60000 });
        } catch (e) {
            console.error('Git Fetch Error:', e.detail);
            return res.status(500).json({ success: false, message: `Git Fetch fehlgeschlagen: ${e.detail}` });
        }

        const before = await tryRun('git rev-parse HEAD');
        const target = await run('git rev-parse origin/main');
        if (before === target) {
            return res.json({ success: true, status: 'no_updates', message: 'Bereits auf dem neuesten Stand.' });
        }

        await run('git reset --hard origin/main');
        console.log(`Git: ${before ? before.slice(0, 7) : '?'} -> ${target.slice(0, 7)}`);

        try {
            await run('npm install --no-audit --no-fund', { timeout: 120000 });
        } catch (e) {
            console.warn('NPM Install Warning:', e.detail);
        }

        // New watchdog code too (it runs as its own PM2 process)
        if (process.env.pm_id !== undefined) await tryRun('pm2 restart beckhome-watchdog', { timeout: 20000 });

        res.json({ success: true, status: 'updated', message: 'Update erfolgreich. Server startet neu...' });
        setTimeout(() => {
            console.log('🔄 Starte Server neu...');
            shutdown();
        }, 3000);
    })().catch(e => {
        console.error('Update Error:', e.detail || e.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: `Update fehlgeschlagen: ${e.detail || e.message}` });
    });
});


// =======================
// 14b. WHATSAPP & NOTIFICATION API ROUTES
// =======================

// Get WhatsApp QR Code for scanning
app.get('/api/whatsapp/qr', apiLimiter, (req, res) => {
    const extra = { lastError: waLastError || '', restarting: !!waRestartTimer };
    if (waReady) {
        return res.json({ success: true, status: 'ready', message: 'WhatsApp ist bereits verbunden.', ...extra });
    }
    if (waQrCode) {
        return res.json({ success: true, status: 'qr_pending', qr: waQrCode, ...extra });
    }
    res.json({ success: true, status: waStatus, message: 'Kein QR-Code verf\u00fcgbar. Bitte warten...', ...extra });
});

// Get WhatsApp connection status
app.get('/api/whatsapp/status', apiLimiter, (req, res) => {
    try {
        const logs = db.getRecentNotifications(20);
        const allSettings = db.getAllSettings();
        res.json({
            success: true,
            waStatus,
            waReady,
            lastError: waLastError || '',
            enabled: allSettings.notifications_enabled !== 'false',
            configured: !!allSettings.wa_phone,
            logs
        });
    } catch (e) {
        console.error('WA Status Error:', e.message);
        res.status(500).json({ error: 'Status konnte nicht geladen werden' });
    }
});

// Restart WhatsApp without logging out (the pairing stays, no new QR code needed)
app.post('/api/whatsapp/restart', apiLimiter, async (req, res) => {
    waFailures = 0;
    restartWhatsApp('Neustart im Admin').catch(e => console.error('WA Neustart fehlgeschlagen:', e.message));
    res.json({ success: true, message: 'WhatsApp wird neu verbunden...' });
});

// Logout WhatsApp (to re-scan QR)
app.post('/api/whatsapp/logout', apiLimiter, async (req, res) => {
    const client = waClient;
    // Stop listening first: the logout itself fires "disconnected" and must not start a second client
    waGeneration++;
    try {
        if (client && waReady) {
            try { client.removeAllListeners(); } catch (e) { }
            await Promise.race([client.logout(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000))]);
        }
    } catch (e) {
        console.error('WA Logout Error:', e.message);
    }
    try {
        // Even when WhatsApp did not answer: close everything and remove the pairing, then show a new QR code
        await stopWhatsApp();
        fs.rmSync(WA_AUTH_DIR, { recursive: true, force: true });
    } catch (e) {
        console.error('WA Logout Cleanup Error:', e.message);
    }
    waFailures = 0;
    setTimeout(() => initWhatsApp(), 2000);
    res.json({ success: true, message: 'WhatsApp abgemeldet. Neuer QR-Code wird generiert...' });
});

// Test WhatsApp message
app.post('/api/notifications/test-whatsapp', apiLimiter, async (req, res) => {
    try {
        if (!waReady) {
            return res.status(400).json({ error: 'WhatsApp ist nicht verbunden. Bitte zuerst QR-Code scannen.' });
        }

        const allSettings = db.getAllSettings();
        let phones = [];
        const rawPhones = allSettings.wa_phones;
        if (Array.isArray(rawPhones)) {
            phones = rawPhones;
        } else {
            try { phones = JSON.parse(rawPhones || '[]'); } catch (e) {
                if (allSettings.wa_phone) phones = [allSettings.wa_phone];
            }
        }
        if (phones.length === 0 && allSettings.wa_phone) {
            phones.push(allSettings.wa_phone);
        }

        const validPhones = phones.filter(p => p && String(p).trim());
        if (validPhones.length === 0) {
            return res.status(400).json({ error: 'Es sind keine Empf\u00e4nger-Nummern hinterlegt.' });
        }

        const msg = '\u2705 Test-Nachricht von Rental Invoice! WhatsApp-Benachrichtigungen funktionieren.';
        let anySent = false;

        for (const phone of validPhones) {
            const sent = await sendWhatsApp(String(phone).trim(), msg);
            if (sent) anySent = true;
        }

        db.logNotification('test', msg, anySent ? 'sent' : 'failed');

        if (anySent) {
            res.json({ success: true, message: `Test-Nachricht an ${validPhones.length} Nummer(n) gesendet!` });
        } else {
            res.status(500).json({ error: 'Nachricht konnte an keine Nummer gesendet werden.' });
        }
    } catch (e) {
        console.error('Test WhatsApp Error:', e.message);
        res.status(500).json({ error: 'Fehler beim Senden' });
    }
});

// =======================
// 15. CATCH-ALL & ERROR HANDLING
// =======================
app.use((req, res) => {
    res.status(404).send('Not Found');
});

app.use((err, req, res, next) => {
    console.error('Server Error:', err.message);
    res.status(500).json({ error: 'Ein Fehler ist aufgetreten' });
});

// =======================
// 15. START SERVER
// =======================
// LISTEN_HOST=127.0.0.1 in .env: reachable only through the tunnel/proxy on this machine, port 3000 closed to the outside
const LISTEN_HOST = process.env.LISTEN_HOST || undefined;
const httpServer = app.listen(PORT, LISTEN_HOST, () => {
    console.log(`🔒 Server (Hardened + SQLite) running on http://${LISTEN_HOST || 'localhost'}:${PORT}`);
    console.log(`   Static files: ${PUBLIC_DIR}`);

    // Initialize bots
    initWhatsApp();
    initTelegram();
});
// WebSockets: ADB tunnel of the TV box and the ws-scrcpy page (TV-Fernwartung, tv-remote.js)
httpServer.on('upgrade', tvRemote.handleUpgrade);
// Interne Benutzer-Schnittstelle für die zentrale Benutzerverwaltung (provision.js, nur mit PROVISION_* in der .env)
const provisionServer = require('./provision').start({ db, permissions, version: packageJson.version });

// Graceful shutdown
// WhatsApp's Chromium is closed too, otherwise it keeps the profile locked for the next start
function shutdown() {
    waStopping = true;
    if (provisionServer) provisionServer.close();
    const done = () => { try { db.close(); } catch (e) { } process.exit(0); };
    setTimeout(done, 5000).unref();
    stopWhatsApp().catch(() => { }).then(done);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
