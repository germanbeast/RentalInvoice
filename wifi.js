/**
 * WLAN für Gäste: eigenes WLAN-Passwort pro Buchung ("WLAN-Voucher") über die FRITZ!Box, oder ein festes Passwort.
 *
 *  - Mode 'static': the guest network name and password from Webseite → Inhalte (as before), now also with QR code,
 *    in the arrival message and on the TV.
 *  - Mode 'fritzbox': every booking gets its own easy-to-type password (e.g. "Sonne-Wald-4827", column
 *    bookings.wifi_password). Each day at the switch time (default: check-out time) the server sets the guest WLAN
 *    of the FRITZ!Box (TR-064, see fritzbox.js) to the password of the booking that stays the coming night. Without
 *    a guest a random password is set (optionally the guest WLAN is switched off), so the previous guest is out.
 *    The box is checked every hour; when it cannot be reached the host gets the password per Telegram to set it by hand.
 *  - The guest sees network, password and a QR code (scan = connect) in "Meine Buchung" from the arrival day,
 *    in the arrival message, and on the TV welcome screen while staying.
 *
 * Settings: 'guest_wifi' (config incl. FRITZ!Box login, server only), 'guest_wifi_state' (what the box has now).
 */

const crypto = require('crypto');
const { createFritzBox } = require('./fritzbox');
const createWifiPortal = require('./wifi-portal');

const DEFAULTS = {
    mode: 'static',          // static | fritzbox | portal (own router with OpenWrt + openNDS, see wifi-portal.js)
    show_tv: true,           // network + password + QR on the TV welcome screen while a guest stays
    show_arrival: true,      // in the arrival message
    switch_time: '',         // HH:MM, empty = check-out time of the website
    vacant_disable: false,   // switch the guest WLAN off when nobody stays
    notify: true,            // Telegram when switching fails (and when it works again)
    fritz: { url: '', user: '', password: '', insecure: false, index: 0 },
    portal: {
        ssid: 'Beckhome Gäste',  // WLAN name on the router
        wpa: '',                 // WLAN password (WPA2), empty = open WLAN, the login page protects it
        max_devices: 5,          // devices per booking (counted by MAC address)
        grace_min: 60,           // stays online this long after the check-out time
        alert: true,             // Telegram when the router stops asking the server
        vacant_off: true,        // guest WLAN off while nobody stays (on from the arrival day 00:00 until check-out + grace)
        faskey: '',              // shared key with openNDS (generated, server only)
        setup_token: '',         // protects the setup script download (generated)
        gateway: '',             // gatewayname on the router, random so authmon's gateway hash cannot be guessed
        owner_code: ''           // 8 digits: the host's own devices, one week
    }
};
const MASK = '••••••••';
const CHECK_EVERY_MIN = 60;

const WORDS = ['Sonne', 'Wolke', 'Regen', 'Stern', 'Mond', 'Nebel', 'Wald', 'Berg', 'Fluss', 'Bach', 'Wiese', 'Insel', 'Hafen', 'Segel',
    'Anker', 'Apfel', 'Birne', 'Kirsche', 'Pflaume', 'Honig', 'Zimt', 'Kakao', 'Brezel', 'Kuchen', 'Garten', 'Rose', 'Tulpe', 'Linde',
    'Ahorn', 'Tanne', 'Birke', 'Eiche', 'Fuchs', 'Hase', 'Igel', 'Biber', 'Adler', 'Falke', 'Eule', 'Otter', 'Dachs', 'Hirsch', 'Kater',
    'Laterne', 'Kerze', 'Kompass', 'Brunnen', 'Muschel', 'Welle', 'Strand', 'Burg', 'Turm', 'Bruecke', 'Feder', 'Wolle', 'Sommer', 'Winter'];

function generatePassword() {
    const w = () => WORDS[crypto.randomInt(WORDS.length)];
    let a = w(), b = w();
    while (b === a) b = w();
    const digits = Array.from({ length: 4 }, () => String(2 + crypto.randomInt(8))).join(''); // 2–9, no 0/O 1/l
    return `${a}-${b}-${digits}`;
}

const randomDigits = n => Array.from({ length: n }, (_, i) => String(i === 0 ? 1 + crypto.randomInt(9) : crypto.randomInt(10))).join('');
const randomSecret = () => crypto.randomBytes(18).toString('base64').replace(/[+/=]/g, '').slice(0, 24);

/** Text for a "join this WLAN" QR code (understood by the iPhone and Android cameras). */
function wifiQrText(ssid, password) {
    const e = s => String(s || '').replace(/([\\;,:"])/g, '\\$1');
    return password ? `WIFI:T:WPA;S:${e(ssid)};P:${e(password)};;` : `WIFI:T:nopass;S:${e(ssid)};;`;
}

/** SVG of a QR code, synchronous (one path, dark modules). */
function qrSvg(qrcode, text) {
    const q = qrcode.create(text, { errorCorrectionLevel: 'M' });
    const n = q.modules.size;
    const m = 2;
    let d = '';
    for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) if (q.modules.get(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
    }
    const s = n + 2 * m;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges"><rect width="${s}" height="${s}" style="fill:#fff;stroke:none"/><path style="fill:#000;stroke:none" d="${d}"/></svg>`;
}

function createWifi({ db, axios, qrcode, botLogic, getSite, guestBooking, chatButton, telegram, berlinToday, addDays, formatDateDE, home = null }) {
    const sql = () => db.getDb();
    const cols = sql().prepare('PRAGMA table_info(bookings)').all().map(c => c.name);
    if (!cols.includes('wifi_password')) sql().exec('ALTER TABLE bookings ADD COLUMN wifi_password TEXT');
    if (!cols.includes('wifi_code')) sql().exec('ALTER TABLE bookings ADD COLUMN wifi_code TEXT');

    // -----------------------------------------------------------------------
    // Settings
    // -----------------------------------------------------------------------
    function getConfig() {
        const s = db.getSetting('guest_wifi');
        const c = s && typeof s === 'object' ? s : {};
        return { ...DEFAULTS, ...c, fritz: { ...DEFAULTS.fritz, ...(c.fritz || {}) }, portal: { ...DEFAULTS.portal, ...(c.portal || {}) } };
    }

    /** Generates the portal secrets once (key, setup token, gateway name, owner code). */
    function ensurePortalSecrets(which = []) {
        const c = getConfig();
        const p = { ...c.portal };
        let changed = false;
        const want = (k, make) => { if (!p[k] || which.includes(k)) { p[k] = make(); changed = true; } };
        want('faskey', () => crypto.randomBytes(32).toString('hex'));
        want('setup_token', () => crypto.randomBytes(18).toString('base64url'));
        want('gateway', () => `Beckhome-${crypto.randomBytes(5).toString('hex')}`);
        want('owner_code', () => randomDigits(8));
        if (changed) db.setSetting('guest_wifi', { ...c, portal: p });
        return p;
    }
    function getState() {
        const s = db.getSetting('guest_wifi_state');
        return s && typeof s === 'object' ? s : {};
    }
    const setState = patch => { const s = { ...getState(), ...patch }; db.setSetting('guest_wifi_state', s); return s; };

    const fritzReady = (c = getConfig()) => c.mode === 'fritzbox' && !!(c.fritz.url && c.fritz.user && c.fritz.password);

    /**
     * true when address and user are the stored ones. Otherwise the stored FRITZ!Box password must be typed again:
     * else someone with the right "Gäste-Webseite" could point the address at his own server and get the password's
     * digest answer there (crackable offline).
     */
    function sameBox(url, user, cur = getConfig()) {
        let u = String(url || '').trim().replace(/\/+$/, '');
        if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
        return u.toLowerCase() === String(cur.fritz.url || '').toLowerCase() && String(user || '').trim() === String(cur.fritz.user || '');
    }

    function save(inp) {
        const cur = getConfig();
        const f = inp.fritz || {};
        const time = /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(inp.switch_time || '')) ? String(inp.switch_time).padStart(5, '0') : '';
        const url = String(f.url || '').trim().replace(/\/+$/, '').slice(0, 200);
        const c = {
            mode: ['fritzbox', 'portal'].includes(inp.mode) ? inp.mode : 'static',
            show_tv: inp.show_tv !== false,
            show_arrival: inp.show_arrival !== false,
            switch_time: time,
            vacant_disable: !!inp.vacant_disable,
            notify: inp.notify !== false,
            fritz: {
                url: url && !/^https?:\/\//i.test(url) ? `https://${url}` : url,
                user: String(f.user || '').trim().slice(0, 100),
                // The mask keeps the stored password only for the same box and user (see sameBox)
                password: f.password === MASK ? (sameBox(url, f.user, cur) ? cur.fritz.password : '') : String(f.password || '').slice(0, 200),
                insecure: !!f.insecure,
                index: [0, 1, 2, 3, 4].includes(Number(f.index)) ? Number(f.index) : 0
            },
            portal: (() => {
                const p = inp.portal || {};
                const ssidIn = String(p.ssid == null ? cur.portal.ssid : p.ssid).replace(/[\x00-\x1f'"`$\\]/g, '').trim().slice(0, 32);
                const wpa = String(p.wpa == null ? cur.portal.wpa : p.wpa).replace(/[\x00-\x1f'"`$\\]/g, '').slice(0, 63);
                return {
                    ...cur.portal,
                    ssid: ssidIn || DEFAULTS.portal.ssid,
                    wpa: wpa.length >= 8 ? wpa : '',
                    max_devices: Math.min(20, Math.max(1, parseInt(p.max_devices, 10) || cur.portal.max_devices)),
                    grace_min: Math.min(600, Math.max(0, parseInt(p.grace_min, 10) >= 0 ? parseInt(p.grace_min, 10) : cur.portal.grace_min)),
                    alert: p.alert !== false,
                    vacant_off: p.vacant_off == null ? cur.portal.vacant_off : !!p.vacant_off
                };
            })()
        };
        const loginChanged = c.fritz.url !== cur.fritz.url || c.fritz.user !== cur.fritz.user || c.fritz.password !== cur.fritz.password || c.fritz.index !== cur.fritz.index;
        db.setSetting('guest_wifi', c);
        if (c.mode === 'portal') ensurePortalSecrets();
        if (loginChanged) setState({ prefix: null, index: null, last_check: null });
        return c;
    }

    function publicConfig(c = getConfig()) {
        const { faskey, ...portal } = c.portal;
        return { ...c, fritz: { ...c.fritz, password: c.fritz.password ? MASK : '' }, portal: { ...portal, has_key: !!faskey } };
    }

    // -----------------------------------------------------------------------
    // Who has the WLAN now
    // -----------------------------------------------------------------------
    function berlinTime() {
        return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    }
    const switchTime = (c = getConfig()) => c.switch_time || getSite().checkout_time || '11:00';

    /** The night that counts now: from the switch time on the coming night, before it the past night. */
    function nightNow(c = getConfig()) {
        const today = berlinToday();
        return berlinTime() >= switchTime(c) ? today : addDays(today, -1);
    }

    /** Booking that has the WLAN in the night starting on date d (null = nobody). */
    function bookingForNight(d) {
        return sql().prepare('SELECT * FROM bookings WHERE checkin IS NOT NULL AND checkout IS NOT NULL AND checkin <= ? AND checkout > ? ORDER BY checkin DESC LIMIT 1').get(d, d) || null;
    }

    function ensurePassword(bookingId) {
        const r = sql().prepare('SELECT wifi_password FROM bookings WHERE id = ?').get(bookingId);
        if (!r) return '';
        if (r.wifi_password) return r.wifi_password;
        const pw = generatePassword();
        sql().prepare('UPDATE bookings SET wifi_password = ? WHERE id = ? AND wifi_password IS NULL').run(pw, bookingId);
        return sql().prepare('SELECT wifi_password FROM bookings WHERE id = ?').get(bookingId).wifi_password;
    }

    /** 6-digit WLAN access code of a booking (portal mode), unique among current bookings. */
    function ensureCode(bookingId, renew = false) {
        const r = sql().prepare('SELECT wifi_code FROM bookings WHERE id = ?').get(bookingId);
        if (!r) return '';
        if (r.wifi_code && !renew) return r.wifi_code;
        const today = berlinToday();
        for (let i = 0; i < 50; i++) {
            const code = randomDigits(6);
            const clash = sql().prepare(`SELECT 1 FROM bookings WHERE wifi_code = ? AND checkout >= date(?, '-2 days')`).get(code, today);
            if (clash || code === getConfig().portal.owner_code.slice(0, 6)) continue;
            if (renew) sql().prepare('UPDATE bookings SET wifi_code = ? WHERE id = ?').run(code, bookingId);
            else sql().prepare('UPDATE bookings SET wifi_code = ? WHERE id = ? AND wifi_code IS NULL').run(code, bookingId);
            return sql().prepare('SELECT wifi_code FROM bookings WHERE id = ?').get(bookingId).wifi_code;
        }
        throw new Error('Kein freier Code gefunden');
    }

    function ssid(c = getConfig()) {
        const site = getSite();
        if (c.mode === 'portal') return c.portal.ssid;
        if (c.mode === 'fritzbox') return getState().ssid || site.wifi_name || 'Gäste-WLAN';
        return site.wifi_name || '';
    }

    /** What the box should have now: { key, bookingId, password } */
    function desired(c = getConfig()) {
        const b = bookingForNight(nightNow(c));
        if (b) return { key: `b:${b.id}`, bookingId: b.id, password: ensurePassword(b.id), booking: b };
        const st = getState();
        const pw = st.applied_for === 'vacant' && st.applied_password ? st.applied_password : (st.vacant_password || randomSecret());
        if (st.vacant_password !== pw) setState({ vacant_password: pw });
        return { key: 'vacant', bookingId: null, password: pw, booking: null };
    }

    // -----------------------------------------------------------------------
    // Guest views
    // -----------------------------------------------------------------------
    const withQr = (name, password) => ({ name, password, qr: qrSvg(qrcode, wifiQrText(name, password)) });

    /**
     * WLAN block for "Meine Buchung" (null = nothing to show).
     * Fritz mode: the own password from the arrival day until the check-out day, before that only a hint.
     */
    function guestView(b) {
        const c = getConfig();
        const site = getSite();
        if (c.mode === 'portal') {
            if (!b) return null;
            const today = berlinToday();
            if (b.checkout < today) return null;
            const base = { name: c.portal.ssid, portal: true, personal: true, maxDevices: c.portal.max_devices, from: b.checkin, until: b.checkout };
            if (b.checkin > today) return { ...base, password: '', later: true };
            return { ...withQr(c.portal.ssid, c.portal.wpa), ...base, code: ensureCode(b.id) };
        }
        if (c.mode !== 'fritzbox') return site.wifi_name ? { ...withQr(site.wifi_name, site.wifi_password || ''), personal: false } : null;
        if (!fritzReady(c) || !b) return site.wifi_name ? { ...withQr(site.wifi_name, site.wifi_password || ''), personal: false } : null;
        const today = berlinToday();
        if (b.checkout < today) return null;
        const name = ssid(c);
        const st = switchTime(c);
        if (b.checkin > today) return { name, password: '', later: true, from: b.checkin, personal: true, switchTime: st };
        return { ...withQr(name, ensurePassword(b.id)), personal: true, from: b.checkin, until: b.checkout, switchTime: st };
    }

    /** For the arrival message on the arrival day: { name, password } or null. */
    function arrivalView(b) {
        const c = getConfig();
        if (!c.show_arrival || !b) return null;
        if (c.mode === 'portal') return { name: c.portal.ssid, password: c.portal.wpa, code: ensureCode(b.id), portal: true, personal: true };
        if (c.mode === 'fritzbox' && fritzReady(c)) return { name: ssid(c), password: ensurePassword(b.id), personal: true, switchTime: switchTime(c) };
        const site = getSite();
        return site.wifi_name ? { name: site.wifi_name, password: site.wifi_password || '', personal: false } : null;
    }

    /**
     * For the printed emergency card that stays in the apartment (emergency-card.js): WLAN name and, where it does not
     * change per booking, the password. { name, password, qrText, portal, perBooking } or null.
     */
    function cardView() {
        const c = getConfig();
        if (c.mode === 'portal') return { name: c.portal.ssid, password: c.portal.wpa || '', qrText: wifiQrText(c.portal.ssid, c.portal.wpa), portal: true, perBooking: false };
        if (c.mode === 'fritzbox' && fritzReady(c)) return { name: ssid(c), password: '', qrText: '', portal: false, perBooking: true };
        const site = getSite();
        return site.wifi_name ? { name: site.wifi_name, password: site.wifi_password || '', qrText: wifiQrText(site.wifi_name, site.wifi_password || ''), portal: false, perBooking: false } : null;
    }

    /** For the printed booking sheet: WLAN name, password and (portal) access code of a booking, or null. */
    function printView(bookingId) {
        const c = getConfig();
        const b = sql().prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
        if (!b) return null;
        if (c.mode === 'portal') return { name: c.portal.ssid, password: c.portal.wpa, code: ensureCode(b.id) };
        if (c.mode === 'fritzbox' && fritzReady(c)) return { name: ssid(c), password: ensurePassword(b.id) };
        const site = getSite();
        return site.wifi_name ? { name: site.wifi_name, password: site.wifi_password || '' } : null;
    }

    /** For the TV welcome screen: only while a guest stays (fritz mode), null = keep the WLAN box neutral. */
    function tvView() {
        const c = getConfig();
        if (!c.show_tv) return null;
        if (c.mode === 'portal') {
            const today = berlinToday();
            const b = sql().prepare('SELECT * FROM bookings WHERE checkin <= ? AND checkout >= ? ORDER BY (checkout = ?) ASC, checkin ASC LIMIT 1').get(today, today, today);
            if (!b) return null;
            return { ...withQr(c.portal.ssid, c.portal.wpa), code: ensureCode(b.id), portal: true };
        }
        if (c.mode === 'fritzbox' && fritzReady(c)) {
            const d = desired(c);
            if (!d.bookingId) return null;
            return withQr(ssid(c), d.password);
        }
        const site = getSite();
        return site.wifi_name ? withQr(site.wifi_name, site.wifi_password || '') : null;
    }

    // -----------------------------------------------------------------------
    // Switching the FRITZ!Box
    // -----------------------------------------------------------------------
    function fritz(c = getConfig()) {
        const st = getState();
        return createFritzBox(axios, { ...c.fritz, prefix: st.prefix != null ? st.prefix : null });
    }

    async function guestIndex(fb, c) {
        if (c.fritz.index) return c.fritz.index;
        const st = getState();
        if (st.index) return st.index;
        const list = await fb.listWlans();
        const idx = list[list.length - 1].index;
        setState({ index: idx, prefix: fb.prefix });
        return idx;
    }

    const escHtml = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    async function tellHost(html) {
        const bot = telegram && telegram.bot();
        if (!bot) return false;
        let sent = false;
        for (const id of telegram.ids()) {
            try { await bot.sendMessage(id, html, { parse_mode: 'HTML', disable_web_page_preview: true }); sent = true; } catch (e) { console.error('❌ WLAN Telegram:', e.message); }
        }
        return sent;
    }

    function guestName(b) {
        if (!b) return '';
        const g = b.guest_id ? db.getGuestById(b.guest_id) : null;
        return g && !botLogic.isPlaceholderGuestName(g.name) ? g.name : '';
    }
    const label = d => d.booking ? `${guestName(d.booking) || 'Gast'} (${formatDateDE(d.booking.checkin)} – ${formatDateDE(d.booking.checkout)})` : 'Leerstand';

    const wifiPortal = createWifiPortal({
        db, getConfig, getSite, guestBooking: sess => (guestBooking ? guestBooking(sess) : null), guestName, chatButton,
        telegram, berlinToday, formatDateDE, home
    });

    let running = null;
    /**
     * Brings the box to the wanted password. force: also when the state says it is already set.
     * Returns { changed, key, ssid } or throws.
     */
    async function apply({ force = false } = {}) {
        if (running) return running;
        running = (async () => {
            const c = getConfig();
            if (!fritzReady(c)) throw new Error('FRITZ!Box ist nicht eingerichtet');
            const d = desired(c);
            const st = getState();
            const same = st.applied_for === d.key && st.applied_password === d.password;
            const checkDue = !st.last_check || Date.now() - Date.parse(st.last_check) > CHECK_EVERY_MIN * 60 * 1000;
            if (same && !force && !checkDue) return { changed: false, key: d.key };
            const fb = fritz(c);
            try {
                const idx = await guestIndex(fb, c);
                const info = await fb.getInfo(idx);
                let changed = false;
                const now = await fb.getPassword(idx);
                if (now !== d.password) { await fb.setPassword(d.password, idx); changed = true; }
                const wantOn = !(d.key === 'vacant' && c.vacant_disable);
                if (info.enabled !== wantOn) { await fb.setEnabled(wantOn, idx); changed = true; }
                const hadError = !!st.error;
                setState({
                    ssid: info.ssid || st.ssid || '', index: idx, prefix: fb.prefix, enabled: wantOn,
                    applied_for: d.key, applied_password: d.password, applied_at: changed || !same ? new Date().toISOString() : st.applied_at,
                    last_check: new Date().toISOString(), error: null, error_at: null, alerted_for: null
                });
                if (changed) {
                    const what = d.bookingId ? `WLAN-Passwort für ${label(d)} gesetzt` : (wantOn ? 'Gast-WLAN zwischen zwei Gästen auf Zufallspasswort gestellt' : 'Gast-WLAN ausgeschaltet (niemand da)');
                    db.logNotification('guest_wifi', what, 'sent');
                    console.log(`📶 ${what}`);
                }
                if (hadError && c.notify) await tellHost('📶 FRITZ!Box ist wieder erreichbar, das Gast-WLAN ist richtig eingestellt.');
                return { changed, key: d.key, ssid: info.ssid };
            } catch (e) {
                const msg = String(e.message || e).slice(0, 300);
                setState({ error: msg, error_at: new Date().toISOString(), last_check: new Date().toISOString() });
                if (c.notify && st.alerted_for !== d.key && (!same || !st.error)) {
                    const pwLine = d.bookingId
                        ? `Bitte in der FRITZ!Box unter WLAN → Gastzugang das Passwort von Hand setzen:\n<code>${escHtml(d.password)}</code>\n(für ${escHtml(label(d))})`
                        : 'Zwischen zwei Gästen sollte das Gast-WLAN ein neues Passwort bekommen. Bitte von Hand ändern, damit der letzte Gast nicht mehr im WLAN ist.';
                    const ok = await tellHost(`📶 <b>Gast-WLAN konnte nicht umgestellt werden</b>\n${escHtml(msg)}\n\n${pwLine}\n\nIch versuche es alle 5 Minuten weiter.`);
                    if (ok) setState({ alerted_for: d.key });
                }
                throw e;
            }
        })();
        try { return await running; } finally { running = null; }
    }

    async function tick() {
        try { await wifiPortal.watch(); } catch (e) { console.warn('⚠️ WLAN-Router:', e.message); }
        if (!fritzReady()) return;
        try { await apply(); } catch (e) { console.warn('⚠️ Gast-WLAN:', e.message); }
    }

    function startScheduler() {
        setTimeout(() => tick(), 60 * 1000).unref();
        setInterval(() => tick(), 5 * 60 * 1000).unref();
    }

    /** New password for a booking; when it has the WLAN right now the box is switched at once. */
    async function renew(bookingId) {
        const pw = generatePassword();
        const r = sql().prepare('UPDATE bookings SET wifi_password = ? WHERE id = ?').run(pw, bookingId);
        if (!r.changes) throw new Error('Buchung nicht gefunden');
        let applied = null;
        if (fritzReady() && desired().bookingId === bookingId) applied = await apply({ force: true });
        return { password: pw, applied };
    }

    // -----------------------------------------------------------------------
    // Admin
    // -----------------------------------------------------------------------
    function upcoming() {
        const today = berlinToday();
        const c = getConfig();
        const d = fritzReady(c) ? desired(c) : null;
        const portal = c.mode === 'portal';
        const nowMs = Date.now();
        return sql().prepare(`
            SELECT b.id, b.checkin, b.checkout, b.source, b.wifi_password, b.guest_id
            FROM bookings b
            WHERE b.checkin IS NOT NULL AND b.checkout >= ? AND b.checkin <= date(?, '+60 days')
            ORDER BY b.checkin ASC LIMIT 20
        `).all(today, today).map(r => ({
            id: r.id, checkin: r.checkin, checkout: r.checkout,
            source: r.source === 'manual' ? 'Direkt' : (r.source || ''),
            name: guestName(r),
            password: portal ? ensureCode(r.id) : (r.wifi_password || ensurePassword(r.id)),
            active: portal ? (() => { const w = wifiPortal.windowOf(r); return nowMs >= w.from && nowMs <= w.until; })() : !!(d && d.bookingId === r.id)
        }));
    }

    function adminState() {
        const c = getConfig();
        const st = getState();
        const d = fritzReady(c) ? desired(c) : null;
        return {
            config: publicConfig(c),
            state: {
                ssid: st.ssid || '', index: st.index || null, enabled: st.enabled, appliedAt: st.applied_at || null, lastCheck: st.last_check || null,
                error: st.error || null, errorAt: st.error_at || null,
                inSync: !!(d && st.applied_for === d.key && st.applied_password === d.password && !st.error),
                now: d ? { vacant: !d.bookingId, name: d.bookingId ? label(d) : '' } : null
            },
            switchTime: switchTime(c),
            ready: fritzReady(c),
            site: { wifi_name: getSite().wifi_name || '', has_password: !!getSite().wifi_password, checkout_time: getSite().checkout_time || '' },
            upcoming: upcoming(),
            portal: c.mode === 'portal' ? wifiPortal.adminState() : null
        };
    }

    /**
     * Printable WLAN card for an extra code (private guest / visitor): name, WLAN, password, code, QR.
     * Used for the browser print view and for the printer at the apartment (print-jobs.js, as PDF).
     * opts.autoPrint adds window.print() for the browser.
     */
    function portalCardHtml(codeId, { autoPrint = false } = {}) {
        const x = wifiPortal.getExtraCode(codeId);
        if (!x) return null;
        const p = getConfig().portal;
        const site = getSite();
        const tz = { timeZone: 'Europe/Berlin' };
        const d = iso => new Date(iso).toLocaleDateString('de-DE', { ...tz, weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
        const t = iso => new Date(iso).toLocaleString('de-DE', { ...tz, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' Uhr';
        const span = x.privat && x.valid_from ? `${d(x.valid_from)} bis ${t(x.valid_until)}` : `bis ${t(x.valid_until)}`;
        const qr = qrSvg(qrcode, wifiQrText(p.ssid, p.wpa));
        return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>WLAN-Zugang ${escHtml(x.code)}</title>
<style>body{font-family:'Helvetica Neue',Arial,sans-serif;margin:0;display:flex;justify-content:center;padding:2rem;color:#1a1a1a}
.card{border:1.5px solid #bbb;border-radius:14px;padding:1.8rem 2.2rem;width:110mm;text-align:center}
.brand{font-size:.85rem;letter-spacing:.12em;text-transform:uppercase;color:#777;margin-bottom:.4rem}
h1{font-size:1.5rem;margin:0 0 .8rem}p{margin:.35rem 0;font-size:1rem}.code{font-size:2.4rem;letter-spacing:.22em;font-weight:700;margin:.5rem 0 .8rem}
.qr{width:46mm;height:46mm;margin:.2rem auto .2rem}.qr svg{width:100%;height:100%}small{color:#555;font-size:.82rem}
.steps{text-align:left;font-size:.9rem;margin:.9rem 0 .6rem;padding-left:1.2rem}.steps li{margin:.2rem 0}
@media print{body{padding:0}}</style></head><body><div class="card">
<div class="brand">${escHtml(site.title || 'Ferienwohnung')}</div>
<h1>WLAN${x.privat && x.note ? ` für ${escHtml(x.note)}` : ''}</h1>
<div class="qr">${qr}</div><p><small>QR-Code mit der Handy-Kamera scannen, um sich zu verbinden</small></p>
<p>WLAN: <b>${escHtml(p.ssid || '')}</b></p>${p.wpa ? `<p>Passwort: <b>${escHtml(p.wpa)}</b></p>` : ''}
<ol class="steps"><li>Mit dem WLAN verbinden.</li><li>Die Anmeldeseite öffnet sich von selbst.</li><li>Diesen Zugangscode eingeben:</li></ol>
<div class="code">${escHtml(x.code)}</div>
<p><small>Gültig ${escHtml(span)} · bis zu ${Number(p.max_devices) || 5} Geräte</small></p></div>
${autoPrint ? '<script>window.onload=()=>setTimeout(()=>window.print(),300)</script>' : ''}</body></html>`;
    }

    function registerAdminRoutes(app, apiLimiter) {
        app.get('/api/site/wifi', apiLimiter, (req, res) => res.json({ success: true, ...adminState() }));

        app.put('/api/site/wifi', apiLimiter, async (req, res) => {
            save((req.body && req.body.wifi) || {});
            // switch right away when the box is set up, errors show up in the state
            if (fritzReady()) { try { await apply({ force: true }); } catch (e) { /* in state */ } }
            res.json({ success: true, ...adminState() });
        });

        // Test with the values from the form (mask = stored password), nothing is saved or changed on the box
        app.post('/api/site/wifi/test', apiLimiter, async (req, res) => {
            const f = (req.body && req.body.fritz) || {};
            const cur = getConfig();
            let url = String(f.url || '').trim().replace(/\/+$/, '');
            if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
            try {
                if (f.password === MASK && !sameBox(url, f.user, cur)) throw new Error('Adresse oder Benutzer geändert: bitte das FRITZ!Box-Passwort neu eintragen.');
                const fb = createFritzBox(axios, {
                    url, user: String(f.user || '').trim(), insecure: !!f.insecure,
                    password: f.password === MASK ? cur.fritz.password : String(f.password || '')
                });
                const wlans = await fb.listWlans();
                res.json({ success: true, wlans, guestIndex: wlans[wlans.length - 1].index, path: fb.prefix });
            } catch (e) {
                res.status(400).json({ success: false, error: e.message });
            }
        });

        app.post('/api/site/wifi/apply', apiLimiter, async (req, res) => {
            try {
                const r = await apply({ force: true });
                res.json({ success: true, changed: r.changed, ...adminState() });
            } catch (e) {
                res.status(400).json({ success: false, error: e.message, ...adminState() });
            }
        });

        app.post('/api/site/wifi/renew/:id', apiLimiter, async (req, res) => {
            try {
                const r = await renew(parseInt(req.params.id, 10));
                res.json({ success: true, password: r.password, applied: !!r.applied, ...adminState() });
            } catch (e) {
                res.status(400).json({ success: false, error: e.message, ...adminState() });
            }
        });

        // Portal: new access code for a booking, new owner code, new key (router must run the new command), remove a device
        app.post('/api/site/wifi/code/:id', apiLimiter, (req, res) => {
            try {
                const code = ensureCode(parseInt(req.params.id, 10), true);
                if (!code) throw new Error('Buchung nicht gefunden');
                res.json({ success: true, code, ...adminState() });
            } catch (e) { res.status(400).json({ success: false, error: e.message, ...adminState() }); }
        });
        app.post('/api/site/wifi/portal/renew', apiLimiter, (req, res) => {
            const what = String((req.body && req.body.what) || '');
            if (what === 'owner') ensurePortalSecrets(['owner_code']);
            else if (what === 'key') ensurePortalSecrets(['faskey', 'setup_token', 'gateway']);
            else return res.status(400).json({ success: false, error: 'Unbekannt' });
            res.json({ success: true, ...adminState() });
        });
        app.post('/api/site/wifi/portal/power', apiLimiter, (req, res) => {
            const mode = String((req.body && req.body.mode) || '');
            if (!['auto', 'always', 'on24', 'off24'].includes(mode)) return res.status(400).json({ success: false, error: 'Unbekannt' });
            wifiPortal.setPowerOverride(mode);
            res.json({ success: true, ...adminState() });
        });
        // Access for private guests (dates) or visitors (hours): extra codes, same as Telegram /wlan
        app.post('/api/site/wifi/portal/codes', apiLimiter, (req, res) => {
            const b = req.body || {};
            try {
                if (getConfig().mode !== 'portal') throw new Error('Nur mit „Router mit Anmeldeseite“');
                const by = (req.session && req.session.user && req.session.user.username) || 'Admin';
                const note = String(b.name || '').trim();
                const stay = !!(b.checkin || b.checkout);
                if (stay && !note) throw new Error('Bitte den Namen des Gastes eintragen');
                const x = stay ? wifiPortal.createExtraCode({ checkin: b.checkin, checkout: b.checkout, note, by }) : wifiPortal.createExtraCode({ hours: b.hours, note, by });
                res.json({ success: true, code: x.code, id: x.id, ...adminState() });
            } catch (e) { res.status(400).json({ success: false, error: e.message, ...adminState() }); }
        });
        app.get('/api/site/wifi/portal/codes/:id/card', apiLimiter, (req, res) => {
            const html = portalCardHtml(parseInt(req.params.id, 10), { autoPrint: req.query.print === '1' });
            if (!html) return res.status(404).send('Zugang nicht gefunden');
            res.set('Cache-Control', 'no-store');
            res.type('html').send(html);
        });
        app.delete('/api/site/wifi/portal/codes/:id', apiLimiter, (req, res) => {
            const row = wifiPortal.deleteExtraCode(parseInt(req.params.id, 10));
            res.json({ success: !!row, error: row ? undefined : 'Schon gelöscht', ...adminState() });
        });
        app.post('/api/site/wifi/portal/update', apiLimiter, (req, res) => {
            wifiPortal.requestUpdateNow();
            res.json({ success: true, ...adminState() });
        });
        app.delete('/api/site/wifi/portal/device/:id', apiLimiter, (req, res) => {
            wifiPortal.removeDevice(parseInt(req.params.id, 10));
            res.json({ success: true, ...adminState() });
        });

        app.get('/api/site/wifi/qr', apiLimiter, (req, res) => {
            const c = getConfig();
            const id = parseInt(req.query.booking, 10);
            let name = ssid(c), pw = getSite().wifi_password || '';
            if (c.mode === 'portal') pw = c.portal.wpa;
            if (id && c.mode === 'fritzbox') pw = ensurePassword(id);
            res.type('image/svg+xml').send(qrSvg(qrcode, wifiQrText(name, pw)));
        });
    }

    return {
        registerAdminRoutes, startScheduler, portal: wifiPortal, ensureCode, printView, portalCardHtml,
        registerPublicRoutes: (router, opts) => wifiPortal.registerRoutes(router, opts), tick, apply, renew, guestView, arrivalView, tvView, cardView, getConfig, save, desired,
        _test: { nightNow, bookingForNight, berlinTime }
    };
}

module.exports = createWifi;
module.exports.generatePassword = generatePassword;
module.exports.wifiQrText = wifiQrText;
module.exports.qrSvg = qrSvg;
