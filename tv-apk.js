'use strict';
/**
 * Apps per APK auf die TV-Box bringen (Admin → Einstellungen → TV-Box → „App installieren (APK)“).
 *
 * Der Admin lädt die APK in Stücken hoch (Cloudflare lässt nur 100 MB pro Anfrage durch). Die gekoppelte
 * Box bekommt beim Sync den ältesten offenen Auftrag, lädt die Datei über /api/tv-box/apk/:id mit ihrem
 * eigenen Schlüssel, prüft die SHA-256-Summe und installiert sie (als Geräte-Eigentümer ohne Rückfrage).
 * Das Ergebnis meldet sie beim nächsten Sync. Nach erfolgreicher Installation wird die Datei gelöscht,
 * auf Wunsch kommt die App gleich als Kachel auf den Welcome-Screen (tv-apps.js).
 * Die Dateien liegen bewusst nicht unter uploads/, damit sie nicht in jede Datensicherung wandern.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const APK_DIR = path.join(__dirname, 'tvbox-apk');
const MAX_SIZE = 300 * 1024 * 1024;
const CHUNK_MAX = 8 * 1024 * 1024;
const MAX_JOBS = 20;
const STATES = ['waiting', 'downloading', 'installing', 'installed', 'failed'];
const PKG_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;

module.exports = function createTvApk({ db, express, addTile, hasTile }) {
    const uploads = new Map(); // id -> { path, size, total, name, addTile, hash }
    const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

    function jobs() {
        const j = db.getSetting('tvbox_apk_jobs');
        return Array.isArray(j) ? j : [];
    }
    function saveJobs(list) {
        list.slice(0, Math.max(0, list.length - MAX_JOBS)).forEach(j => fs.unlink(fileOf(j.id), () => { }));
        db.setSetting('tvbox_apk_jobs', list.slice(-MAX_JOBS));
    }
    const fileOf = id => path.join(APK_DIR, `${id}.apk`);
    const validId = id => /^[a-f0-9]{24}$/.test(String(id || ''));

    /** Auftrag für die Box (der älteste, der noch nicht fertig ist). */
    function forBox() {
        const j = jobs().find(x => ['waiting', 'downloading', 'installing'].includes(x.state) && fs.existsSync(fileOf(x.id)));
        return j ? { id: j.id, tries: j.tries || 0, sha256: j.sha256, size: j.size, name: j.name } : null;
    }

    /** Rückmeldung der Box aus dem Sync: { id, state, pkg, error }. */
    function fromBox(report) {
        if (!report || !validId(report.id) || !STATES.includes(report.state)) return;
        const list = jobs();
        const j = list.find(x => x.id === report.id);
        // Reports of an earlier attempt (before "Nochmal versuchen") are ignored
        if (!j || (parseInt(report.tries, 10) || 0) !== (j.tries || 0)) return;
        if (j.state === 'installed' || (j.state === 'failed' && report.state !== 'failed')) return;
        const pkg = PKG_RE.test(String(report.pkg || '')) ? String(report.pkg) : j.pkg || '';
        if (j.state === report.state && j.pkg === pkg && j.error === clip(report.error, 300)) return;
        j.state = report.state;
        j.pkg = pkg;
        j.error = report.state === 'failed' ? clip(report.error, 300) || 'Installation fehlgeschlagen' : '';
        j.updatedAt = Date.now();
        if (report.state === 'installed' || report.state === 'failed') {
            j.finishedAt = Date.now();
            // Installed: the file is no longer needed. Failed: keep it for "Nochmal versuchen"
            if (report.state === 'installed') fs.unlink(fileOf(j.id), () => { });
            if (report.state === 'installed' && j.addTile && pkg) {
                try { j.tile = addTile(pkg); } catch (e) { j.tile = false; }
            }
        }
        saveJobs(list);
    }

    function status() {
        return {
            success: true, maxSize: MAX_SIZE,
            // onDashboard: live, the tile may have been removed in "Apps auf dem Welcome-Screen" since
            jobs: jobs().slice().reverse().map(({ sha256, ...j }) => ({ ...j, sha256: sha256.slice(0, 12), onDashboard: !!(j.pkg && hasTile(j.pkg)) }))
        };
    }

    function registerBoxRoutes(app, { authorized, limiter }) {
        app.get('/api/tv-box/apk/:id', limiter, (req, res) => {
            if (!authorized(req)) return res.status(403).end();
            const id = String(req.params.id);
            if (!validId(id) || !jobs().some(x => x.id === id)) return res.status(404).end();
            const f = fileOf(id);
            if (!fs.existsSync(f)) return res.status(404).end();
            res.set('Cache-Control', 'no-store');
            res.type('application/vnd.android.package-archive').sendFile(f);
        });
    }

    function registerAdminRoutes(app, apiLimiter) {
        const chunkBody = express.raw({ type: 'application/octet-stream', limit: CHUNK_MAX + 1024 });

        app.get('/api/settings/tvbox/apk', apiLimiter, (req, res) => res.json(status()));

        app.post('/api/settings/tvbox/apk/start', apiLimiter, (req, res) => {
            const b = req.body || {};
            const size = Number(b.size) || 0;
            const name = path.basename(String(b.name || 'app.apk')).replace(/[^\w.\- ()+]/g, '_').slice(0, 120);
            if (!/\.apk$/i.test(name)) return res.status(400).json({ success: false, error: 'Bitte eine .apk-Datei wählen.' });
            if (!size || size > MAX_SIZE) return res.status(400).json({ success: false, error: 'Die APK darf höchstens 300 MB groß sein.' });
            for (const [k, u] of uploads) if (Date.now() - u.started > 60 * 60 * 1000) { fs.unlink(u.path, () => { }); uploads.delete(k); }
            fs.mkdirSync(APK_DIR, { recursive: true });
            const id = crypto.randomBytes(12).toString('hex');
            const p = fileOf(id) + '.part';
            fs.writeFileSync(p, Buffer.alloc(0));
            uploads.set(id, { path: p, size: 0, total: size, name, addTile: b.addTile !== false, hash: crypto.createHash('sha256'), started: Date.now() });
            res.json({ success: true, id, chunkSize: CHUNK_MAX });
        });

        // Upload in Stücken läuft schneller als das allgemeine Limit (120/min), darum ohne apiLimiter (wie beim Video)
        app.post('/api/settings/tvbox/apk/chunk/:id', chunkBody, (req, res) => {
            const u = uploads.get(String(req.params.id));
            if (!u) return res.status(404).json({ success: false, error: 'Upload abgelaufen. Bitte neu starten.' });
            if (Number(req.query.offset) !== u.size) return res.status(409).json({ success: false, error: 'Falsche Reihenfolge', size: u.size });
            const buf = Buffer.isBuffer(req.body) ? req.body : null;
            if (!buf || !buf.length) return res.status(400).json({ success: false, error: 'Leeres Stück' });
            if (u.size + buf.length > u.total) return res.status(400).json({ success: false, error: 'Mehr Daten als angekündigt' });
            if (u.size === 0 && buf.slice(0, 2).toString('latin1') !== 'PK') {
                uploads.delete(String(req.params.id));
                fs.unlink(u.path, () => { });
                return res.status(400).json({ success: false, error: 'Das ist keine gültige APK-Datei.' });
            }
            u.busy = true;
            fs.appendFile(u.path, buf, err => {
                u.busy = false;
                if (err) return res.status(500).json({ success: false, error: 'Speichern fehlgeschlagen (Speicherplatz?)' });
                u.hash.update(buf);
                u.size += buf.length;
                res.json({ success: true, size: u.size });
            });
        });

        app.post('/api/settings/tvbox/apk/finish/:id', apiLimiter, (req, res) => {
            const id = String(req.params.id);
            const u = uploads.get(id);
            if (!u) return res.status(404).json({ success: false, error: 'Upload abgelaufen. Bitte neu starten.' });
            if (u.busy || u.size !== u.total) return res.status(400).json({ success: false, error: 'Upload unvollständig' });
            uploads.delete(id);
            fs.renameSync(u.path, fileOf(id));
            const list = jobs();
            // Older finished jobs fall out of the list; their files are already gone
            list.push({ id, name: u.name, size: u.size, sha256: u.hash.digest('hex'), addTile: u.addTile, state: 'waiting', pkg: '', error: '', createdAt: Date.now(), updatedAt: Date.now() });
            saveJobs(list);
            res.json(status());
        });

        app.delete('/api/settings/tvbox/apk/:id', apiLimiter, (req, res) => {
            const id = String(req.params.id);
            if (!validId(id)) return res.status(400).json({ success: false, error: 'Ungültig' });
            fs.unlink(fileOf(id), () => { });
            saveJobs(jobs().filter(x => x.id !== id));
            res.json(status());
        });

        // Knopf „Aufs Dashboard“: installierte App als Kachel auf den Welcome-Screen
        app.post('/api/settings/tvbox/apk/:id/tile', apiLimiter, (req, res) => {
            const j = jobs().find(x => x.id === String(req.params.id));
            if (!j || j.state !== 'installed' || !j.pkg) return res.status(400).json({ success: false, error: 'Die App ist noch nicht installiert.' });
            if (!addTile(j.pkg)) return res.status(400).json({ success: false, error: 'Es sind schon 6 Kacheln auf dem Welcome-Screen. Bitte erst eine entfernen.' });
            res.json(status());
        });

        // A failed job can be tried again (the file is kept only until it is installed)
        app.post('/api/settings/tvbox/apk/:id/retry', apiLimiter, (req, res) => {
            const list = jobs();
            const j = list.find(x => x.id === String(req.params.id));
            if (!j) return res.status(404).json({ success: false, error: 'Nicht gefunden' });
            if (!fs.existsSync(fileOf(j.id))) return res.status(410).json({ success: false, error: 'Die Datei ist nicht mehr da. Bitte neu hochladen.' });
            Object.assign(j, { state: 'waiting', error: '', tries: (j.tries || 0) + 1, updatedAt: Date.now(), finishedAt: null });
            saveJobs(list);
            res.json(status());
        });
    }

    return { forBox, fromBox, registerBoxRoutes, registerAdminRoutes };
};
