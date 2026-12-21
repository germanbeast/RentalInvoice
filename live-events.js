/**
 * Live updates for the admin: every write to the database (admin, Telegram/WhatsApp bot, iCal sync, guests on the
 * website, TV box …) is announced to the open admin pages over Server-Sent Events (GET /api/events). The page then
 * reloads what it shows. Only topics go out (table names, "settings:<key>"), never data: the page fetches the data
 * through the normal API, where the user's rights are checked.
 */

// Tables written so often (or so irrelevant for the admin pages) that announcing them would only cause noise
const IGNORED_TABLES = new Set(['sessions', 'geo_cache', 'wifi_portal_usage', 'wifi_portal_clients', 'notification_log']);
const DEBOUNCE_MS = 400;
const HEARTBEAT_MS = 25000; // Cloudflare closes idle connections after 100 s

const WRITE_RE = /^\s*(?:WITH\b[\s\S]*?\)\s*)?(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+["`[]?(\w+)/i;

function createLiveEvents() {
    const clients = new Set();
    let pending = new Set();
    let timer = null;
    let seq = 0;

    function flush() {
        timer = null;
        if (!pending.size) return;
        const topics = [...pending];
        pending = new Set();
        const msg = `id: ${++seq}\nevent: change\ndata: ${JSON.stringify({ topics, at: Date.now() })}\n\n`;
        for (const c of clients) {
            try { c.res.write(msg); } catch (e) { /* closed, removed on 'close' */ }
        }
    }

    /** Announce changed topics (debounced, several writes become one message). */
    function changed(...topics) {
        for (const t of topics) if (t) pending.add(String(t));
        if (!clients.size) { pending.clear(); return; }
        if (!timer) timer = setTimeout(flush, DEBOUNCE_MS);
    }

    /** Topic of a write statement, or null for reads and ignored tables. */
    function topicFor(sql, args) {
        const m = WRITE_RE.exec(sql);
        if (!m) return null;
        const table = m[1].toLowerCase();
        if (IGNORED_TABLES.has(table)) return null;
        if (table === 'settings') {
            const key = args && typeof args[0] === 'string' ? args[0] : '';
            return key ? 'settings:' + key : 'settings';
        }
        return table;
    }

    /**
     * Hooks into better-sqlite3: Statement#run of every write announces its table. Works for every module,
     * also those that use db.getDb().prepare(...) directly.
     */
    function attachToDatabase(database) {
        const Statement = database.prepare('SELECT 1').constructor;
        if (!Statement || !Statement.prototype || Statement.prototype.__liveEvents) return;
        const origRun = Statement.prototype.run;
        Statement.prototype.run = function (...args) {
            const info = origRun.apply(this, args);
            try {
                if (clients.size && !this.reader && (!info || info.changes > 0)) {
                    const t = topicFor(this.source, args);
                    if (t) changed(t);
                }
            } catch (e) { /* never break a write because of the announcement */ }
            return info;
        };
        Object.defineProperty(Statement.prototype, '__liveEvents', { value: true });
    }

    /** GET /api/events (logged-in users only, see permissions.js). */
    function handler(req, res) {
        res.set({
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-store, no-transform',
            'CDN-Cache-Control': 'no-store',
            'Cloudflare-CDN-Cache-Control': 'no-store',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no' // nginx: do not buffer
        });
        res.status(200);
        res.flushHeaders();
        // retry: how long the browser waits before reconnecting after the server restarted
        res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`);
        const client = { res, user: req.session && req.session.user ? req.session.user.username : '' };
        clients.add(client);
        const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { /* closed */ } }, HEARTBEAT_MS);
        req.on('close', () => { clearInterval(hb); clients.delete(client); });
    }

    return { changed, attachToDatabase, handler, clientCount: () => clients.size };
}

module.exports = createLiveEvents;
module.exports.WRITE_RE = WRITE_RE;
