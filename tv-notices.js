/**
 * Notices for the guest on the TV welcome screen ("Morgen wird der Rasen gemäht").
 *
 *  - Sent per Telegram (/tv <Text>) or in Admin → Einstellungen → TV-Box → "Hinweise an den Gast".
 *  - Bound to the guest who is in the apartment when the notice is sent (on the TV only while that
 *    booking is current); sent while nobody is there, it is shown to whoever comes next.
 *  - Shown until the end of tomorrow unless a duration is given (/tv 3d …, /tv 6h …, /tv heute …,
 *    /tv bis 20.12. …). At most MAX_ACTIVE at once.
 *  - The TV pops the notice up once; "OK, verstanden" closes it, the host gets a short "gelesen"
 *    message and the notice stays as a slim strip on the welcome screen until it expires.
 *  - Optional translation into the guest's language with the Claude key from Einstellungen → Belege
 *    (KI-Erkennung). Without it the notice appears as written.
 */
const db = require('./db');

const MAX_ACTIVE = 3;
const MAX_LEN = 300;
const KEEP_MS = 14 * 24 * 3600 * 1000; // expired notices stay listed in the admin for two weeks
const LANG_NAME = { en: 'English', nl: 'Dutch', pl: 'Polish' };

/** Unix ms of HH:MM on a Berlin date (YYYY-MM-DD). */
function berlinTs(ymd, hh = 23, mm = 59) {
    // Offset of Berlin at noon that day (CET/CEST), good enough for a notice end time
    const noon = new Date(`${ymd}T12:00:00Z`);
    const local = new Date(noon.toLocaleString('en-US', { timeZone: 'Europe/Berlin' }));
    const utc = new Date(noon.toLocaleString('en-US', { timeZone: 'UTC' }));
    const offset = local - utc;
    return Date.parse(`${ymd}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`) - offset;
}
function addDays(ymd, n) {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}

/**
 * Split "/tv"-text into duration and notice text. Returns { text, until, label } or { error }.
 *   "Morgen wird der Rasen gemäht" → until end of tomorrow
 *   "Heute ist ab 14 Uhr das Wasser abgestellt" → until end of today (text unchanged)
 *   "3d …" / "3 Tage …" / "6h …" / "6 Std …" → that long from now
 *   "bis 20.12. …" / "bis 20.12.2026 …" → until end of that day
 */
function parseInput(raw, today, now = Date.now()) {
    let s = String(raw || '').replace(/\r/g, '').trim();
    let until = berlinTs(addDays(today, 1));
    let label = 'bis morgen Abend';
    let m;
    if (/^heute\b/i.test(s)) {
        // "Heute …" stays in the text, it only shortens the time on the TV
        until = berlinTs(today); label = 'bis heute Abend';
    } else if ((m = /^(\d{1,3})\s*(h|std\.?|stunden?)(?=\s|$)[:,]?\s*/i.exec(s))) {
        const h = Math.min(+m[1], 24 * 30);
        if (h < 1) return { error: 'Dauer zu kurz' };
        until = now + h * 3600 * 1000; label = `${h} Stunde${h === 1 ? '' : 'n'}`; s = s.slice(m[0].length);
    } else if ((m = /^(\d{1,2})\s*(d|t|tage?n?)(?=\s|$)[:,]?\s*/i.exec(s))) {
        const d = Math.min(Math.max(+m[1], 1), 30);
        until = berlinTs(addDays(today, d - 1)); label = d === 1 ? 'bis heute Abend' : `${d} Tage`; s = s.slice(m[0].length);
    } else if ((m = /^bis\s+(\d{1,2})\.(\d{1,2})\.(\d{2,4})?[:,]?\s*/i.exec(s))) {
        const y0 = +today.slice(0, 4);
        let y = m[3] ? +m[3] : y0;
        if (y < 100) y += 2000;
        let ymd = `${y}-${String(+m[2]).padStart(2, '0')}-${String(+m[1]).padStart(2, '0')}`;
        if (!m[3] && ymd < today) ymd = `${y0 + 1}${ymd.slice(4)}`;
        if (isNaN(Date.parse(ymd)) || ymd < today) return { error: 'Datum liegt in der Vergangenheit' };
        if (ymd > addDays(today, 60)) return { error: 'Höchstens 60 Tage im Voraus' };
        until = berlinTs(ymd); label = `bis ${+m[1]}.${+m[2]}.`; s = s.slice(m[0].length);
    }
    const text = s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) return { error: 'Kein Text' };
    if (text.length > MAX_LEN) return { error: `Höchstens ${MAX_LEN} Zeichen` };
    return { text, until, label };
}

module.exports = function tvNotices({ berlinToday, current, notifyRead, translator }) {
    function all() {
        const list = db.getSetting('tv_notices');
        return Array.isArray(list) ? list : [];
    }
    function store(list) {
        const now = Date.now();
        db.setSetting('tv_notices', list.filter(n => !n.removedAt || now - n.removedAt < KEEP_MS).filter(n => now - n.until < KEEP_MS).slice(0, 30));
    }
    const isActive = (n, now = Date.now()) => !n.removedAt && n.until > now;
    function active() { return all().filter(n => isActive(n)); }

    /** Notices the TV shows now (for the current booking or unbound ones). */
    function forTv(cur, lang) {
        const now = Date.now();
        return all().filter(n => isActive(n, now) && (!n.bookingId || (cur && cur.id === n.bookingId)))
            .map(n => ({
                id: n.id,
                text: (lang && lang !== 'de' && n.translations && n.translations[lang]) || n.text,
                original: lang && lang !== 'de' && n.translations && n.translations[lang] ? n.text : '',
                at: n.createdAt,
                read: !!n.readAt
            }));
    }

    async function translate(text, lang) {
        if (!translator || !translator.available() || !LANG_NAME[lang]) return null;
        try { return await translator.run(text, LANG_NAME[lang]); } catch (e) { console.warn('[TV-Hinweis] Übersetzung:', e.message); return null; }
    }

    /**
     * Add a notice. input: raw text incl. optional duration (Telegram) or { text, until } (admin).
     * Returns { ok, notice, guest, label } or { ok: false, error }.
     */
    async function add(input, { by = '', chatId = null } = {}) {
        const today = berlinToday();
        const p = typeof input === 'string' ? parseInput(input, today) : parseInput(input.text, today);
        if (p.error) return { ok: false, error: p.error };
        if (typeof input === 'object' && input.days) {
            const d = Math.min(Math.max(parseInt(input.days, 10) || 1, 1), 30);
            p.until = berlinTs(addDays(today, d - 1));
            p.label = d === 1 ? 'bis heute Abend' : d === 2 ? 'bis morgen Abend' : `${d} Tage`;
        }
        if (active().length >= MAX_ACTIVE) return { ok: false, error: `Es sind schon ${MAX_ACTIVE} Hinweise aktiv. Bitte erst einen entfernen.` };
        const cur = current();
        const lang = cur ? cur.lang : 'de';
        const notice = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            text: p.text,
            createdAt: Date.now(),
            until: p.until,
            bookingId: cur ? cur.id : null,
            guest: cur ? (cur.name || '') : '',
            by: String(by || '').slice(0, 60),
            chatId: chatId || null,
            translations: {}
        };
        if (lang && lang !== 'de') {
            const t = await translate(p.text, lang);
            if (t) notice.translations[lang] = String(t).slice(0, MAX_LEN * 2);
        }
        store([notice, ...all()]);
        return { ok: true, notice, label: p.label, lang, translated: !!notice.translations[lang] };
    }

    function remove(id) {
        const list = all();
        let hit = 0;
        list.forEach(n => { if ((id === '*' || n.id === id) && isActive(n)) { n.removedAt = Date.now(); hit++; } });
        store(list);
        return hit;
    }

    /** Guest pressed "OK, verstanden" on the TV (not counted for the admin preview). */
    async function markRead(id, { preview } = {}) {
        const list = all();
        const n = list.find(x => x.id === id && isActive(x));
        if (!n) return { ok: false, status: 404 };
        if (preview || n.readAt) return { ok: true, already: !!n.readAt };
        n.readAt = Date.now();
        store(list);
        try { await notifyRead(n); } catch (e) { console.warn('[TV-Hinweis] gelesen-Meldung:', e.message); }
        return { ok: true };
    }

    function registerRoutes(app, { allowed, isAdmin, limiter }) {
        app.post('/api/tv-box/notices/:id/read', limiter, async (req, res) => {
            if (!allowed(req)) return res.status(403).json({ success: false });
            if (!req.is('application/json')) return res.status(415).json({ success: false });
            const r = await markRead(String(req.params.id || '').slice(0, 40), { preview: isAdmin(req) });
            if (!r.ok) return res.status(r.status).json({ success: false });
            res.json({ success: true });
        });
    }

    function adminList() {
        const now = Date.now();
        return all().map(n => ({
            id: n.id, text: n.text, createdAt: n.createdAt, until: n.until, guest: n.guest, by: n.by,
            readAt: n.readAt || null, active: isActive(n, now), removed: !!n.removedAt,
            translated: Object.keys(n.translations || {})
        }));
    }

    function registerAdminRoutes(app, limiter) {
        app.get('/api/settings/tv-notices', limiter, (req, res) => {
            res.json({ success: true, notices: adminList(), max: MAX_ACTIVE, translate: !!translator && translator.available() });
        });
        app.post('/api/settings/tv-notices', limiter, async (req, res) => {
            const b = req.body || {};
            const by = req.session && req.session.user ? (req.session.user.username || req.session.user.name || 'Admin') : 'Admin';
            const r = await add({ text: b.text, days: b.days }, { by });
            if (!r.ok) return res.status(400).json({ success: false, error: r.error });
            res.json({ success: true, notices: adminList() });
        });
        app.delete('/api/settings/tv-notices/:id', limiter, (req, res) => {
            remove(String(req.params.id || '').slice(0, 40));
            res.json({ success: true, notices: adminList() });
        });
    }

    return { add, remove, active, forTv, markRead, registerRoutes, registerAdminRoutes, MAX_ACTIVE, _test: { parseInput, berlinTs, addDays } };
};
module.exports.parseInput = parseInput;
