/* ===========================
   Database Module (SQLite)
   =========================== */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, 'rental.db');

let db;

function getDb() {
    if (!db) {
        db = new Database(DB_PATH);
        db.pragma('journal_mode = WAL');
        db.pragma('foreign_keys = ON');
        initSchema();
    }
    return db;
}

// =======================
// Schema
// =======================
function initSchema() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            role TEXT DEFAULT 'admin',
            phone TEXT DEFAULT '',
            telegram_id TEXT DEFAULT '',
            recovery_key TEXT,
            permissions TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS guests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT,
            address TEXT,
            phone TEXT,
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS invoices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_number TEXT UNIQUE NOT NULL,
            guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL,
            guest_name TEXT,
            invoice_date DATE,
            arrival DATE,
            departure DATE,
            total_amount REAL DEFAULT 0,
            is_paid BOOLEAN DEFAULT 0,
            payment_method TEXT,
            payment_date DATE,
            data JSON NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS branding (
            id INTEGER PRIMARY KEY DEFAULT 1,
            logo_base64 TEXT,
            primary_color TEXT DEFAULT '#6366f1',
            template_config TEXT DEFAULT '{}',
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS expenses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date DATE NOT NULL,
            amount REAL NOT NULL,
            category TEXT,
            description TEXT,
            source TEXT DEFAULT 'local',
            paperless_id INTEGER UNIQUE,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uid TEXT UNIQUE NOT NULL,
            summary TEXT,
            checkin DATE,
            checkout DATE,
            description TEXT,
            notified BOOLEAN DEFAULT 0,
            reminder_sent BOOLEAN DEFAULT 0,
            nuki_pin TEXT,
            nuki_auth_id TEXT,
            guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        -- Days a portal marks as closed without a stay (e.g. Airbnb "Not available"): they only block availability
        CREATE TABLE IF NOT EXISTS calendar_blocks (
            source TEXT NOT NULL,
            checkin DATE NOT NULL,
            checkout DATE NOT NULL
        );

        CREATE TABLE IF NOT EXISTS notification_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL,
            message TEXT,
            status TEXT DEFAULT 'sent',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS telegram_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chat_id TEXT UNIQUE NOT NULL,
            name TEXT DEFAULT '',
            username TEXT DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);
    // Migrations
    const tableInfo = db.prepare("PRAGMA table_info(users)").all();
    const hasTgId = tableInfo.some(col => col.name === 'telegram_id');
    if (!hasTgId) {
        db.exec("ALTER TABLE users ADD COLUMN telegram_id TEXT DEFAULT ''");
        console.log('✅ Migration: telegram_id Spalte zu users Tabelle hinzugefügt.');
    }
    if (!tableInfo.some(col => col.name === 'permissions')) {
        db.exec("ALTER TABLE users ADD COLUMN permissions TEXT");
        console.log('✅ Migration: permissions Spalte zu users Tabelle hinzugefügt.');
    }
    if (!tableInfo.some(col => col.name === 'recovery_key')) {
        db.exec("ALTER TABLE users ADD COLUMN recovery_key TEXT");
    }
    if (!tableInfo.some(col => col.name === 'phone')) {
        db.exec("ALTER TABLE users ADD COLUMN phone TEXT DEFAULT ''");
    }
    if (!tableInfo.some(col => col.name === 'theme')) {
        // Hell/Dunkel/Automatisch im Admin, je Benutzer
        db.exec("ALTER TABLE users ADD COLUMN theme TEXT DEFAULT 'auto'");
    }

    // Migration: add status + updated_at to telegram_requests
    const tgReqInfo = db.prepare("PRAGMA table_info(telegram_requests)").all();
    if (!tgReqInfo.some(col => col.name === 'status')) {
        db.exec("ALTER TABLE telegram_requests ADD COLUMN status TEXT DEFAULT 'pending'");
        console.log('✅ Migration: status Spalte zu telegram_requests hinzugefügt.');
    }
    if (!tgReqInfo.some(col => col.name === 'updated_at')) {
        db.exec("ALTER TABLE telegram_requests ADD COLUMN updated_at DATETIME DEFAULT CURRENT_TIMESTAMP");
        console.log('✅ Migration: updated_at Spalte zu telegram_requests hinzugefügt.');
    }

    // Migration: add template_config to branding
    const brandingInfo = db.prepare("PRAGMA table_info(branding)").all();
    if (!brandingInfo.some(col => col.name === 'template_config')) {
        db.exec("ALTER TABLE branding ADD COLUMN template_config TEXT DEFAULT '{}'");
        console.log('✅ Migration: template_config Spalte zu branding hinzugefügt.');
    }

    // Migration: booking source / cancellation tracking / arrival detection
    const bookingCols = db.prepare("PRAGMA table_info(bookings)").all().map(c => c.name);
    if (!bookingCols.includes('source')) {
        db.exec("ALTER TABLE bookings ADD COLUMN source TEXT");
        db.exec(`UPDATE bookings SET source = CASE
                    WHEN uid LIKE 'manual-%' THEN 'manual'
                    WHEN summary LIKE 'Airbnb:%' THEN 'Airbnb'
                    ELSE 'Booking.com' END WHERE source IS NULL`);
        console.log('✅ Migration: source Spalte zu bookings hinzugefügt.');
    }
    if (!bookingCols.includes('missing_count')) {
        db.exec("ALTER TABLE bookings ADD COLUMN missing_count INTEGER DEFAULT 0");
        console.log('✅ Migration: missing_count Spalte zu bookings hinzugefügt.');
    }
    if (!bookingCols.includes('arrived_at')) {
        db.exec("ALTER TABLE bookings ADD COLUMN arrived_at TEXT");
        console.log('✅ Migration: arrived_at Spalte zu bookings hinzugefügt.');
    }

    // Migration: guest code for the public guest website (login with code + arrival date)
    if (!bookingCols.includes('guest_code')) {
        db.exec("ALTER TABLE bookings ADD COLUMN guest_code TEXT");
        console.log('✅ Migration: guest_code Spalte zu bookings hinzugefügt.');
    }
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_guest_code ON bookings(guest_code)");

    // Migration: door code start time the host chose for this stay ("HH:MM" Berlin), also the guest's check-in time
    if (!bookingCols.includes('door_time')) {
        db.exec("ALTER TABLE bookings ADD COLUMN door_time TEXT");
        console.log('✅ Migration: door_time Spalte zu bookings hinzugefügt.');
    }

    // Booking requests from the public guest website (direct bookings)
    db.exec(`
        CREATE TABLE IF NOT EXISTS booking_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            email TEXT NOT NULL,
            phone TEXT,
            adults INTEGER DEFAULT 1,
            children INTEGER DEFAULT 0,
            checkin DATE NOT NULL,
            checkout DATE NOT NULL,
            message TEXT,
            price_total REAL DEFAULT 0,
            status TEXT DEFAULT 'pending',
            host_note TEXT,
            booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Leftovers of guests deleted before v1.13.0: manual bookings without guest and without door code
    const orphans = db.prepare("DELETE FROM bookings WHERE uid LIKE 'manual-%' AND guest_id IS NULL AND nuki_auth_id IS NULL").run();
    if (orphans.changes) console.log(`🧹 ${orphans.changes} verwaiste manuelle Buchung(en) gelöscht.`);

    // Estate Management Tables
    db.exec(`
        CREATE TABLE IF NOT EXISTS estate_mileage (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date DATE NOT NULL,
            from_location TEXT NOT NULL,
            to_location TEXT NOT NULL,
            purpose TEXT NOT NULL,
            distance_km REAL NOT NULL,
            rate_per_km REAL DEFAULT 0.30,
            total_amount REAL NOT NULL,
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS estate_expenses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date DATE NOT NULL,
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            amount REAL NOT NULL,
            receipt_file TEXT,
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS estate_invoices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date DATE NOT NULL,
            vendor TEXT NOT NULL,
            invoice_number TEXT,
            description TEXT NOT NULL,
            amount REAL NOT NULL,
            file_path TEXT,
            category TEXT,
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Migration: add paperless_id to estate_invoices
    const estateInvoicesInfo = db.prepare("PRAGMA table_info(estate_invoices)").all();
    if (!estateInvoicesInfo.some(col => col.name === 'paperless_id')) {
        db.exec("ALTER TABLE estate_invoices ADD COLUMN paperless_id INTEGER");
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_estate_invoices_paperless_id ON estate_invoices(paperless_id)");
        console.log('✅ Migration: paperless_id Spalte zu estate_invoices hinzugefügt.');
    }

    console.log('✅ Datenbank-Schema initialisiert.');
}

// =======================
// Users
// =======================
function getUser(username) {
    return getDb().prepare('SELECT * FROM users WHERE username = ?').get(username);
}

function getUserById(id) {
    return getDb().prepare('SELECT * FROM users WHERE id = ?').get(id);
}

const THEMES = ['auto', 'light', 'dark'];
function setUserTheme(id, theme) {
    if (!THEMES.includes(theme)) return false;
    getDb().prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, id);
    return true;
}

function getAllUsers() {
    return getDb().prepare(`SELECT id, username, role, phone, telegram_id, permissions, recovery_key IS NOT NULL AS has_recovery_key, created_at
        FROM users ORDER BY role = 'owner' DESC, created_at, id`).all();
}

/** Phone number as international digits: "+49 151 …", "0049151…" and "0151…" all become "49151…". */
function phoneDigits(raw) {
    let d = String(raw || '').replace(/@.*$/, '').replace(/[^\d]/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = '49' + d.slice(1);
    return d.length >= 8 && d.length <= 15 ? d : '';
}

/**
 * Admin user with exactly this phone number. Before, only the last 9 digits were compared, so a number from another
 * country ending in the same 9 digits (or a WhatsApp @lid id) could pass as the admin and use the bot commands.
 * WhatsApp ids are only taken as a number when they are phone ids (@c.us), never @lid/@g.us.
 */
function getUserByPhone(phone) {
    const raw = String(phone || '');
    if (!raw || (/@/.test(raw) && !/@c\.us$/.test(raw))) return null;
    const want = phoneDigits(raw);
    if (!want) return null;
    const rows = getDb().prepare("SELECT * FROM users WHERE phone IS NOT NULL AND phone != ''").all();
    // stored without country code and without leading 0 ("151 1234567"): taken as a German mobile number
    const stored = (v) => {
        const t = String(v || '').trim();
        const d = t.replace(/[^\d]/g, '');
        return /^[1-9]/.test(t) && d.length >= 9 && d.length <= 11 && !d.startsWith('49') ? '49' + d : phoneDigits(t);
    };
    return rows.find(u => stored(u.phone) === want) || null;
}

/**
 * Ends every login of a user (e.g. after a new password), except the session given in exceptSid.
 * Sessions live in the "sessions" table of session-store.js.
 */
function deleteUserSessions(userId, exceptSid = null) {
    try {
        return getDb().prepare("DELETE FROM sessions WHERE json_extract(sess, '$.user.id') = ? AND sid IS NOT ?")
            .run(Number(userId), exceptSid || null).changes;
    } catch (e) { return 0; } // no sessions table yet
}

function getUserByTelegramId(tgId) {
    if (!tgId) return null;
    return getDb().prepare("SELECT * FROM users WHERE telegram_id = ?").get(String(tgId));
}

function isTelegramIdAuthorized(tgId) {
    if (!tgId) return false;
    const strId = String(tgId);

    // 1. Check users table
    const user = getUserByTelegramId(strId);
    if (user) {
        console.log(`[DB] TG-Autorisierung (Tabelle): ID ${strId} erlaubt.`);
        return true;
    }

    // 2. Check settings (global tg_ids list)
    // getAllSettings() auto-parses JSON, so tg_ids may already be an Array
    const settings = getAllSettings();
    if (settings.tg_ids) {
        try {
            const rawIds = settings.tg_ids;
            let allowedIds;
            if (Array.isArray(rawIds)) {
                allowedIds = rawIds.map(String);
            } else if (typeof rawIds === 'string' && rawIds.trim()) {
                allowedIds = JSON.parse(rawIds).map(String);
            } else {
                allowedIds = [];
            }
            if (allowedIds.includes(strId)) {
                console.log(`[DB] TG-Autorisierung (Einstellungen): ID ${strId} erlaubt.`);
                return true;
            }
        } catch (e) {
            console.error('[DB] Fehler beim Parsen von tg_ids Settings:', e.message);
        }
    }

    console.warn(`[DB] TG-Autorisierung FEHLGESCHLAGEN: ID ${strId} nicht gefunden.`);
    return false;
}

// Recovery keys are stored only as a hash; the plain key is shown once when it is created
function newRecoveryKey() {
    return require('crypto').randomBytes(12).toString('hex'); // 24 chars
}

function hashRecoveryKey(key) {
    return 'sha256:' + require('crypto').createHash('sha256').update(String(key).trim().toLowerCase()).digest('hex');
}

/** Creates the user and returns the plain recovery key. */
function createUser(username, hashedPassword, role = 'admin', phone = '', telegramId = '', permissions = null) {
    const recoveryKey = newRecoveryKey();
    getDb().prepare(
        'INSERT INTO users (username, password, role, phone, telegram_id, recovery_key, permissions) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(username, hashedPassword, role, phone || '', telegramId || '', hashRecoveryKey(recoveryKey), permissions ? JSON.stringify(permissions) : null);
    return recoveryKey;
}

/** Replaces the user's recovery key and returns the new plain key (null when the user does not exist). */
function resetRecoveryKey(id) {
    const recoveryKey = newRecoveryKey();
    const r = getDb().prepare('UPDATE users SET recovery_key = ? WHERE id = ?').run(hashRecoveryKey(recoveryKey), id);
    return r.changes ? recoveryKey : null;
}

function verifyRecoveryKey(username, key) {
    const user = getUser(username);
    if (!user || !user.recovery_key || typeof key !== 'string') return false;
    const given = Buffer.from(hashRecoveryKey(key));
    const expected = Buffer.from(user.recovery_key);
    return given.length === expected.length && require('crypto').timingSafeEqual(given, expected);
}

function updateUserPassword(username, hashedPassword) {
    return getDb().prepare(
        'UPDATE users SET password = ? WHERE username = ?'
    ).run(hashedPassword, username);
}

/** Updates only the given fields: username, password (hash), role, phone, telegram_id, permissions (object). */
function updateUser(id, data) {
    const cols = [];
    const vals = [];
    for (const key of ['username', 'password', 'role', 'phone', 'telegram_id', 'permissions']) {
        if (data[key] === undefined) continue;
        cols.push(`${key} = ?`);
        vals.push(key === 'permissions' ? (data[key] ? JSON.stringify(data[key]) : null) : data[key]);
    }
    if (!cols.length) return { changes: 0 };
    return getDb().prepare(`UPDATE users SET ${cols.join(', ')} WHERE id = ?`).run(...vals, id);
}

function deleteUser(id) {
    return getDb().prepare('DELETE FROM users WHERE id = ?').run(id);
}

function weakAdminPassword(pw) {
    const p = String(pw || '');
    return p.length < 10 || ['admin123', 'dein_passwort_hier', 'password', 'passwort', 'changeme'].includes(p.toLowerCase());
}

function initDefaultUser() {
    const defaultPassword = process.env.ADMIN_PASSWORD || 'admin123';
    const existing = getUser('admin');
    const userCount = getDb().prepare('SELECT COUNT(*) AS n FROM users').get().n;

    // Only a fresh installation gets the default user. Once other users exist, a deleted or renamed
    // "admin" must not come back with the default password.
    if (!existing && userCount === 0) {
        const hashed = bcrypt.hashSync(defaultPassword, 12);
        const recoveryKey = createUser('admin', hashed, 'owner');
        console.log(`✅ Standard-Benutzer "admin" erstellt. Wiederherstellungs-Schlüssel (nur jetzt sichtbar): ${recoveryKey}`);
    } else if (existing && process.env.ADMIN_PASSWORD && weakAdminPassword(process.env.ADMIN_PASSWORD)) {
        // A default/example or short password from the .env must not replace the one set in the app on every start
        console.warn('⚠️  ADMIN_PASSWORD in der .env ist zu schwach (Beispielwert oder unter 10 Zeichen) und wird ignoriert. '
            + 'Bitte die Zeile aus der .env löschen oder ein starkes Passwort eintragen.');
    } else if (existing && process.env.ADMIN_PASSWORD) {
        // Sync password if ADMIN_PASSWORD env var changed. Without ADMIN_PASSWORD in .env the password set in the
        // app stays; before it was reset to the default "admin123" on every start (dangerous once online).
        if (!bcrypt.compareSync(defaultPassword, existing.password)) {
            console.log('🔄 ADMIN_PASSWORD hat sich geändert. Aktualisiere...');
            updateUserPassword('admin', bcrypt.hashSync(defaultPassword, 12));
            console.log('✅ Admin-Passwort synchronisiert.');
        }
    }

    // Ensure columns exist (for existing databases)
    try {
        getDb().prepare("SELECT phone FROM users LIMIT 1").get();
    } catch (e) {
        getDb().exec("ALTER TABLE users ADD COLUMN phone TEXT DEFAULT ''");
        console.log('🔄 Spalte "phone" zur User-Tabelle hinzugefügt.');
    }
    try {
        getDb().prepare("SELECT recovery_key FROM users LIMIT 1").get();
    } catch (e) {
        getDb().exec("ALTER TABLE users ADD COLUMN recovery_key TEXT");
        console.log('🔄 Spalte "recovery_key" zur User-Tabelle hinzugefügt.');
    }
    // Older versions stored recovery keys in plain text: hash them (the existing keys keep working)
    const plain = getDb().prepare("SELECT id, recovery_key FROM users WHERE recovery_key IS NOT NULL AND recovery_key NOT LIKE 'sha256:%'").all();
    for (const u of plain) {
        getDb().prepare('UPDATE users SET recovery_key = ? WHERE id = ?').run(hashRecoveryKey(u.recovery_key), u.id);
    }
    if (plain.length) console.log(`🔐 ${plain.length} Wiederherstellungs-Schlüssel verschlüsselt gespeichert.`);

    // Roles & permissions (v1.32): one owner who always keeps every right. Existing users keep the role
    // "admin" (full rights), so nothing changes for them; the "admin" user (or the oldest one) becomes owner.
    const hasOwner = getDb().prepare("SELECT 1 FROM users WHERE role = 'owner' LIMIT 1").get();
    if (!hasOwner) {
        const first = getUser('admin') || getDb().prepare('SELECT * FROM users ORDER BY created_at, id LIMIT 1').get();
        if (first) {
            getDb().prepare("UPDATE users SET role = 'owner' WHERE id = ?").run(first.id);
            console.log(`👑 Benutzer "${first.username}" ist jetzt Inhaber (alle Rechte).`);
        }
    }
}

// Migrate from users.json if it exists
function migrateUsersJson() {
    const usersFile = path.join(__dirname, 'users.json');
    if (fs.existsSync(usersFile)) {
        try {
            const users = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
            for (const [username, userData] of Object.entries(users)) {
                const existing = getUser(username);
                if (!existing) {
                    createUser(username, userData.password, userData.role || 'admin');
                    console.log(`📦 Migriert: Benutzer "${username}" aus users.json`);
                }
            }
            fs.renameSync(usersFile, usersFile + '.bak');
            console.log('✅ users.json → users.json.bak (Migration abgeschlossen)');
        } catch (e) {
            console.error('⚠️ Migration von users.json fehlgeschlagen:', e.message);
        }
    }
}

// =======================
// Settings
// =======================
function getSetting(key) {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return null;
    try { return JSON.parse(row.value); } catch { return row.value; }
}

function setSetting(key, value) {
    const val = typeof value === 'string' ? value : JSON.stringify(value);
    return getDb().prepare(
        'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)'
    ).run(key, val);
}

function getAllSettings() {
    const rows = getDb().prepare('SELECT key, value FROM settings').all();
    const result = {};
    for (const row of rows) {
        try { result[row.key] = JSON.parse(row.value); } catch { result[row.key] = row.value; }
    }
    return result;
}

function setAllSettings(settings) {
    const stmt = getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    const transaction = getDb().transaction((items) => {
        for (const [key, value] of Object.entries(items)) {
            const val = typeof value === 'string' ? value : JSON.stringify(value);
            stmt.run(key, val);
        }
    });
    transaction(settings);
}

// =======================
// Guests
// =======================
function getAllGuests(search = '') {
    if (search) {
        const q = `%${search}%`;
        return getDb().prepare(
            `SELECT g.*, COUNT(i.id) as invoice_count 
             FROM guests g LEFT JOIN invoices i ON i.guest_id = g.id 
             WHERE g.name LIKE ? OR g.email LIKE ? OR g.phone LIKE ?
             GROUP BY g.id ORDER BY g.updated_at DESC`
        ).all(q, q, q);
    }
    return getDb().prepare(
        `SELECT g.*, COUNT(i.id) as invoice_count 
         FROM guests g LEFT JOIN invoices i ON i.guest_id = g.id 
         GROUP BY g.id ORDER BY g.updated_at DESC`
    ).all();
}

function getGuestById(id) {
    return getDb().prepare('SELECT * FROM guests WHERE id = ?').get(id);
}

function createGuest(data) {
    const result = getDb().prepare(
        `INSERT INTO guests (name, email, address, phone, notes) 
         VALUES (?, ?, ?, ?, ?)`
    ).run(data.name, data.email || null, data.address || null, data.phone || null, data.notes || null);
    return { id: result.lastInsertRowid, ...data };
}

function updateGuest(id, data) {
    return getDb().prepare(
        `UPDATE guests SET name = ?, email = ?, address = ?, phone = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
    ).run(data.name, data.email || null, data.address || null, data.phone || null, data.notes || null, id);
}

function deleteGuest(id) {
    const db = getDb();
    return db.transaction(() => {
        // Manual bookings (Telegram PIN flow) belong to the guest only; calendar bookings stay
        // because they still exist at Booking.com/Airbnb and only lose the name (ON DELETE SET NULL).
        db.prepare("DELETE FROM bookings WHERE guest_id = ? AND uid LIKE 'manual-%'").run(id);
        return db.prepare('DELETE FROM guests WHERE id = ?').run(id);
    })();
}

function guestNameWords(n) {
    return String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9ß ]+/g, ' ').split(/\s+/).filter(w => w.length > 1);
}

/** Same person as far as the names tell (same name or same last name); an empty name never counts as different. */
function sameGuestName(a, b) {
    const x = guestNameWords(a), y = guestNameWords(b);
    if (!x.length || !y.length) return true;
    return x.join(' ') === y.join(' ') || x[x.length - 1] === y[y.length - 1];
}

function findOrCreateGuest(name, email, address) {
    // E-mail first, but only together with a matching name (shared or reused addresses must not
    // merge two people), then the exact name
    let guest = null;
    if (email) {
        const byMail = getDb().prepare('SELECT * FROM guests WHERE lower(email) = lower(?) ORDER BY updated_at DESC').all(email);
        guest = byMail.find(g => !name || sameGuestName(g.name, name)) || null;
    }
    if (!guest && name) {
        guest = getDb().prepare('SELECT * FROM guests WHERE name = ?').get(name);
    }
    if (guest) {
        // A match by name or e-mail is no proof that this is the same stay: only fill a missing address,
        // never overwrite one. (Overwriting is how the previous guest's address used to spread.)
        // Deliberate changes go through address-check.bindInvoiceGuest (invoice tied to its booking/guest).
        if (address && !String(guest.address || '').trim()) {
            updateGuest(guest.id, { ...guest, address });
            guest = { ...guest, address };
        }
        return guest;
    }
    // Create new guest
    return createGuest({ name, email, address });
}

// =======================
// Invoices
// =======================
function getAllInvoices(search = '') {
    if (search) {
        const q = `%${search}%`;
        return getDb().prepare(
            `SELECT i.*, g.name as guest_display_name 
             FROM invoices i LEFT JOIN guests g ON i.guest_id = g.id 
             WHERE i.invoice_number LIKE ? OR i.guest_name LIKE ? OR g.name LIKE ?
             ORDER BY i.created_at DESC`
        ).all(q, q, q);
    }
    return getDb().prepare(
        `SELECT i.*, g.name as guest_display_name 
         FROM invoices i LEFT JOIN guests g ON i.guest_id = g.id 
         ORDER BY i.created_at DESC`
    ).all();
}

function getInvoicesByGuestId(guestId) {
    return getDb().prepare(
        `SELECT * FROM invoices WHERE guest_id = ? ORDER BY created_at DESC`
    ).all(guestId);
}

function getOpenInvoices() {
    return getDb().prepare(`
        SELECT i.*, g.name as guest_display_name
        FROM invoices i
        INNER JOIN guests g ON i.guest_id = g.id
        WHERE i.is_paid = 0 AND i.guest_id IS NOT NULL
        ORDER BY i.invoice_date DESC
    `).all();
}

// Invoice numbers are unique: the column has a UNIQUE index, and every save checks the number first so that a new
// invoice never silently overwrites another one with the same number (compared trimmed and case-insensitive).
function normInvoiceNumber(n) {
    return String(n == null ? '' : n).trim();
}

/** The invoice that already carries this number (other than exceptId), or null. */
function findInvoiceByNumber(number, exceptId = null) {
    const n = normInvoiceNumber(number);
    if (!n) return null;
    return getDb().prepare(
        'SELECT id, invoice_number, guest_name, invoice_date, arrival, departure, data FROM invoices WHERE TRIM(invoice_number) = ? COLLATE NOCASE AND id IS NOT ? LIMIT 1'
    ).get(n, exceptId == null ? null : Number(exceptId)) || null;
}

/** Next free number of the current year (YYYY-NNN), counted numerically, so 2026-1000 follows 2026-999. */
function getNextInvoiceNumber() {
    const year = String(new Date().getFullYear());
    const rows = getDb().prepare('SELECT invoice_number FROM invoices WHERE invoice_number LIKE ?').all(`${year}-%`);
    let max = 0;
    for (const r of rows) {
        const m = /^(\d{4})-(\d+)$/.exec(normInvoiceNumber(r.invoice_number));
        if (m && m[1] === year) max = Math.max(max, parseInt(m[2], 10));
    }
    let nr = max + 1, candidate;
    do { candidate = `${year}-${String(nr++).padStart(3, '0')}`; } while (findInvoiceByNumber(candidate));
    return candidate;
}

class InvoiceNumberTakenError extends Error {
    constructor(number, clash) {
        super(`Rechnungsnummer ${number} ist schon vergeben`);
        this.code = 'INVOICE_NUMBER_TAKEN';
        this.number = number;
        this.clash = clash;
    }
}

/**
 * Save an invoice.
 * opts.id         update exactly this invoice (its number may change, but only to a free one)
 * opts.upsert     update the invoice with the same number (legacy import only)
 * opts.autoNumber new invoice from Telegram/WhatsApp/guest: a number already taken is replaced by the next free one
 *                 (data.rNummer is updated, so the PDF shows the saved number)
 * Otherwise a new invoice is created; a number already taken throws InvoiceNumberTakenError.
 */
function saveInvoice(data, opts = {}) {
    // Find or create guest
    let guestId = data.guest_id || null;
    const guestName = data.gName || data.guest_name || '';

    if (!guestId && guestName) {
        const guest = findOrCreateGuest(guestName, data.gEmail || null, data.gAdresse || null);
        guestId = guest.id;
    }

    return getDb().transaction(() => {
        let number = normInvoiceNumber(data.rNummer || data.invoice_number);
        if (!number && opts.autoNumber) number = getNextInvoiceNumber();
        if (!number) throw new Error('Rechnungsnummer ist erforderlich');

        let target = null;
        if (opts.id) target = getDb().prepare('SELECT id FROM invoices WHERE id = ?').get(Number(opts.id)) || null;
        else if (opts.upsert) target = findInvoiceByNumber(number);

        const clash = findInvoiceByNumber(number, target ? target.id : null);
        if (clash) {
            if (!opts.autoNumber) throw new InvoiceNumberTakenError(number, clash);
            number = getNextInvoiceNumber();
        }
        if (data.rNummer !== undefined || !data.invoice_number) data.rNummer = number;
        if (data.invoice_number !== undefined) data.invoice_number = number;

        const jsonData = JSON.stringify(data);
        const values = [
            guestId, guestName, data.rDatum || data.invoice_date || null,
            data.aAnreise || data.arrival || null, data.aAbreise || data.departure || null,
            data.totalAmount || data.total_amount || 0,
            data.zBezahlt || data.is_paid ? 1 : 0,
            data.zMethode || data.payment_method || null,
            data.zDatum || data.payment_date || null,
            jsonData
        ];

        if (target) {
            getDb().prepare(
                `UPDATE invoices SET invoice_number = ?, guest_id = ?, guest_name = ?, invoice_date = ?, arrival = ?, departure = ?,
                 total_amount = ?, is_paid = ?, payment_method = ?, payment_date = ?, data = ?
                 WHERE id = ?`
            ).run(number, ...values, target.id);
            return { id: target.id, updated: true, number };
        }
        const result = getDb().prepare(
            `INSERT INTO invoices (invoice_number, guest_id, guest_name, invoice_date, arrival, departure,
             total_amount, is_paid, payment_method, payment_date, data)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(number, ...values);
        return { id: result.lastInsertRowid, updated: false, number };
    })();
}

function deleteInvoice(id) {
    return getDb().prepare('DELETE FROM invoices WHERE id = ?').run(id);
}

// =======================
// Branding
// =======================
function getBranding() {
    const result = getDb().prepare('SELECT * FROM branding WHERE id = 1').get();
    if (result) {
        // Parse template_config JSON
        if (result.template_config) {
            try {
                result.template_config = JSON.parse(result.template_config);
            } catch (e) {
                result.template_config = {};
            }
        } else {
            result.template_config = {};
        }
        return result;
    }
    return { logo_base64: null, primary_color: '#6366f1', template_config: {} };
}

function saveBranding(data) {
    const existing = getDb().prepare('SELECT id FROM branding WHERE id = 1').get();
    const templateConfigJson = typeof data.template_config === 'string'
        ? data.template_config
        : JSON.stringify(data.template_config || {});

    if (existing) {
        return getDb().prepare(
            'UPDATE branding SET logo_base64 = ?, primary_color = ?, template_config = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1'
        ).run(data.logo_base64 || null, data.primary_color || '#6366f1', templateConfigJson);
    } else {
        return getDb().prepare(
            'INSERT INTO branding (id, logo_base64, primary_color, template_config) VALUES (1, ?, ?, ?)'
        ).run(data.logo_base64 || null, data.primary_color || '#6366f1', templateConfigJson);
    }
}

// =======================
// Expenses
// =======================
function getAllExpenses() {
    return getDb().prepare('SELECT * FROM expenses ORDER BY date DESC, created_at DESC').all();
}

function createExpense(data) {
    const result = getDb().prepare(
        `INSERT INTO expenses (date, amount, category, description, source, paperless_id) 
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(data.date, data.amount, data.category || null, data.description || null, data.source || 'local', data.paperless_id || null);
    return { id: result.lastInsertRowid, ...data };
}

function deleteExpense(id) {
    return getDb().prepare('DELETE FROM expenses WHERE id = ?').run(id);
}

function getExpenseByPaperlessId(paperlessId) {
    return getDb().prepare('SELECT * FROM expenses WHERE paperless_id = ?').get(paperlessId);
}

// =======================
// Statistics
// =======================
function getStats() {
    const db = getDb();

    // Revenue by month (last 12 months)
    const revenueByMonth = db.prepare(`
        SELECT strftime('%Y-%m', invoice_date) as month, SUM(total_amount) as total
        FROM invoices
        WHERE invoice_date >= date('now', '-12 months') AND guest_id IS NOT NULL
        GROUP BY month
        ORDER BY month ASC
    `).all();

    // Expenses by month (last 12 months)
    const expensesByMonth = db.prepare(`
        SELECT strftime('%Y-%m', date) as month, SUM(amount) as total
        FROM expenses
        WHERE date >= date('now', '-12 months')
        GROUP BY month
        ORDER BY month ASC
    `).all();

    // Key metrics
    const totals = db.prepare(`
        SELECT 
            (SELECT SUM(total_amount) FROM invoices WHERE guest_id IS NOT NULL) as total_revenue,
            (SELECT SUM(amount) FROM expenses) as total_expenses,
            (SELECT COUNT(*) FROM invoices WHERE guest_id IS NOT NULL) as invoice_count,
            (SELECT COUNT(*) FROM guests) as guest_count
    `).get();

    // Top guests by revenue — only guests that still exist
    const topGuests = db.prepare(`
        SELECT i.guest_name, SUM(i.total_amount) as total, COUNT(*) as count
        FROM invoices i
        INNER JOIN guests g ON g.id = i.guest_id
        WHERE i.guest_name IS NOT NULL AND i.guest_name != ''
        GROUP BY i.guest_id
        ORDER BY total DESC
        LIMIT 5
    `).all();

    return {
        revenueByMonth,
        expensesByMonth,
        totals,
        topGuests
    };
}

// =======================
// Estate Management
// =======================

// Estate Mileage
function getAllEstateMileage() {
    return getDb().prepare('SELECT * FROM estate_mileage ORDER BY date DESC, created_at DESC').all();
}

function createEstateMileage(data) {
    const total = data.distance_km * (data.rate_per_km || 0.30);
    const result = getDb().prepare(
        `INSERT INTO estate_mileage (date, from_location, to_location, purpose, distance_km, rate_per_km, total_amount, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(data.date, data.from_location, data.to_location, data.purpose, data.distance_km, data.rate_per_km || 0.30, total, data.notes || null);
    return { id: result.lastInsertRowid, ...data, total_amount: total };
}

function deleteEstateMileage(id) {
    return getDb().prepare('DELETE FROM estate_mileage WHERE id = ?').run(id);
}

// Estate Expenses
function getAllEstateExpenses() {
    return getDb().prepare('SELECT * FROM estate_expenses ORDER BY date DESC, created_at DESC').all();
}

function createEstateExpense(data) {
    const result = getDb().prepare(
        `INSERT INTO estate_expenses (date, category, description, amount, receipt_file, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(data.date, data.category, data.description, data.amount, data.receipt_file || null, data.notes || null);
    return { id: result.lastInsertRowid, ...data };
}

function deleteEstateExpense(id) {
    return getDb().prepare('DELETE FROM estate_expenses WHERE id = ?').run(id);
}

// Estate Invoices
function getAllEstateInvoices() {
    return getDb().prepare('SELECT * FROM estate_invoices ORDER BY date DESC, created_at DESC').all();
}

function createEstateInvoice(data) {
    const result = getDb().prepare(
        `INSERT INTO estate_invoices (date, vendor, invoice_number, description, amount, file_path, category, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(data.date, data.vendor, data.invoice_number || null, data.description, data.amount, data.file_path || null, data.category || null, data.notes || null);
    return { id: result.lastInsertRowid, ...data };
}

function deleteEstateInvoice(id) {
    return getDb().prepare('DELETE FROM estate_invoices WHERE id = ?').run(id);
}

// Statistics für PDF-Abrechnung
function getEstateStats() {
    const db = getDb();

    const mileageTotal = db.prepare('SELECT SUM(total_amount) as total FROM estate_mileage').get();
    const expensesTotal = db.prepare('SELECT SUM(amount) as total FROM estate_expenses').get();
    const invoicesTotal = db.prepare('SELECT SUM(amount) as total FROM estate_invoices').get();

    const mileageByMonth = db.prepare(`
        SELECT strftime('%Y-%m', date) as month, SUM(total_amount) as total, COUNT(*) as count
        FROM estate_mileage
        GROUP BY month
        ORDER BY month DESC
    `).all();

    const expensesByCategory = db.prepare(`
        SELECT category, SUM(amount) as total, COUNT(*) as count
        FROM estate_expenses
        GROUP BY category
        ORDER BY total DESC
    `).all();

    return {
        totals: {
            mileage: mileageTotal.total || 0,
            expenses: expensesTotal.total || 0,
            invoices: invoicesTotal.total || 0,
            grand_total: (mileageTotal.total || 0) + (expensesTotal.total || 0) + (invoicesTotal.total || 0)
        },
        mileageByMonth,
        expensesByCategory
    };
}

// Estate Invoice helpers for Paperless
function getEstateInvoiceByPaperlessId(paperlessId) {
    return getDb().prepare('SELECT * FROM estate_invoices WHERE paperless_id = ?').get(paperlessId);
}

// Update functions for edit feature
function updateEstateMileage(id, data) {
    const total = data.distance_km * (data.rate_per_km || 0.30);
    return getDb().prepare(
        `UPDATE estate_mileage
         SET date = ?, from_location = ?, to_location = ?, purpose = ?, distance_km = ?, rate_per_km = ?, total_amount = ?, notes = ?
         WHERE id = ?`
    ).run(data.date, data.from_location, data.to_location, data.purpose, data.distance_km, data.rate_per_km || 0.30, total, data.notes || null, id);
}

function updateEstateExpense(id, data) {
    return getDb().prepare(
        `UPDATE estate_expenses
         SET date = ?, category = ?, description = ?, amount = ?, receipt_file = ?, notes = ?
         WHERE id = ?`
    ).run(data.date, data.category, data.description, data.amount, data.receipt_file || null, data.notes || null, id);
}

function updateEstateInvoice(id, data) {
    return getDb().prepare(
        `UPDATE estate_invoices
         SET date = ?, vendor = ?, invoice_number = ?, description = ?, amount = ?, file_path = ?, category = ?, notes = ?
         WHERE id = ?`
    ).run(data.date, data.vendor, data.invoice_number || null, data.description, data.amount, data.file_path || null, data.category || null, data.notes || null, id);
}

// =======================
// Bookings & Notifications
// =======================
function getBookingByUid(uid) {
    const db = getDb();
    return db.prepare('SELECT * FROM bookings WHERE uid = ?').get(uid);
}

// Replaces all closed periods of one feed (called after each successful sync of that feed)
function replaceCalendarBlocks(source, blocks) {
    const db = getDb();
    const ins = db.prepare('INSERT INTO calendar_blocks (source, checkin, checkout) VALUES (?, ?, ?)');
    db.transaction(() => {
        db.prepare('DELETE FROM calendar_blocks WHERE source = ?').run(source);
        for (const b of blocks) ins.run(source, b.checkin, b.checkout);
    })();
}

function upsertBooking(data) {
    const db = getDb();
    const existing = db.prepare('SELECT id FROM bookings WHERE uid = ?').get(data.uid);
    if (existing) {
        // Seen in the feed again -> reset the "missing" counter used for cancellation detection
        db.prepare('UPDATE bookings SET summary = ?, checkin = ?, checkout = ?, description = ?, missing_count = 0, source = COALESCE(?, source) WHERE uid = ?')
            .run(data.summary, data.checkin, data.checkout, data.description, data.source || null, data.uid);
        return { updated: true, id: existing.id };
    } else {
        const result = db.prepare('INSERT INTO bookings (uid, summary, checkin, checkout, description, source) VALUES (?, ?, ?, ?, ?, ?)')
            .run(data.uid, data.summary, data.checkin, data.checkout, data.description, data.source || null);
        return { inserted: true, id: result.lastInsertRowid };
    }
}

function getUpcomingBookings(daysAhead = 2) {
    const db = getDb();
    return db.prepare(`
        SELECT * FROM bookings
        WHERE checkin BETWEEN date('now') AND date('now', '+' || ? || ' days')
          AND reminder_sent = 0
        ORDER BY checkin ASC
    `).all(daysAhead);
}

function markReminderSent(id) {
    const db = getDb();
    db.prepare('UPDATE bookings SET reminder_sent = 1 WHERE id = ?').run(id);
}

function logNotification(type, message, status = 'sent') {
    const db = getDb();
    db.prepare('INSERT INTO notification_log (type, message, status) VALUES (?, ?, ?)').run(type, message, status);
}

function getRecentNotifications(limit = 20) {
    const db = getDb();
    return db.prepare('SELECT * FROM notification_log ORDER BY created_at DESC LIMIT ?').all(limit);
}

// =======================
// Bulk Migration (from localStorage)
// =======================
function migrateFromLocalStorage(data) {
    const results = { settings: 0, invoices: 0, guests: 0 };

    getDb().transaction(() => {
        // Settings
        const settingsKeys = ['vermieter', 'bank', 'paperless', 'smtp', 'nuki', 'booking_ical', 'rechnungsnr'];
        for (const key of settingsKeys) {
            if (data[key] !== undefined && data[key] !== null) {
                setSetting(key, data[key]);
                results.settings++;
            }
        }

        // Archive → invoices
        if (Array.isArray(data.archive)) {
            for (const inv of data.archive) {
                try {
                    // Only adds: an invoice number that exists already is skipped, never overwritten (GoBD)
                    saveInvoice(inv);
                    results.invoices++;
                } catch (e) {
                    console.warn(`⚠️ Migration: Rechnung ${inv.rNummer} übersprungen:`, e.message);
                }
            }
        }
    })();

    return results;
}

function getBookingsByGuestId(guestId) {
    return getDb().prepare(
        'SELECT * FROM bookings WHERE guest_id = ? ORDER BY checkin DESC'
    ).all(guestId);
}

function updateBookingNukiData(id, pin, authId) {
    return getDb().prepare('UPDATE bookings SET nuki_pin = ?, nuki_auth_id = ? WHERE id = ?').run(pin, authId, id);
}

function getExpiredNukiAuths() {
    // Yesterday's date
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const dateStr = yesterday.toISOString().split('T')[0];

    return getDb().prepare(`
        SELECT id, nuki_auth_id, nuki_pin
        FROM bookings
        WHERE checkout <= ? AND nuki_pin IS NOT NULL AND nuki_pin != ''
    `).all(dateStr);
}

function clearNukiAuth(id) {
    return getDb().prepare('UPDATE bookings SET nuki_auth_id = NULL WHERE id = ?').run(id);
}

function findBookingForStay(guestName, arrival, departure) {
    // Helper to link manual invoices to iCal bookings
    // Matches the calendar summary/description OR the guest linked to the booking
    // (calendars without guest names get their name assigned later via the bot)
    return getDb().prepare(`
        SELECT b.* FROM bookings b
        LEFT JOIN guests g ON g.id = b.guest_id
        WHERE (b.summary LIKE ? OR b.description LIKE ? OR g.name = ?)
        AND b.checkin = ? AND b.checkout = ?
        LIMIT 1
    `).get(`%${guestName}%`, `%${guestName}%`, guestName, arrival, departure);
}

function createManualBooking(guestId, guestName, arrival, departure, pin, authId) {
    // Creates a synthetic booking row for manually generated Nuki PINs (Telegram PIN-only flow)
    const uid = `manual-${guestId}-${arrival}-${departure}-${Date.now()}`;
    const result = getDb().prepare(
        `INSERT INTO bookings (uid, summary, checkin, checkout, guest_id, nuki_pin, nuki_auth_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(uid, `Gast: ${guestName}`, arrival, departure, guestId, pin, authId);
    return { id: result.lastInsertRowid };
}

// =======================
// Telegram Helper
// =======================
function getPendingTelegramRequests() {
    const db = getDb();
    return db.prepare("SELECT * FROM telegram_requests WHERE status = 'pending' ORDER BY created_at DESC").all();
}

function getTelegramRequestHistory() {
    const db = getDb();
    return db.prepare("SELECT * FROM telegram_requests WHERE status != 'pending' ORDER BY updated_at DESC LIMIT 50").all();
}

function addPendingTelegramRequest(chatId, name, username) {
    const db = getDb();
    const strId = String(chatId);

    const existing = db.prepare('SELECT * FROM telegram_requests WHERE chat_id = ?').get(strId);

    if (!existing) {
        // New registration
        db.prepare('INSERT INTO telegram_requests (chat_id, name, username) VALUES (?, ?, ?)')
            .run(strId, name, username);
    } else if (existing.status === 'denied') {
        // Previously denied — reset to pending so admin can decide again
        db.prepare("UPDATE telegram_requests SET status = 'pending', name = ?, username = ?, updated_at = CURRENT_TIMESTAMP WHERE chat_id = ?")
            .run(name, username, strId);
    }
    // If 'pending' or 'approved' → do nothing (already handled)
    return true;
}

function approveTelegramRequest(id) {
    const db = getDb();
    const req = db.prepare('SELECT * FROM telegram_requests WHERE id = ?').get(id);
    if (!req) return false;

    // Add to allowed IDs
    // getAllSettings() already parses JSON, so tg_ids may already be an array
    const settings = getAllSettings();
    let ids = [];
    const rawIds = settings.tg_ids;
    if (Array.isArray(rawIds)) {
        ids = rawIds.map(String);
    } else if (typeof rawIds === 'string' && rawIds.trim()) {
        try { ids = JSON.parse(rawIds); } catch (e) { ids = []; }
    }

    if (!ids.includes(req.chat_id)) {
        ids.push(req.chat_id);
    }

    setSetting('tg_ids', JSON.stringify(ids));

    // Keep record, just mark as approved
    db.prepare("UPDATE telegram_requests SET status = 'approved', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    return true;
}

function denyTelegramRequest(id) {
    const db = getDb();
    db.prepare("UPDATE telegram_requests SET status = 'denied', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    return true;
}

function deleteTelegramRequest(id) {
    const db = getDb();
    db.prepare('DELETE FROM telegram_requests WHERE id = ?').run(id);
    return true;
}

function revokeTelegramAccess(chatId) {
    const db = getDb();
    const strId = String(chatId);

    // Remove from tg_ids setting
    const settings = getAllSettings();
    const rawIds = settings.tg_ids;
    let ids = Array.isArray(rawIds) ? rawIds.map(String) : [];
    if (!Array.isArray(rawIds)) {
        try { ids = JSON.parse(rawIds || '[]').map(String); } catch (e) { ids = []; }
    }
    ids = ids.filter(id => id !== strId);
    setSetting('tg_ids', JSON.stringify(ids));

    // Mark request record as denied/revoked
    db.prepare("UPDATE telegram_requests SET status = 'denied', updated_at = CURRENT_TIMESTAMP WHERE chat_id = ?").run(strId);

    // Clear telegram_id on user record (if linked)
    db.prepare("UPDATE users SET telegram_id = '' WHERE telegram_id = ?").run(strId);

    return true;
}

// =======================
// Init & Export
// =======================
function init() {
    getDb();
    migrateUsersJson();
    initDefaultUser();
    console.log(`📁 Datenbank: ${DB_PATH}`);
}

function close() {
    if (db) {
        db.close();
        db = null;
    }
}

module.exports = {
    init,
    close,
    getDb,
    // Users
    getUser,
    getUserById,
    setUserTheme,
    getAllUsers,
    getUserByPhone,
    deleteUserSessions,
    getUserByTelegramId,
    createUser,
    updateUserPassword,
    updateUser,
    deleteUser,
    verifyRecoveryKey,
    resetRecoveryKey,
    // Settings
    getSetting,
    setSetting,
    getAllSettings,
    setAllSettings,
    // Guests
    getAllGuests,
    getGuestById,
    createGuest,
    updateGuest,
    deleteGuest,
    findOrCreateGuest,
    // Invoices
    getAllInvoices,
    getInvoicesByGuestId,
    getOpenInvoices,
    getNextInvoiceNumber,
    findInvoiceByNumber,
    InvoiceNumberTakenError,
    saveInvoice,
    deleteInvoice,
    // Branding
    getBranding,
    saveBranding,
    // Expenses
    getAllExpenses,
    createExpense,
    deleteExpense,
    getExpenseByPaperlessId,
    // Stats
    getStats,
    // Bookings & Notifications
    getBookingByUid,
    upsertBooking,
    replaceCalendarBlocks,
    getUpcomingBookings,
    markReminderSent,
    logNotification,
    getRecentNotifications,
    getBookingsByGuestId,
    updateBookingNukiData,
    getExpiredNukiAuths,
    clearNukiAuth,
    findBookingForStay,
    createManualBooking,
    isTelegramIdAuthorized,
    // TG Registration
    getPendingTelegramRequests,
    getTelegramRequestHistory,
    addPendingTelegramRequest,
    approveTelegramRequest,
    denyTelegramRequest,
    deleteTelegramRequest,
    revokeTelegramAccess,
    // Migration
    migrateFromLocalStorage,
    // Estate Management
    getAllEstateMileage,
    createEstateMileage,
    updateEstateMileage,
    deleteEstateMileage,
    getAllEstateExpenses,
    createEstateExpense,
    updateEstateExpense,
    deleteEstateExpense,
    getAllEstateInvoices,
    createEstateInvoice,
    updateEstateInvoice,
    deleteEstateInvoice,
    getEstateStats,
    getEstateInvoiceByPaperlessId
};
