'use strict';
/**
 * Eigene App-Kacheln auf dem TV-Welcome-Screen.
 *
 * Die gekoppelte Box meldet bei /api/tv-box/sync, welche Apps auf ihr startbar sind (Paketname, Name,
 * Symbol als kleines PNG). Sie schickt die Liste nur, wenn sich ihr Prüfwert ("appsHash") von dem
 * unterscheidet, den der Server zuletzt gespeichert hat. Im Admin (Einstellungen → TV-Box) wählt der
 * Gastgeber Apps aus; die erscheinen als zusätzliche Kacheln neben „Fernsehen schauen“.
 */

const MAX_APPS = 250;
const MAX_TILES = 6;
const MAX_ICON_B64 = 96 * 1024;
const PKG_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;

module.exports = function createTvApps({ db }) {
    const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
    const validPkg = p => typeof p === 'string' && p.length <= 150 && PKG_RE.test(p);

    let cache = null; // the list with icons is a few hundred KB: parse it once, not on every request
    function installed() {
        if (!cache) {
            const s = db.getSetting('tvbox_apps');
            cache = s && Array.isArray(s.apps) ? s : { hash: '', apps: [], updatedAt: 0 };
        }
        return cache;
    }
    function tiles() {
        const t = db.getSetting('tvbox_tiles');
        return Array.isArray(t) ? t : [];
    }

    /** Liste der Box übernehmen (nur gekoppelte Box). Gibt den gespeicherten Prüfwert zurück. */
    function fromBox(body) {
        const hash = clip(body && body.appsHash, 64);
        if (body && Array.isArray(body.apps) && hash) {
            const seen = new Set();
            const apps = [];
            for (const a of body.apps.slice(0, MAX_APPS)) {
                const pkg = a && a.pkg;
                if (!validPkg(pkg) || seen.has(pkg)) continue;
                seen.add(pkg);
                const icon = typeof a.icon === 'string' && a.icon.length <= MAX_ICON_B64 && /^[A-Za-z0-9+/=]+$/.test(a.icon) ? a.icon : '';
                apps.push({ pkg, label: clip(a.label, 60) || pkg, icon, tv: !!a.tv });
            }
            apps.sort((x, y) => x.label.localeCompare(y.label, 'de'));
            cache = { hash, apps, updatedAt: Date.now() };
            db.setSetting('tvbox_apps', cache);
            return hash;
        }
        return installed().hash;
    }

    /** Kacheln für welcome.html / den Offline-Screen der Box: nur Apps, die auf der Box (noch) da sind. */
    function welcomeTiles() {
        const inst = installed();
        const byPkg = new Map(inst.apps.map(a => [a.pkg, a]));
        return tiles().filter(t => byPkg.has(t.pkg)).slice(0, MAX_TILES).map(t => {
            const a = byPkg.get(t.pkg);
            return { pkg: t.pkg, label: t.label || a.label, icon: a.icon ? `/api/tv-box/app-icon?pkg=${encodeURIComponent(t.pkg)}&v=${inst.hash.slice(0, 8)}` : '' };
        });
    }

    /** Symbol einer App (für welcome.html und die Auswahl im Admin). */
    function registerPublicRoutes(app, { allowed, limiter }) {
        app.get('/api/tv-box/app-icon', limiter, (req, res) => {
            if (!allowed(req)) return res.status(403).end();
            const pkg = String(req.query.pkg || '');
            const a = validPkg(pkg) && installed().apps.find(x => x.pkg === pkg);
            if (!a || !a.icon) return res.status(404).end();
            res.set('Cache-Control', 'private, max-age=86400');
            res.type('png').send(Buffer.from(a.icon, 'base64'));
        });
    }

    function adminState() {
        const inst = installed();
        const chosen = tiles();
        return {
            success: true,
            updatedAt: inst.updatedAt || null,
            max: MAX_TILES,
            apps: inst.apps.map(a => ({ pkg: a.pkg, label: a.label, tv: a.tv, icon: a.icon ? `/api/tv-box/app-icon?pkg=${encodeURIComponent(a.pkg)}&v=${inst.hash.slice(0, 8)}` : '' })),
            tiles: chosen.map(t => ({ ...t, installed: inst.apps.some(a => a.pkg === t.pkg) }))
        };
    }

    function registerAdminRoutes(app, { limiter }) {
        app.get('/api/settings/tvbox/apps', limiter, (req, res) => res.json(adminState()));
        app.put('/api/settings/tvbox/apps', limiter, (req, res) => {
            const list = Array.isArray(req.body && req.body.tiles) ? req.body.tiles : null;
            if (!list) return res.status(400).json({ error: 'Ungültige Auswahl' });
            const seen = new Set();
            const next = [];
            for (const t of list) {
                const pkg = t && t.pkg;
                if (!validPkg(pkg) || seen.has(pkg)) continue;
                seen.add(pkg);
                next.push({ pkg, label: clip(t.label, 30) });
            }
            if (next.length > MAX_TILES) return res.status(400).json({ error: `Höchstens ${MAX_TILES} eigene Kacheln, sonst wird es auf dem Fernseher zu eng.` });
            db.setSetting('tvbox_tiles', next);
            res.json(adminState());
        });
    }

    /** Neu per APK installierte App als Kachel anhängen (wenn noch Platz ist). */
    function addTile(pkg) {
        if (!validPkg(pkg)) return false;
        const t = tiles();
        if (t.some(x => x.pkg === pkg)) return true;
        if (t.length >= MAX_TILES) return false;
        db.setSetting('tvbox_tiles', [...t, { pkg, label: '' }]);
        return true;
    }

    const hasTile = pkg => tiles().some(x => x.pkg === pkg);

    return { fromBox, welcomeTiles, addTile, hasTile, registerPublicRoutes, registerAdminRoutes, MAX_TILES };
};
