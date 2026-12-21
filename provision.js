// Interne Benutzer-Schnittstelle für die zentrale Benutzerverwaltung (NAS-Rechte-Panel, benutzer-zentral.sh).
//
// Eigener, kleiner HTTP-Server auf einem eigenen Port, getrennt von der App: keine Sitzung, kein Rechte-Guard,
// kein Weg über den Cloudflare-Tunnel. Läuft nur, wenn in der .env alles gesetzt ist:
//   PROVISION_LISTEN=10.10.10.43:3010        Adresse:Port (Container-IP, nie öffentlich)
//   PROVISION_ALLOW=10.10.10.30              erlaubte Absender (Komma-Liste, z. B. die NAS-IP)
//   PROVISION_TOKEN_SHA256=<64 hex>          SHA-256 des Schlüssels, den das NAS als "Authorization: Bearer" schickt
//   PROVISION_DEFAULT_ROLE=cleaning          Rolle neuer Konten (manager | cleaning | custom = keine Rechte)
//   PROVISION_OWNER_PASSWORD=0               1 = auch Passwörter von Inhaber und Admins (volle Rechte) dürfen angeglichen werden
//
// Was geht: Benutzer auflisten (ohne Passwörter), Konto anlegen, Passwort setzen. Nicht: löschen, Rollen erhöhen,
// Inhaber/Admin anlegen. Rollen und Rechte vergibt man weiter in der App unter Benutzerverwaltung.
const http = require('http');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const MAX_BODY = 16 * 1024;
const NAME_RE = /^[a-zA-Z0-9_-]{2,50}$/;
const NEW_ROLES = new Set(['manager', 'cleaning', 'custom']);

function normIp(ip) {
    return String(ip || '').replace(/^::ffff:/, '');
}

function sha256(s) {
    return crypto.createHash('sha256').update(String(s)).digest('hex');
}

/** Configuration from the environment, or null when the interface is off / incomplete. */
function readConfig(env = process.env) {
    const listen = String(env.PROVISION_LISTEN || '').trim();
    const tokenHash = String(env.PROVISION_TOKEN_SHA256 || '').trim().toLowerCase();
    const allow = String(env.PROVISION_ALLOW || '').split(',').map(s => normIp(s.trim())).filter(Boolean);
    if (!listen) return null;
    const m = listen.match(/^\[?([0-9a-fA-F.:]+?)\]?:(\d{2,5})$/);
    if (!m) return { error: `PROVISION_LISTEN "${listen}" ist keine Adresse:Port` };
    if (!/^[0-9a-f]{64}$/.test(tokenHash)) return { error: 'PROVISION_TOKEN_SHA256 fehlt oder ist kein SHA-256' };
    if (!allow.length) return { error: 'PROVISION_ALLOW ist leer' };
    if (m[1] === '0.0.0.0' || m[1] === '::') return { error: 'PROVISION_LISTEN darf nicht auf allen Adressen lauschen' };
    let role = String(env.PROVISION_DEFAULT_ROLE || 'cleaning').trim();
    if (!NEW_ROLES.has(role)) role = 'cleaning';
    return { host: m[1], port: Number(m[2]), tokenHash, allow, role, ownerPassword: env.PROVISION_OWNER_PASSWORD === '1' };
}

function createHandler({ db, permissions, config, version, log = console }) {
    const fails = new Map(); // ip → [timestamps]

    const send = (res, code, body) => {
        const b = JSON.stringify(body);
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(b) });
        res.end(b);
    };

    const tokenOk = (req) => {
        const m = String(req.headers.authorization || '').match(/^Bearer ([A-Za-z0-9_-]{20,200})$/);
        if (!m) return false;
        const a = Buffer.from(sha256(m[1]));
        const b = Buffer.from(config.tokenHash);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    };

    const readBody = (req) => new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (c) => {
            size += c.length;
            if (size > MAX_BODY) { reject(new Error('zu groß')); req.destroy(); return; }
            chunks.push(c);
        });
        req.on('end', () => {
            try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(new Error('kein JSON')); }
        });
        req.on('error', reject);
    });

    const view = (u) => ({ username: u.username, role: u.role, createdAt: u.created_at, hasPhone: !!u.phone });

    return async function handler(req, res) {
        const ip = normIp(req.socket.remoteAddress);
        // Nur direkt aus dem internen Netz: nichts, was über einen Proxy/Tunnel kommt
        if (!config.allow.includes(ip)) return send(res, 403, { error: 'Absender nicht erlaubt' });
        if (Object.keys(req.headers).some(h => h.startsWith('cf-') || h === 'x-forwarded-for' || h === 'forwarded')) {
            return send(res, 403, { error: 'Nur direkt, nicht über einen Proxy' });
        }
        const now = Date.now();
        const recent = (fails.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
        if (recent.length >= 10) return send(res, 429, { error: 'Zu viele Fehlversuche' });
        if (!tokenOk(req)) {
            recent.push(now);
            fails.set(ip, recent);
            log.warn(`⚠️ Benutzer-Schnittstelle: falscher Schlüssel von ${ip}`);
            return send(res, 401, { error: 'Schlüssel falsch' });
        }
        fails.delete(ip);

        const url = new URL(req.url, 'http://x');
        const p = url.pathname;
        try {
            if (req.method === 'GET' && p === '/provision/v1/ping') {
                return send(res, 200, { ok: true, app: 'RentalInvoice', version, defaultRole: config.role });
            }
            if (req.method === 'GET' && p === '/provision/v1/users') {
                return send(res, 200, { users: db.getAllUsers().map(view), roles: Object.fromEntries(Object.entries(permissions.ROLES).map(([k, r]) => [k, r.label])) });
            }
            if (req.method === 'POST' && p === '/provision/v1/users') {
                const b = await readBody(req);
                const name = String(b.username || '').trim();
                const pw = String(b.password || '');
                if (!NAME_RE.test(name)) return send(res, 400, { error: 'Benutzername: 2–50 Zeichen, nur Buchstaben, Ziffern, - und _' });
                if (pw.length < 8 || pw.length > 128) return send(res, 400, { error: 'Passwort: mindestens 8 Zeichen' });
                const clash = db.getAllUsers().find(u => u.username.toLowerCase() === name.toLowerCase());
                if (clash) return send(res, 409, { error: `Benutzer ${clash.username} gibt es schon` });
                const role = config.role;
                const perms = role === 'custom' ? permissions.normalize({}) : null;
                db.createUser(name, bcrypt.hashSync(pw, 12), role, '', '', perms);
                log.log(`👤 Benutzer "${name}" (${role}) über die zentrale Benutzerverwaltung angelegt (${ip})`);
                return send(res, 201, { ok: true, username: name, role });
            }
            const m = p.match(/^\/provision\/v1\/users\/([a-zA-Z0-9_-]{2,50})\/password$/);
            if (req.method === 'PUT' && m) {
                const b = await readBody(req);
                const pw = String(b.password || '');
                if (pw.length < 8 || pw.length > 128) return send(res, 400, { error: 'Passwort: mindestens 8 Zeichen' });
                // NAS-Namen sind klein geschrieben, in der App kann das Konto "Daniel" heißen
                const u = db.getUser(m[1]) || db.getAllUsers().find(x => x.username.toLowerCase() === m[1].toLowerCase());
                if (!u) return send(res, 404, { error: 'Benutzer gibt es nicht' });
                // Owner and every account with full rights (role admin, legacy roles): a new password from outside would
                // hand over the whole app, so only with PROVISION_OWNER_PASSWORD=1
                if (permissions.isFull(permissions.forUser(u)) && !config.ownerPassword) {
                    return send(res, 403, { error: `Das Passwort von ${u.role === 'owner' ? 'Inhaber' : 'Admin'}-Konten wird nicht von außen geändert (PROVISION_OWNER_PASSWORD=1 erlaubt es)` });
                }
                db.updateUser(u.id, { password: bcrypt.hashSync(pw, 12) });
                if (db.deleteUserSessions) db.deleteUserSessions(u.id); // new password: old logins end
                log.log(`🔑 Passwort von "${u.username}" über die zentrale Benutzerverwaltung gesetzt (${ip})`);
                return send(res, 200, { ok: true });
            }
            return send(res, 404, { error: 'Nicht gefunden' });
        } catch (e) {
            log.error('Benutzer-Schnittstelle:', e.message);
            return send(res, 400, { error: 'Anfrage fehlerhaft' });
        }
    };
}

/** Starts the interface when configured; returns the server or null. */
function start({ db, permissions, version, log = console }) {
    const config = readConfig();
    if (!config) return null;
    if (config.error) {
        log.warn(`⚠️ Benutzer-Schnittstelle aus: ${config.error}`);
        return null;
    }
    const server = http.createServer(createHandler({ db, permissions, config, version, log }));
    server.headersTimeout = 10000;
    server.requestTimeout = 15000;
    server.on('error', (e) => log.warn(`⚠️ Benutzer-Schnittstelle ${config.host}:${config.port} nicht gestartet: ${e.message}`));
    server.listen(config.port, config.host, () => {
        log.log(`👥 Benutzer-Schnittstelle auf http://${config.host}:${config.port} (nur für ${config.allow.join(', ')})`);
    });
    return server;
}

module.exports = { start, readConfig, createHandler, sha256 };
