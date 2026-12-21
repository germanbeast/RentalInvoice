/* ===========================
   Ferienwohnung Rechnung – App Logic
   =========================== */

(function () {
    'use strict';

    // =======================
    // DOM References
    // =======================
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => document.querySelectorAll(sel);

    const form = $('#invoice-form');
    const positionsBody = $('#positions-body');
    const invPositionsBody = $('#inv-positions-body');

    // Buttons
    const btnAddPos = $('#btn-add-position');
    const btnPrint = $('#btn-print');
    const btnSaveInvoice = $('#btn-save-invoice');
    const btnPaperless = $('#btn-paperless');
    const btnReset = $('#btn-reset');
    const btnSaveVermieter = $('#btn-save-vermieter');
    const btnSaveBank = $('#btn-save-bank');
    const btnSettings = $('#btn-settings');
    const btnCloseSettings = $('#btn-close-settings');
    const btnSaveSettings = $('#btn-save-settings');
    const btnTestConnection = $('#btn-paperless-test');
    const btnAddTgId = $('#btn-add-tg-id');
    const btnAddWaPhone = $('#btn-add-wa-phone');
    const btnNukiPin = $('#btn-nuki-pin');
    const btnEmail = $('#btn-email');
    const btnLogout = $('#btn-logout');
    const btnUpdate = $('#btn-update-check');
    const btnSyncPaperless = $('#btn-sync-paperless');

    // Navigation Items
    const navDashboard = $('#nav-dashboard');
    const navInvoice = $('#nav-invoice');
    const navGuests = $('#nav-guests');
    const navExpenses = $('#nav-expenses');
    const navEstate = $('#nav-estate');
    const navWelcome = $('#nav-welcome');

    // View Panes
    const viewDashboard = $('#view-dashboard');
    const viewInvoiceForm = $('#view-invoice-form');
    const viewExpenses = $('#view-expenses');
    const viewEstate = $('#view-estate');
    const viewBookings = $('#view-bookings');
    const navBookings = $('#nav-bookings');
    const viewWebsite = $('#view-website');
    const navWebsite = $('#nav-website');
    const viewCalendar = $('#view-calendar');
    const navCalendar = $('#nav-calendar');
    const viewOccupancy = $('#view-occupancy');
    const navOccupancy = $('#nav-occupancy');
    const viewFinance = $('#view-finance');
    const navFinance = $('#nav-finance');

    const modalSettings = $('#modal-settings');
    const toastContainer = $('#toast-container');
    const appWrapper = $('#app-wrapper');
    const loginScreen = $('#login-screen');
    const loginForm = $('#login-form');
    const updateOverlay = $('#update-overlay');
    const updateStatusText = $('#update-status-text');

    const STORAGE_KEYS = {
        vermieter: 'fw-rechnung-vermieter',
        bank: 'fw-rechnung-bank',
        rechnungsnr: 'fw-rechnung-nr',
        paperless: 'fw-rechnung-paperless',
        draft: 'fw-rechnung-draft',
        archive: 'fw-rechnung-archive',
        nuki: 'fw-rechnung-nuki',
        smtp: 'fw-rechnung-smtp',
        booking_ical: 'fw-rechnung-booking-ical'
    };

    function saveBookingSettings() {
        // Now saved as part of saveAllSettings()
    }

    function loadBookingSettings() {
        // Now loaded as part of loadAllSettings()
    }

    // =======================
    // Rechte des angemeldeten Benutzers (der Server prüft jeden Zugriff, hier wird nur die Oberfläche angepasst)
    // =======================
    let ME = { role: null, permissions: {} };
    const LEVELS_UI = { none: 0, view: 1, edit: 2 };
    function canDo(area, level = 'view') {
        return (LEVELS_UI[(ME.permissions || {})[area]] || 0) >= LEVELS_UI[level];
    }

    // A refused change (403) shows the server's reason instead of failing silently.
    // API calls never come from a cache (cache: 'no-store'), an ended login (401) brings back the login page,
    // and a lost connection (e.g. the Cloudflare login in front of the admin expired) says so once.
    const nativeFetch = window.fetch.bind(window);
    const isApiUrl = (input) => {
        try {
            const u = new URL(typeof input === 'string' ? input : (input && input.url) || '', location.href);
            return u.origin === location.origin && u.pathname.startsWith('/api/');
        } catch (e) { return false; }
    };
    let connectionWarned = 0;
    window.fetch = async (input, init) => {
        const api = isApiUrl(input);
        if (api && !(init && init.cache)) init = Object.assign({}, init, { cache: 'no-store' });
        let res;
        try {
            res = await nativeFetch(input, init);
        } catch (err) {
            if (api && appWrapper && appWrapper.classList.contains('authenticated') && Date.now() - connectionWarned > 30000) {
                connectionWarned = Date.now();
                showToast('Keine Verbindung zum Server. Ist die Anmeldung bei Cloudflare abgelaufen? Bitte die Seite neu laden.', 'error', 8000);
            }
            throw err;
        }
        const method = String((init && init.method) || 'GET').toUpperCase();
        if (res.status === 403 && method !== 'GET') {
            res.clone().json().then(d => { if (d && d.permission) showToast(d.error || 'Keine Berechtigung', 'error'); }).catch(() => { });
        }
        if (api && res.status === 401 && appWrapper && appWrapper.classList.contains('authenticated')) {
            const path = new URL(res.url || location.href).pathname;
            if (!path.startsWith('/api/login')) sessionEnded();
        }
        return res;
    };

    let sessionEndedShown = false;
    function sessionEnded() {
        if (sessionEndedShown) return;
        sessionEndedShown = true;
        showToast('Deine Anmeldung ist abgelaufen. Bitte neu anmelden.', 'error', 6000);
        // A fresh page start: no half-loaded data of the old session stays on screen
        setTimeout(() => location.reload(), 1500);
    }

    /** Reads a JSON answer; an HTML page (Cloudflare login, proxy error) becomes a readable error. */
    async function readJson(res) {
        const type = res.headers.get('content-type') || '';
        if (!type.includes('json')) {
            const err = new Error(res.status === 429 ? 'Zu viele Versuche. Bitte kurz warten.'
                : res.status >= 500 ? `Server-Fehler (${res.status}). Läuft die App?`
                    : 'Unerwartete Antwort vom Server. Bitte die Seite neu laden (Strg+F5).');
            err.friendly = true;
            throw err;
        }
        return res.json();
    }

    function loginError(msg) {
        const el = $('#login-error');
        if (el) {
            el.textContent = msg || '';
            el.hidden = !msg;
        }
    }

    async function refreshMe(known) {
        try {
            const d = known || await (await nativeFetch('/api/me')).json();
            if (d && d.authenticated && d.user) ME = { id: d.user.id, username: d.user.username, role: d.user.role, permissions: d.user.permissions || {} };
        } catch (e) { /* keep last */ }
        applyPermissions();
        return ME;
    }

    // Which navigation entry needs which right
    const NAV_RIGHTS = {
        'nav-dashboard': ['calendar'], 'nav-calendar': ['calendar'], 'nav-bookings': ['bookings'],
        'nav-invoice': ['invoices'], 'nav-guests': ['bookings'], 'nav-website': ['bookings', 'website'],
        'nav-occupancy': ['finance'], 'nav-finance': ['finance'], 'nav-expenses': ['finance'], 'nav-estate': ['finance'],
        'nav-chat': ['messages'], 'nav-vouchers': ['vouchers'], 'btn-guest-voucher': [['vouchers', 'edit']], 'btn-inv-voucher': [['vouchers', 'view'], ['invoices', 'edit']], 'nav-welcome': ['settings'], 'btn-settings': ['settings'], 'nav-users': ['users'],
        'btn-new-booking': [['bookings', 'edit']], 'cal-sync-btn': [['calendar', 'edit']]
    };
    const SETTINGS_PAGE_RIGHTS = { 'settings-users': 'users', 'settings-push': null, 'settings-backup': 'users' };
    const START_VIEWS = [['calendar', 'calendar'], ['bookings', 'bookings'], ['invoice', 'invoices'], ['occupancy', 'finance'], ['finance', 'finance'], ['website', 'website']];

    function applyPermissions() {
        const ok = need => need.some(n => Array.isArray(n) ? canDo(n[0], n[1]) : canDo(n));
        Object.entries(NAV_RIGHTS).forEach(([id, need]) => {
            const el = document.getElementById(id);
            if (el) el.hidden = !ok(need);
        });
        // A group (Finanzen, Konfiguration) without a visible entry disappears
        document.querySelectorAll('.nav-group').forEach(g => {
            g.hidden = !Array.from(g.querySelectorAll('.nav-group-items .sidebar-item')).some(b => !b.hidden);
        });
        // Settings pages: everything needs the settings right, except the user page and the own push device
        document.querySelectorAll('#modal-settings .nav-item[data-target]').forEach(item => {
            const t = item.dataset.target;
            const right = t in SETTINGS_PAGE_RIGHTS ? SETTINGS_PAGE_RIGHTS[t] : 'settings';
            item.hidden = right ? !canDo(right) : false;
        });
        // Section headings of the settings menu: hidden when no entry below them is left
        document.querySelectorAll('#modal-settings .nav-section').forEach(sec => {
            let el = sec.nextElementSibling, any = false;
            while (el && !el.classList.contains('nav-section')) { if (el.matches('.nav-item') && !el.hidden) any = true; el = el.nextElementSibling; }
            sec.hidden = !any;
        });
        const saveBtn = document.getElementById('btn-save-settings');
        if (saveBtn) saveBtn.hidden = !canDo('settings', 'edit');
        document.body.dataset.role = ME.role || '';
    }

    /** First view the user may open (calendar for most, otherwise the first allowed one). */
    function allowedStartView(wanted) {
        const area = { bookings: 'bookings', expenses: 'finance', invoice: 'invoices', dashboard: 'calendar', occupancy: 'finance', finance: 'finance', calendar: 'calendar', chat: 'messages', vouchers: 'vouchers' }[wanted];
        if (wanted && area && canDo(area)) return wanted;
        const first = START_VIEWS.find(([, a]) => canDo(a));
        return first ? first[0] : null;
    }

    async function checkAuth() {
        // Check if this is a TV welcome screen request (bypass auth)
        const urlParams = new URLSearchParams(window.location.search);
        const welcomeGuest = urlParams.get('welcome');

        if (welcomeGuest) {
            // Skip auth check for TV welcome screen
            return;
        }

        try {
            const response = await fetch('/api/me');
            const data = await readJson(response);
            if (data.authenticated) {
                showApp(data);
            } else {
                showLogin();
            }
        } catch (err) {
            console.error('Auth check failed:', err);
            showLogin();
            loginError(err.friendly ? err.message : 'Server nicht erreichbar. Bitte die Seite neu laden.');
        }
    }

    function showLogin() {
        // In the installed phone app staying logged in is the expected default
        const remember = $('#login-remember');
        if (remember && (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true)) remember.checked = true;
        loginScreen.style.display = 'flex';
        appWrapper.style.display = 'none';
        appWrapper.classList.remove('authenticated');
    }

    async function showApp(me) {
        await refreshMe(me && me.user && me.user.permissions ? me : null);
        loginScreen.style.display = 'none';
        appWrapper.style.display = 'flex';
        setTimeout(() => {
            appWrapper.classList.add('authenticated');
            updatePreviewScale();
            updatePreview();
        }, 10);
        init(); // Start the app
        startLiveUpdates();
        refreshSiteBadge();
        refreshChatBadge();
        loadTopbarUser();
    }

    let loginStep = 'credentials'; // 'credentials', '2fa', 'recovery'
    let currentSessionId = null;

    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = $('#login-user').value;
        const password = $('#login-pass').value;
        const code = $('#login-2fa').value;
        const recoveryKey = $('#login-recovery').value;
        const remember = $('#login-remember').checked;
        const loginBtn = $('#btn-login');

        const originalBtnText = loginBtn.innerHTML;
        loginBtn.disabled = true;
        loginError('');

        try {
            if (loginStep === 'credentials') {
                loginBtn.innerHTML = 'Anmelden...';
                const response = await fetch('/api/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, password, remember })
                });
                const data = await readJson(response);

                if (data.success) {
                    if (data.requires2fa) {
                        loginStep = '2fa';
                        currentSessionId = data.sessionId;
                        $('#group-2fa').style.display = 'block';
                        if ($('#msg-2fa') && data.message) $('#msg-2fa').textContent = data.message + '.';
                        if ($('label[for="login-2fa"]')) $('label[for="login-2fa"]').textContent = 'Login-Code';
                        $('#login-pass').parentElement.style.display = 'none';
                        $('#login-user').disabled = true;
                        loginBtn.innerHTML = 'Code verifizieren';
                        loginBtn.disabled = false;
                    } else {
                        showAuthSuccess();
                    }
                } else {
                    loginError(data.message || data.error || 'Login fehlgeschlagen');
                }
            } else if (loginStep === '2fa') {
                loginBtn.innerHTML = 'Verifiziere...';
                const vRes = await fetch('/api/login/verify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ sessionId: currentSessionId, code })
                });
                const vData = await readJson(vRes);
                if (vData.success) {
                    showAuthSuccess();
                } else {
                    loginError(vData.message || vData.error || 'Falscher Code');
                    loginBtn.disabled = false;
                    loginBtn.innerHTML = 'Code verifizieren';
                }
            } else if (loginStep === 'recovery') {
                loginBtn.innerHTML = 'Wiederherstellen...';
                const rRes = await fetch('/api/login/recover', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, recoveryKey, remember })
                });
                const rData = await readJson(rRes);
                if (rData.success) {
                    showAuthSuccess();
                } else {
                    loginError(rData.message || rData.error || 'Ungültiger Key');
                    loginBtn.disabled = false;
                    loginBtn.innerHTML = 'Account wiederherstellen';
                }
            }
        } catch (err) {
            console.error('Login error:', err);
            loginError(err.friendly ? err.message : 'Keine Verbindung zum Server. Ist die Anmeldung bei Cloudflare abgelaufen? Bitte die Seite neu laden.');
        } finally {
            if (loginBtn.disabled) {
                loginBtn.disabled = false;
                loginBtn.innerHTML = originalBtnText;
            }
        }
    });

    $('#link-show-recovery').addEventListener('click', (e) => {
        e.preventDefault();
        loginStep = 'recovery';
        $('#group-2fa').style.display = 'none';
        $('#login-pass').parentElement.style.display = 'none';
        $('#group-recovery').style.display = 'block';
        $('#btn-login').innerHTML = 'Account wiederherstellen';
        if ($('#link-show-recovery')) $('#link-show-recovery').style.display = 'none';
    });


    async function showAuthSuccess() {
        // The server said yes; check that the browser really keeps the login cookie (else every page would be empty)
        try {
            const me = await readJson(await fetch('/api/me'));
            if (!me.authenticated) {
                loginError('Anmeldung ok, aber der Browser hat das Anmelde-Cookie nicht behalten. Bitte Cookies für diese Seite erlauben und neu laden.');
                return;
            }
            showToast('Erfolgreich angemeldet!', 'success');
            showApp(me);
        } catch (e) {
            loginError(e.friendly ? e.message : 'Server nicht erreichbar. Bitte die Seite neu laden.');
            return;
        }
        // Reset login form
        loginStep = 'credentials';
        $('#group-2fa').style.display = 'none';
        $('#group-recovery').style.display = 'none';
        $('#login-pass')?.parentElement?.style.setProperty('display', 'block');
        $('#login-user').disabled = false;
        $('#login-user').value = '';
        $('#login-pass').value = '';
        $('#login-2fa').value = '';
        $('#login-recovery').value = '';
        $('#btn-login').innerHTML = 'Anmelden';
        if ($('#link-show-recovery')) $('#link-show-recovery').style.display = 'block';
    }

    // =======================
    // State
    // =======================
    let positions = [];
    let positionIdCounter = 0;
    // Which booking/guest the invoice in the form belongs to. The server takes the guest from here,
    // never from a name match, so another guest's address can't end up on (or be copied from) the invoice.
    let invoiceLink = { bookingId: null, guestId: null };
    // Database id of the invoice in the form (opened from the archive or saved once). Without it, saving creates a
    // new invoice, and the server refuses a number that another invoice already carries.
    let invoiceRecordId = null;

    // Initial Auth Check
    checkAuth();

    // =======================
    // Utility
    // =======================
    function formatCurrency(val) {
        return val.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
    }

    function formatDate(dateStr) {
        if (!dateStr) return '—';
        const d = new Date(dateStr);
        return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }

    function calcNights(anreise, abreise) {
        if (!anreise || !abreise) return 0;
        const a = new Date(anreise);
        const b = new Date(abreise);
        const diff = Math.round((b - a) / (1000 * 60 * 60 * 24));
        return Math.max(0, diff);
    }

    function showToast(message, type = 'success', duration = 3500) {
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        toastContainer.appendChild(toast);

        setTimeout(() => {
            toast.style.animation = 'slideOut 0.3s ease forwards';
            setTimeout(() => toast.remove(), 350);
        }, duration);
    }

    function nl2br(str) {
        return (str || '').replace(/\n/g, '<br>');
    }

    // =======================
    // Positions
    // =======================
    function addPosition(desc = '', qty = 1, price = 0) {
        const id = ++positionIdCounter;
        positions.push({ id, desc, qty, price });
        renderPositions();
        updatePreview();
        scheduleDraftSave();
    }

    function removePosition(id) {
        positions = positions.filter(p => p.id !== id);
        renderPositions();
        updatePreview();
        scheduleDraftSave();
    }

    function renderPositions() {
        positionsBody.innerHTML = '';

        positions.forEach((pos, idx) => {
            const tr = document.createElement('tr');
            const total = pos.qty * pos.price;

            tr.innerHTML = `
                <td>
                    <input type="text" value="${escapeHtml(pos.desc)}" data-id="${pos.id}" data-field="desc" placeholder="z.B. Übernachtung" class="pos-input">
                </td>
                <td>
                    <input type="number" value="${pos.qty}" data-id="${pos.id}" data-field="qty" min="0" step="1" class="pos-input">
                </td>
                <td>
                    <input type="number" value="${pos.price}" data-id="${pos.id}" data-field="price" step="0.01" class="pos-input">
                </td>
                <td class="pos-total">${formatCurrency(total)}</td>
                <td>
                    <button type="button" class="btn-remove-pos" data-id="${pos.id}" title="Entfernen">
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M4 4l8 8M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                    </button>
                </td>
            `;

            positionsBody.appendChild(tr);
        });
    }

    // Also escapes quotes: many values end up in attributes (title="…", href="…"), and a guest name or chat message
    // with a " would otherwise break out of the attribute and run its own code (onmouseover=…).
    function escapeHtml(str) {
        return String(str == null ? '' : str).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    }

    // Position input handlers
    positionsBody.addEventListener('input', (e) => {
        const input = e.target;
        if (!input.dataset.id) return;

        const pos = positions.find(p => p.id === parseInt(input.dataset.id));
        if (!pos) return;

        const field = input.dataset.field;
        if (field === 'desc') {
            pos.desc = input.value;
        } else if (field === 'qty') {
            pos.qty = parseFloat(input.value) || 0;
        } else if (field === 'price') {
            pos.price = parseFloat(input.value) || 0;
        }

        // Update row total
        const row = input.closest('tr');
        const totalCell = row.querySelector('.pos-total');
        if (totalCell) {
            totalCell.textContent = formatCurrency(pos.qty * pos.price);
        }

        updateSummary();
        updatePreview();
        scheduleDraftSave();
    });

    positionsBody.addEventListener('click', (e) => {
        const btn = e.target.closest('.btn-remove-pos');
        if (btn) {
            removePosition(parseInt(btn.dataset.id));
        }
    });

    btnAddPos.addEventListener('click', () => addPosition());

    // =======================
    // Calculations
    // =======================
    function getSubtotal() {
        return positions.reduce((sum, p) => sum + (p.qty * p.price), 0);
    }

    function getMwstRate() {
        if ($('#kleinunternehmer').checked) return 0;
        return parseFloat($('#mwst-satz').value) || 0;
    }

    function updateSummary() {
        const netto = getSubtotal();
        const rate = getMwstRate();
        const mwst = $('#kleinunternehmer').checked ? 0 : netto * (rate / 100);
        const total = netto + mwst;

        $('#sum-netto').textContent = formatCurrency(netto);
        $('#sum-mwst').textContent = formatCurrency(mwst);
        $('#sum-mwst-label').textContent = rate;
        $('#sum-total').textContent = formatCurrency(total);
    }

    function updateNights() {
        const anreise = $('#a-anreise').value;
        const abreise = $('#a-abreise').value;
        const nights = calcNights(anreise, abreise);
        const badge = $('#naechte-badge');
        const text = $('#naechte-text');

        if (nights > 0) {
            badge.style.display = 'inline-flex';
            text.textContent = `${nights} ${nights !== 1 ? 'Nächte' : 'Nacht'}`;
        } else {
            badge.style.display = 'none';
        }
    }

    // =======================
    // Live Preview
    // =======================
    function updatePreview() {
        console.log('🔄 Update Preview...');
        try {
            // Vermieter
            $('#inv-v-name').textContent = $('#v-name').value || 'Vermieter Name';
            $('#inv-v-adresse').innerHTML = nl2br($('#v-adresse').value || 'Adresse');
            const tel = $('#v-telefon').value;
            const email = $('#v-email').value;
            $('#inv-v-telefon').textContent = tel;
            $('#inv-v-email').textContent = email;
            const steuernr = $('#v-steuernr').value;
            $('#inv-v-steuernr').textContent = steuernr ? `St.-Nr.: ${steuernr}` : '';

            // Gast
            const guestName = $('#g-name').value || 'Gast Name';
            $('#inv-g-name').textContent = guestName;
            $('#inv-g-adresse').innerHTML = nl2br(escapeHtml($('#g-adresse').value));

            // Greeting (use template config if available)
            const lastName = guestName.split(' ').pop().toUpperCase();
            const greetingTemplate = currentTemplateConfig?.greeting || 'SEHR GEEHRTE/R';
            const greeting = `${greetingTemplate} ${lastName},`;
            $('#inv-greeting').textContent = greeting;

            // Intro text (use template config if available)
            const introTextElem = $('#inv-intro-text');
            if (introTextElem && currentTemplateConfig?.introText) {
                introTextElem.textContent = currentTemplateConfig.introText;
            }

            // Meta
            $('#inv-r-nummer').textContent = $('#r-nummer').value || '—';
            $('#inv-r-datum').textContent = formatDate($('#r-datum').value);

            // Location + Date in header
            const rDatum = $('#r-datum').value;
            const vAdresse = $('#v-adresse').value || '';
            // Extract city from address (assume last line or after postal code)
            const cityMatch = vAdresse.match(/\d{5}\s+(.+)/);
            const city = cityMatch ? cityMatch[1].split('\n')[0].trim() : '';
            $('#inv-location').textContent = city;
            $('#inv-r-datum-header').textContent = formatDate(rDatum) || '01.01.2030';

            const anreise = $('#a-anreise').value;
            const abreise = $('#a-abreise').value;
            const nights = calcNights(anreise, abreise);
            let aufenthaltText = '—';
            if (anreise && abreise) {
                aufenthaltText = `${formatDate(anreise)} – ${formatDate(abreise)} (${nights} ${nights !== 1 ? 'Nächte' : 'Nacht'})`;
            }
            $('#inv-aufenthalt').textContent = aufenthaltText;

            // Positions
            invPositionsBody.innerHTML = '';
            if (positions.length === 0) {
                invPositionsBody.innerHTML = '<tr class="inv-empty-row"><td colspan="5">Keine Positionen</td></tr>';
            } else {
                positions.forEach((pos, idx) => {
                    const total = pos.qty * pos.price;
                    const tr = document.createElement('tr');
                    tr.innerHTML = `
                    <td>${idx + 1}</td>
                    <td>${escapeHtml(pos.desc) || '—'}</td>
                    <td class="text-right">${pos.qty}</td>
                    <td class="text-right">${formatCurrency(pos.price)}</td>
                    <td class="text-right">${formatCurrency(total)}</td>
                `;
                    invPositionsBody.appendChild(tr);
                });
            }

            // Summary
            const netto = getSubtotal();
            const rate = getMwstRate();
            const isKleinunternehmer = $('#kleinunternehmer').checked;
            const mwst = isKleinunternehmer ? 0 : netto * (rate / 100);
            const total = netto + mwst;

            $('#inv-netto').textContent = formatCurrency(netto);
            $('#inv-mwst').textContent = formatCurrency(mwst);
            $('#inv-mwst-pct').textContent = rate;
            $('#inv-total').textContent = formatCurrency(total);

            // Hide/Show MWST row based on rate/Kleinunternehmer
            const mwstRow = $('#inv-mwst').closest('.inv-summary-line');
            const nettoRow = $('#inv-netto').closest('.inv-summary-line');
            const kleinunternehmerNotice = $('#inv-kleinunternehmer-notice');

            if (isKleinunternehmer) {
                if (mwstRow) mwstRow.style.display = 'none';
                if (nettoRow) nettoRow.style.display = 'none';
                if (kleinunternehmerNotice) kleinunternehmerNotice.style.display = 'block';
            } else {
                if (mwstRow) mwstRow.style.display = 'flex';
                if (nettoRow) nettoRow.style.display = 'flex';
                if (kleinunternehmerNotice) kleinunternehmerNotice.style.display = 'none';
            }

            // Payment status
            const isBezahlt = $('#z-bezahlt').checked;
            const methode = $('#z-methode').value;
            const zahlDatum = $('#z-datum').value;
            const showBank = $('#z-show-bank').checked;

            // Payment status badge in preview
            const paymentStatus = $('#inv-payment-status');
            const paidBadge = $('#inv-paid-badge');
            const paidText = $('#inv-paid-text');

            if (isBezahlt) {
                paymentStatus.style.display = 'block';
                let badgeText = `Bezahlt via ${methode}`;
                if (zahlDatum) {
                    badgeText += ` am ${formatDate(zahlDatum)}`;
                }
                paidText.textContent = badgeText;
                paidBadge.className = 'inv-paid-badge paid';
            } else {
                paymentStatus.style.display = 'block';
                paidText.textContent = 'Offen – noch nicht bezahlt';
                paidBadge.className = 'inv-paid-badge unpaid';
            }

            // Bank section visibility
            const invPayment = $('#inv-payment');
            if (showBank) {
                invPayment.style.display = 'block';
                $('#inv-b-inhaber').textContent = $('#b-inhaber').value || '–';
                $('#inv-b-iban').textContent = $('#b-iban').value || '–';
                $('#inv-b-bic').textContent = $('#b-bic').value || '–';
                $('#inv-b-bank').textContent = $('#b-bank').value || '–';
            } else {
                invPayment.style.display = 'none';
            }

            // Footer text
            const footerTextElem = $('#inv-footer-text');
            let footerText = '';

            if (isBezahlt) {
                footerText = `Betrag wurde bezahlt via ${methode}. Vielen Dank!`;
            } else if (showBank) {
                footerText = 'Bitte überweisen Sie den Betrag innerhalb von 14 Tagen auf das angegebene Konto.';
            } else {
                footerText = 'Vielen Dank für Ihren Aufenthalt!';
            }

            if (footerTextElem) footerTextElem.textContent = footerText;

            // Nuki PIN Info in Preview
            const nukiInfo = $('#inv-nuki-pin');
            const nukiPinCode = $('#nuki-pin-code').textContent;
            const nukiPinResult = $('#nuki-pin-result');

            if (nukiPinResult.style.display !== 'none' && nukiPinCode !== '——-') {
                nukiInfo.style.display = 'block';
                $('#inv-nuki-pin-code').textContent = nukiPinCode;
                $('#inv-nuki-from').textContent = formatDate($('#a-anreise').value);
                $('#inv-nuki-to').textContent = formatDate($('#a-abreise').value);
            } else {
                nukiInfo.style.display = 'none';
            }
        } catch (err) {
            console.error('❌ updatePreview failed:', err);
        }
    }

    // =======================
    // Form -> Preview Binding
    // =======================
    const formInputs = [
        'v-name', 'v-adresse', 'v-telefon', 'v-email', 'v-steuernr',
        'g-name', 'g-adresse',
        'r-nummer', 'r-datum', 'a-anreise', 'a-abreise',
        'mwst-satz', 'kleinunternehmer',
        'b-inhaber', 'b-iban', 'b-bic', 'b-bank',
        'z-methode', 'z-datum', 'z-bezahlt', 'z-show-bank'
    ];

    formInputs.forEach(id => {
        const el = $(`#${id}`);
        if (el) {
            el.addEventListener('input', () => {
                updatePreview();
                updateSummary();
                scheduleDraftSave();
                if (id === 'a-anreise' || id === 'a-abreise') {
                    updateNights();
                }
            });
        }
    });

    // =======================
    // Vermieter
    // =======================

    // =======================
    // Server-side Settings (API)
    // =======================
    async function saveAllSettings() {
        if (!canDo('settings', 'edit')) return; // the server would refuse it anyway
        // The form is only complete after the stored settings were loaded. Saving a half-filled form would
        // overwrite stored values (tokens, IDs, addresses) with empty fields.
        if (!settingsLoaded) {
            await loadAllSettings();
            if (!settingsLoaded) {
                showToast('Einstellungen konnten nicht geladen werden, darum wurde nichts gespeichert. Bitte die Seite neu laden.', 'error', 7000);
                return;
            }
            showToast('Einstellungen wurden neu geladen. Bitte Änderungen prüfen und noch einmal speichern.', 'error', 7000);
            return;
        }
        // "Belege & KI" hat eigene Felder: mit speichern, wenn die Seite geöffnet war
        if (receiptSettingsLoaded) apiJson('/api/receipts/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(receiptSettingsBody()) }).catch(() => { });
        try {
            // First, load existing settings from server to preserve values not shown in UI
            const existing = await fetch('/api/settings');
            const existingData = await readJson(existing);
            if (!existingData.success || !existingData.settings) throw Object.assign(new Error(existingData.error || 'Einstellungen nicht lesbar'), { friendly: true });
            const currentSettings = existingData.settings;

            // Collect new values from UI, only updating what's present
            const newSettings = {
                vermieter: {
                    name: $('#v-name').value || '',
                    adresse: $('#v-adresse').value || '',
                    telefon: $('#v-telefon').value || '',
                    email: $('#v-email').value || '',
                    steuernr: $('#v-steuernr').value || ''
                },
                bank: {
                    inhaber: $('#b-inhaber').value || '',
                    iban: $('#b-iban').value || '',
                    bic: $('#b-bic').value || '',
                    bank: $('#b-bank').value || ''
                },
                paperless: {
                    url: ($('#pl-url').value || '').replace(/\/+$/, ''),
                    token: $('#pl-token').value || '',
                    correspondent: $('#pl-correspondent').value || '',
                    doctype: $('#pl-doctype').value || '',
                    tags: $('#pl-tags').value || ''
                },
                smtp: {
                    host: $('#smtp-host').value || '',
                    port: $('#smtp-port').value || '',
                    user: $('#smtp-user').value || '',
                    pass: $('#smtp-pass').value || '',
                    from: $('#smtp-from').value || ''
                },
                pricing: {
                    price_per_night: parseFloat($('#p-night').value) || 0,
                    cleaning_fee: parseFloat($('#p-cleaning').value) || 0,
                    mwst_rate: parseFloat($('#mwst-satz').value) || 0,
                    kleinunternehmer: $('#kleinunternehmer').checked
                },
                booking_ical: $('#booking-ical-url').value || '',
                airbnb_ical: ($('#airbnb-ical-url')?.value || '').trim(),
                nuki: {
                    token: $('#nuki-token').value || '',
                    lockId: $('#nuki-lock-id').value || '',
                    fromTime: ($('#nuki-from-time') && $('#nuki-from-time').value) || '11:00'
                },
                tg_token: $('#tg-token').value || '',
                reminder_days: $('#reminder-days').value || '2',
                notifications_enabled: $('#notifications-enabled')?.checked !== false ? 'true' : 'false',
                twofactor_enabled: $('#twofactor-enabled').checked ? 'true' : 'false'
            };

            // Only update wa_phones and tg_ids if inputs are present in DOM
            const waInputs = document.querySelectorAll('.wa-phone-input');
            if (waInputs.length > 0) {
                newSettings.wa_phones = JSON.stringify(Array.from(waInputs).map(i => i.value.trim()).filter(v => v));
            }
            const tgInputs = document.querySelectorAll('.tg-id-input');
            if (tgInputs.length > 0) {
                newSettings.tg_ids = JSON.stringify(Array.from(tgInputs).map(i => i.value.trim()).filter(v => v));
            }

            // Merge with existing settings - keep existing keys not in newSettings
            const settings = { ...currentSettings, ...newSettings };

            const res = await fetch('/api/settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ settings })
            });
            const data = await readJson(res);
            if (data.success) {
                settingsDirty = false;
                showToast('Einstellungen gespeichert!', 'success');
            } else {
                showToast(data.error || 'Fehler beim Speichern', 'error');
            }
        } catch (e) {
            console.error('Settings save error:', e);
            showToast(e.friendly ? e.message : 'Server-Fehler beim Speichern', 'error');
        }
    }

    let settingsLoaded = false;
    async function loadAllSettings() {
        try {
            const res = await fetch('/api/settings');
            const data = await readJson(res);
            if (!data.success || !data.settings) return;
            const s = data.settings;

            // Vermieter
            if (s.vermieter) {
                const v = typeof s.vermieter === 'string' ? JSON.parse(s.vermieter) : s.vermieter;
                if (v.name) $('#v-name').value = v.name;
                if (v.adresse) $('#v-adresse').value = v.adresse;
                if (v.telefon) $('#v-telefon').value = v.telefon;
                if (v.email) $('#v-email').value = v.email;
                if (v.steuernr) $('#v-steuernr').value = v.steuernr;
            }
            // Bank
            if (s.bank) {
                const b = typeof s.bank === 'string' ? JSON.parse(s.bank) : s.bank;
                if (b.inhaber) $('#b-inhaber').value = b.inhaber;
                if (b.iban) $('#b-iban').value = b.iban;
                if (b.bic) $('#b-bic').value = b.bic;
                if (b.bank) $('#b-bank').value = b.bank;
            }
            // Paperless
            if (s.paperless) {
                const p = typeof s.paperless === 'string' ? JSON.parse(s.paperless) : s.paperless;
                if (p.url) $('#pl-url').value = p.url;
                if (p.token) $('#pl-token').value = p.token;
                if (p.correspondent) $('#pl-correspondent').value = p.correspondent;
                if (p.doctype) $('#pl-doctype').value = p.doctype;
                if (p.tags) $('#pl-tags').value = p.tags;
            }
            // SMTP
            if (s.smtp) {
                const m = typeof s.smtp === 'string' ? JSON.parse(s.smtp) : s.smtp;
                if (m.host) $('#smtp-host').value = m.host;
                if (m.port) $('#smtp-port').value = m.port;
                if (m.user) $('#smtp-user').value = m.user;
                if (m.pass) $('#smtp-pass').value = m.pass;
                if (m.from) $('#smtp-from').value = m.from;
            }
            // Nuki
            if (s.nuki) {
                const n = typeof s.nuki === 'string' ? JSON.parse(s.nuki) : s.nuki;
                if (n.token) $('#nuki-token').value = n.token;
                if (n.lockId) $('#nuki-lock-id').value = n.lockId;
                if ($('#nuki-from-time')) $('#nuki-from-time').value = n.fromTime || '11:00';
            }

            // Pricing
            if (s.pricing) {
                const p = typeof s.pricing === 'string' ? JSON.parse(s.pricing) : s.pricing;
                if (p.price_per_night) $('#p-night').value = p.price_per_night;
                if (p.cleaning_fee) $('#p-cleaning').value = p.cleaning_fee;
                if (p.mwst_rate) $('#mwst-satz').value = p.mwst_rate;
                if (p.kleinunternehmer) $('#kleinunternehmer').checked = p.kleinunternehmer;
            }
            // Booking iCal
            if (s.booking_ical) {
                const url = typeof s.booking_ical === 'string' && s.booking_ical.startsWith('{') ? JSON.parse(s.booking_ical) : s.booking_ical;
                if (typeof url === 'string') $('#booking-ical-url').value = url;
            }
            if (typeof s.airbnb_ical === 'string' && $('#airbnb-ical-url')) $('#airbnb-ical-url').value = s.airbnb_ical;
            // Notifications
            const container = $('#wa-phones-container');
            container.innerHTML = '';
            let phones = [];
            const rawPhones = s.wa_phones;
            if (Array.isArray(rawPhones)) {
                phones = rawPhones;
            } else {
                try { phones = JSON.parse(rawPhones || '[]'); } catch (e) {
                    if (s.wa_phone) phones = [s.wa_phone];
                }
            }
            if (phones.length === 0) addWaPhoneRow('');
            else phones.forEach(p => addWaPhoneRow(p));

            if (s.reminder_days) $('#reminder-days').value = s.reminder_days;

            // Telegram
            if (s.tg_token) $('#tg-token').value = s.tg_token;
            const tgContainer = $('#tg-ids-container');
            if (tgContainer) {
                tgContainer.innerHTML = '';
                let tgIds = [];
                const rawTgIds = s.tg_ids;
                if (Array.isArray(rawTgIds)) {
                    tgIds = rawTgIds.map(String);
                } else {
                    try { tgIds = JSON.parse(rawTgIds || '[]'); } catch (e) {
                        if (s.tg_id) tgIds = [s.tg_id];
                    }
                }
                if (tgIds.length === 0) addTgIdRow('');
                else tgIds.forEach(id => addTgIdRow(id));
            }

            if (s.notifications_enabled !== undefined) {
                if ($('#notifications-enabled')) $('#notifications-enabled').checked = s.notifications_enabled !== 'false';
            }
            if (s.twofactor_enabled !== undefined) {
                $('#twofactor-enabled').checked = s.twofactor_enabled !== 'false';
            }

            settingsLoaded = !data.reduced;
            loadUsers(); // Refresh user list
            loadVersion(); // Load app version
        } catch (e) {
            console.error('Settings load error:', e);
        }
    }

    async function loadVersion() {
        try {
            const res = await fetch('/api/version');
            const data = await res.json();
            if (data.success && data.version) {
                const versionEl = $('#app-version');
                if (versionEl) {
                    versionEl.textContent = `Version ${data.version}`;
                }
                const currentVersionEl = $('#current-version');
                if (currentVersionEl) {
                    currentVersionEl.textContent = data.version;
                }
            }
        } catch (e) {
            console.error('Version load error:', e);
        }
    }

    // Legacy compatibility shims
    function saveVermieter() { saveAllSettings(); }
    function loadVermieter() { /* loaded via loadAllSettings */ }
    function saveBank() { saveAllSettings(); }
    function loadBank() { /* loaded via loadAllSettings */ }
    function savePaperlessSettings() { /* saved via saveAllSettings */ }
    function loadPaperlessSettings() { /* loaded via loadAllSettings */ }
    function saveSmtpSettings() { /* saved via saveAllSettings */ }
    function loadSmtpSettings() { /* loaded via loadAllSettings */ }
    function saveNukiSettings() { /* saved via saveAllSettings */ }
    function loadNukiSettings() { /* loaded via loadAllSettings */ }

    // WhatsApp Status Polling
    let waStatusInterval = null;

    async function pollWhatsAppStatus() {
        try {
            const res = await fetch('/api/whatsapp/qr');
            const data = await res.json();
            const dot = $('#wa-status-dot');
            const text = $('#wa-status-text');
            const qrGroup = $('#wa-qr-group');
            const qrImage = $('#wa-qr-image');

            if (data.status === 'ready') {
                if (dot) { dot.className = 'badge online'; dot.textContent = 'Online'; }
                if (text) text.textContent = 'Verbunden';
                if (qrGroup) qrGroup.style.display = 'none';
            } else if (data.status === 'qr_pending' && data.qr) {
                if (dot) { dot.className = 'badge'; dot.textContent = 'Verbinde...'; }
                if (text) text.textContent = 'QR-Code scannen';
                if (qrGroup) qrGroup.style.display = 'block';
                if (qrImage) qrImage.src = data.qr;
            } else if (data.status === 'connecting') {
                if (dot) { dot.className = 'badge'; dot.textContent = 'Verbinde...'; }
                if (text) text.textContent = 'Verbindung wird aufgebaut...';
                if (qrGroup) qrGroup.style.display = 'none';
            } else {
                if (dot) { dot.className = 'badge'; dot.textContent = 'Offline'; }
                if (text) text.textContent = 'Offline' + (data.lastError ? ` (${data.lastError})` : '') + (data.restarting ? ', neuer Versuch läuft gleich' : '');
                if (qrGroup) qrGroup.style.display = 'none';
            }
        } catch (e) {
            console.error('WA Status Error:', e);
        }
    }

    // Telegram Status Polling
    let tgStatusInterval = null;

    async function pollTelegramStatus() {
        try {
            const res = await fetch('/api/telegram/status');
            const data = await res.json();
            const dot = $('#tg-status-dot');
            const text = $('#tg-status-text');

            if (data.status === 'online') {
                if (dot) { dot.className = 'badge online'; dot.textContent = 'Online'; }
                if (text) {
                    if (data.botInfo && data.botInfo.username) {
                        text.textContent = `Verbunden (@${data.botInfo.username})`;
                    } else {
                        text.textContent = 'Verbunden';
                    }
                }
            } else {
                if (dot) { dot.className = 'badge'; dot.textContent = 'Offline'; }
                if (text) text.textContent = 'Offline';
            }
        } catch (e) {
            console.error('Telegram Status Error:', e);
            const dot = $('#tg-status-dot');
            const text = $('#tg-status-text');
            if (dot) { dot.className = 'badge'; dot.textContent = 'Offline'; }
            if (text) text.textContent = 'Offline';
        }
    }

    // Start polling when settings modal opens
    let tgRequestInterval = null;
    if (modalSettings) {
        const observer = new MutationObserver(() => {
            if (modalSettings.style.display !== 'none') {
                // Clear any previous intervals before starting new ones
                clearInterval(waStatusInterval);
                clearInterval(tgStatusInterval);
                clearInterval(tgRequestInterval);

                pollWhatsAppStatus();
                waStatusInterval = setInterval(pollWhatsAppStatus, 5000);

                pollTelegramStatus();
                tgStatusInterval = setInterval(pollTelegramStatus, 5000);

                loadTelegramRequests();
                tgRequestInterval = setInterval(loadTelegramRequests, 8000);
            } else {
                clearInterval(waStatusInterval);
                clearInterval(tgStatusInterval);
                clearInterval(tgRequestInterval);
                waStatusInterval = null;
                tgStatusInterval = null;
                tgRequestInterval = null;
            }
        });
        observer.observe(modalSettings, { attributes: true, attributeFilter: ['style'] });
    }


    // --- NEW: Multi-Number Support ---
    function addWaPhoneRow(val = '') {
        const container = $('#wa-phones-container');
        if (!container) return;
        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.gap = '0.5rem';
        row.style.alignItems = 'center';

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'wa-phone-input';
        input.placeholder = '+4917612345678';
        input.value = val;
        input.style.flex = '1';
        container.appendChild(row);
        row.appendChild(input);

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn btn-ghost btn-danger btn-sm';
        btnDel.innerHTML = '\u2715';
        btnDel.onclick = () => row.remove();
        row.appendChild(btnDel);
    }

    function addTgIdRow(val = '') {
        const container = $('#tg-ids-container');
        if (!container) return;
        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.gap = '0.5rem';
        row.style.alignItems = 'center';

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'tg-id-input';
        input.placeholder = '123456789';
        input.value = val;
        input.style.flex = '1';
        container.appendChild(row);
        row.appendChild(input);

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn btn-ghost btn-danger btn-sm';
        btnDel.innerHTML = '\u2715';
        btnDel.onclick = () => row.remove();
        row.appendChild(btnDel);
    }

    if (btnAddWaPhone) btnAddWaPhone.addEventListener('click', () => addWaPhoneRow(''));
    if (btnAddTgId) btnAddTgId.addEventListener('click', () => addTgIdRow(''));

    // =======================
    // Benutzer & Rechte
    // =======================
    const modalUser = $('#modal-user');
    let usersCache = { users: [], areas: [], roles: {}, me: null };
    let usEditing = null;
    const LEVEL_LABEL = { none: 'Kein Zugriff', view: 'Ansehen', edit: 'Bearbeiten' };
    const LEVEL_RANK = { none: 0, view: 1, edit: 2 };

    function rightsSummary(perms) {
        const areas = usersCache.areas || [];
        const edit = areas.filter(a => perms[a.key] === 'edit').map(a => a.label);
        const view = areas.filter(a => perms[a.key] === 'view').map(a => a.label);
        if (edit.length === areas.length) return 'Alle Bereiche: Bearbeiten';
        const parts = [];
        if (edit.length) parts.push(`Bearbeiten: ${edit.join(', ')}`);
        if (view.length) parts.push(`Ansehen: ${view.join(', ')}`);
        return parts.join(' · ') || 'Kein Zugriff';
    }

    async function loadUsers() {
        const container = $('#users-list-container');
        if (!container) return;
        const addBtn = $('#btn-add-user-modal');
        if (addBtn) addBtn.hidden = !canDo('users', 'edit');
        try {
            const data = await apiJson('/api/users');
            if (!data.success) {
                container.innerHTML = `<p class="nb-hint">${escapeHtml(data.error || 'Keine Berechtigung für die Benutzerverwaltung.')}</p>`;
                return;
            }
            usersCache = data;
            const mayEdit = canDo('users', 'edit');
            container.innerHTML = data.users.map(u => {
                const role = data.roles[u.role] ? data.roles[u.role].label : u.role;
                const isMe = u.id === data.me;
                const higher = Object.keys(u.permissions).some(k => LEVEL_RANK[u.permissions[k]] > LEVEL_RANK[(ME.permissions || {})[k] || 'none']);
                const locked = !mayEdit || higher || (u.role === 'owner' && ME.role !== 'owner');
                const contacts = [u.phone ? `📱 ${escapeHtml(u.phone)}` : '📱 keine Handynummer', u.telegramId ? `✈️ Telegram ${escapeHtml(u.telegramId)}` : null,
                    `🔑 Recovery-Key ${u.hasRecoveryKey ? 'eingerichtet' : 'fehlt'}`].filter(Boolean).join(' · ');
                return `<div class="user-card" data-id="${u.id}">
                    <div class="user-avatar">${escapeHtml(u.username.slice(0, 1))}</div>
                    <div class="user-main">
                        <div class="user-name">${escapeHtml(u.username)} <span class="chip ${u.role === 'owner' ? 'chip-blue' : ''}">${escapeHtml(role)}</span>${isMe ? '<span class="chip chip-gray">Du</span>' : ''}</div>
                        <div class="user-meta">${contacts}</div>
                        <div class="user-rights">${escapeHtml(rightsSummary(u.permissions))}</div>
                    </div>
                    ${locked ? '' : `<div class="user-actions">
                        <button type="button" class="btn btn-outline btn-sm" data-us="edit">Bearbeiten</button>
                        <button type="button" class="btn btn-ghost btn-sm" data-us="key">Neuer Recovery-Key</button>
                        ${u.role === 'owner' || isMe ? '' : '<button type="button" class="btn btn-ghost btn-sm btn-danger" data-us="delete">Löschen</button>'}
                    </div>`}
                </div>`;
            }).join('');
        } catch (e) {
            console.error('User list error:', e);
            container.innerHTML = '<p class="nb-hint">Fehler beim Laden der Benutzer.</p>';
        }
    }

    const usersList = $('#users-list-container');
    if (usersList) usersList.addEventListener('click', e => {
        const btn = e.target.closest('[data-us]');
        if (!btn) return;
        const user = usersCache.users.find(u => String(u.id) === btn.closest('.user-card').dataset.id);
        if (!user) return;
        if (btn.dataset.us === 'edit') openUserModal(user);
        else if (btn.dataset.us === 'key') newRecoveryKey(user);
        else if (btn.dataset.us === 'delete') deleteUser(user);
    });

    // The server keeps only a hash: the key is visible this one time
    function showRecoveryKey(username, key) {
        prompt(`Wiederherstellungs-Schlüssel für ${username}. Jetzt notieren, er wird nur dieses eine Mal angezeigt:`, key);
    }

    async function newRecoveryKey(user) {
        if (!confirm(`Neuen Recovery-Key für ${user.username} erzeugen? Der alte Schlüssel gilt dann nicht mehr.`)) return;
        try {
            const data = await apiJson(`/api/users/${user.id}/recovery-key`, { method: 'POST' });
            if (!data.success) return showToast(data.error || 'Fehler', 'error');
            showRecoveryKey(user.username, data.recoveryKey);
            loadUsers();
        } catch (e) { showToast('Fehler', 'error'); }
    }

    async function deleteUser(user) {
        if (!confirm(`Benutzer "${user.username}" wirklich löschen? Er wird sofort abgemeldet.`)) return;
        try {
            const data = await apiJson(`/api/users/${user.id}`, { method: 'DELETE' });
            if (!data.success) return showToast(data.error || 'Fehler', 'error');
            showToast('Benutzer gelöscht', 'success');
            loadUsers();
        } catch (e) { showToast('Fehler', 'error'); }
    }

    function renderPermTable(perms, editable) {
        const table = $('#us-perms');
        const mine = ME.permissions || {};
        table.classList.toggle('locked', !editable);
        table.innerHTML = usersCache.areas.map(a => `<div class="perm-row">
            <div class="perm-label">${escapeHtml(a.label)}<small>${escapeHtml(a.hint || '')}</small></div>
            <div class="perm-seg">${['none', 'view', 'edit'].map(l => {
                const over = LEVEL_RANK[l] > LEVEL_RANK[mine[a.key] || 'none'];
                return `<label title="${over ? 'Dieses Recht hast du selbst nicht' : ''}"><input type="radio" name="perm-${a.key}" value="${l}" ${perms[a.key] === l ? 'checked' : ''} ${!editable || over ? 'disabled' : ''}><span>${LEVEL_LABEL[l]}</span></label>`;
            }).join('')}</div>
        </div>`).join('');
    }

    function readPermTable() {
        const out = {};
        usersCache.areas.forEach(a => {
            const c = $(`#us-perms input[name="perm-${a.key}"]:checked`);
            out[a.key] = c ? c.value : 'none';
        });
        return out;
    }

    function syncRoleUi() {
        const role = $('#us-role').value;
        const isOwner = usEditing && usEditing.role === 'owner';
        const preset = usersCache.roles[role] && usersCache.roles[role].permissions;
        if (isOwner) renderPermTable(usEditing.permissions, false);
        else if (role === 'custom') renderPermTable(usEditing && usEditing.role === 'custom' ? usEditing.permissions : readPermTableOr(preset), true);
        else renderPermTable(preset, false);
        $('#us-perm-hint').textContent = isOwner ? 'Der Inhaber hat immer alle Rechte und kann nicht gelöscht werden.'
            : role === 'custom' ? 'Rechte pro Bereich frei wählen. „Ansehen“ erlaubt nur Lesen, „Bearbeiten“ auch Ändern.'
            : 'Feste Rolle. Für abweichende Rechte „Eigene Rechte“ wählen.';
    }
    // Switching to "custom" starts from what was shown before (preset), so ticking starts from a sensible base
    function readPermTableOr(fallback) {
        return $('#us-perms').children.length ? readPermTable() : (fallback || {});
    }

    function openUserModal(user) {
        if (!modalUser) return;
        usEditing = user || null;
        $('#us-title').textContent = user ? `Benutzer „${user.username}“ bearbeiten` : 'Benutzer anlegen';
        $('#us-name').value = user ? user.username : '';
        $('#us-pass').value = '';
        $('#us-pass').placeholder = user ? 'leer lassen = unverändert' : '';
        $('#us-pass-hint').textContent = user ? '(optional)' : '(mind. 8 Zeichen)';
        $('#us-phone').value = user ? user.phone : '';
        $('#us-tg').value = user ? user.telegramId : '';
        $('#us-msg').hidden = true;
        const isOwner = user && user.role === 'owner';
        const isMe = user && user.id === usersCache.me;
        const mine = ME.permissions || {};
        const select = $('#us-role');
        select.innerHTML = Object.entries(usersCache.roles)
            .filter(([k]) => k !== 'owner' || isOwner)
            .map(([k, r]) => {
                const over = r.permissions && Object.keys(r.permissions).some(a => LEVEL_RANK[r.permissions[a]] > LEVEL_RANK[mine[a] || 'none']);
                return `<option value="${k}" ${over && k !== (user && user.role) ? 'disabled' : ''}>${escapeHtml(r.label)}${over ? ' (mehr Rechte als du)' : ''}</option>`;
            }).join('');
        select.value = user ? user.role : 'manager';
        if (select.selectedOptions[0] && select.selectedOptions[0].disabled) select.value = 'custom';
        select.disabled = !!(isOwner || isMe);
        $('#us-perms').innerHTML = '';
        syncRoleUi();
        if (isMe && !isOwner) $('#us-perm-hint').textContent = 'Die eigene Rolle kann nur ein anderer Benutzer mit Benutzerverwaltungs-Recht ändern.';
        modalUser.style.display = 'flex';
        setTimeout(() => $('#us-name').focus(), 50);
    }
    const closeUserModal = () => { if (modalUser) modalUser.style.display = 'none'; };

    if (modalUser) {
        $('#btn-close-user').addEventListener('click', closeUserModal);
        $('#btn-cancel-user').addEventListener('click', closeUserModal);
        modalUser.addEventListener('click', e => { if (e.target === modalUser) closeUserModal(); });
        $('#us-role').addEventListener('change', syncRoleUi);
        $('#us-form').addEventListener('submit', async e => {
            e.preventDefault();
            const msg = $('#us-msg');
            msg.hidden = true;
            const body = {
                username: $('#us-name').value.trim(),
                phone: $('#us-phone').value.trim(),
                telegramId: $('#us-tg').value.trim()
            };
            const pass = $('#us-pass').value;
            if (pass) body.password = pass;
            if (!$('#us-role').disabled) {
                body.role = $('#us-role').value;
                if (body.role === 'custom') body.permissions = readPermTable();
            }
            if (!usEditing && !pass) { msg.hidden = false; msg.textContent = 'Bitte ein Passwort vergeben.'; return; }
            const btn = $('#btn-save-user');
            btn.disabled = true;
            try {
                const data = await apiJson(usEditing ? `/api/users/${usEditing.id}` : '/api/users', {
                    method: usEditing ? 'PUT' : 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body)
                });
                if (!data.success) { msg.hidden = false; msg.textContent = data.error || 'Speichern fehlgeschlagen.'; return; }
                closeUserModal();
                showToast(usEditing ? 'Benutzer gespeichert' : 'Benutzer angelegt', 'success');
                if (data.recoveryKey) showRecoveryKey(body.username, data.recoveryKey);
                if (usEditing && usEditing.id === usersCache.me) refreshMe();
                loadUsers();
            } catch (err) {
                msg.hidden = false; msg.textContent = 'Speichern fehlgeschlagen.';
            } finally {
                btn.disabled = false;
            }
        });
    }

    if ($('#btn-add-user-modal')) {
        $('#btn-add-user-modal').addEventListener('click', async () => {
            if (!usersCache.areas.length) await loadUsers();
            openUserModal(null);
        });
    }

    // WhatsApp test button
    const btnTestWhatsApp = $('#btn-test-whatsapp');
    if (btnTestWhatsApp) {
        btnTestWhatsApp.addEventListener('click', async () => {
            btnTestWhatsApp.disabled = true;
            btnTestWhatsApp.textContent = 'Sende...';
            try {
                const res = await fetch('/api/notifications/test-whatsapp', { method: 'POST' });
                const data = await res.json();
                if (data.success) {
                    showToast(data.message, 'success');
                } else {
                    showToast(data.error || 'Fehler', 'error');
                }
            } catch (e) {
                showToast('Verbindungsfehler', 'error');
            } finally {
                btnTestWhatsApp.disabled = false;
                btnTestWhatsApp.textContent = 'WhatsApp testen';
            }
        });
    }

    // WhatsApp restart button (keeps the pairing)
    const btnWaRestart = $('#btn-wa-restart');
    if (btnWaRestart) {
        btnWaRestart.addEventListener('click', async () => {
            btnWaRestart.disabled = true;
            try {
                const res = await fetch('/api/whatsapp/restart', { method: 'POST' });
                const data = await res.json();
                showToast(data.message || data.error || 'WhatsApp wird neu verbunden', res.ok ? 'success' : 'error');
                setTimeout(pollWhatsAppStatus, 1500);
            } catch (e) {
                showToast('Neustart fehlgeschlagen', 'error');
            } finally {
                setTimeout(() => { btnWaRestart.disabled = false; }, 5000);
            }
        });
    }

    // WhatsApp logout button
    const btnWaLogout = $('#btn-wa-logout');
    if (btnWaLogout) {
        btnWaLogout.addEventListener('click', async () => {
            if (!confirm('WhatsApp-Verbindung trennen? Du musst danach den QR-Code erneut scannen.')) return;
            btnWaLogout.disabled = true;
            try {
                const res = await fetch('/api/whatsapp/logout', { method: 'POST' });
                const data = await res.json();
                showToast(data.message || 'WhatsApp getrennt', 'success');
                // Start polling for new QR
                setTimeout(pollWhatsAppStatus, 3000);
            } catch (e) {
                showToast('Fehler beim Trennen', 'error');
            } finally {
                btnWaLogout.disabled = false;
            }
        });
    }

    function getNextRechnungsnr() {
        const currentYear = new Date().getFullYear();
        // Still use localStorage for invoice counter (local, sequential)
        const raw = localStorage.getItem(STORAGE_KEYS.rechnungsnr);
        let lastNr = 0;
        let lastYear = currentYear;

        if (raw) {
            try {
                const data = JSON.parse(raw);
                lastNr = data.nr || 0;
                lastYear = data.year || currentYear;
            } catch (e) { /* ignore */ }
        }

        if (lastYear !== currentYear) {
            lastNr = 0;
        }

        const nextNr = lastNr + 1;
        localStorage.setItem(STORAGE_KEYS.rechnungsnr, JSON.stringify({ nr: nextNr, year: currentYear }));
        return `${currentYear}-${String(nextNr).padStart(3, '0')}`;
    }

    // =======================
    // Auto-Save Draft
    // =======================
    let draftTimer = null;

    function collectFormData() {
        return {
            vName: $('#v-name').value,
            vAdresse: $('#v-adresse').value,
            gName: $('#g-name').value,
            gAdresse: $('#g-adresse').value,
            gEmail: $('#g-email').value,
            rNummer: $('#r-nummer').value,
            rDatum: $('#r-datum').value,
            aAnreise: $('#a-anreise').value,
            aAbreise: $('#a-abreise').value,
            mwstSatz: $('#mwst-satz').value,
            kleinunternehmer: $('#kleinunternehmer').checked,
            zBezahlt: $('#z-bezahlt').checked,
            zMethode: $('#z-methode').value,
            zDatum: $('#z-datum').value,
            zShowBank: $('#z-show-bank').checked,
            nukiPin: $('#nuki-pin-result').style.display !== 'none' ? $('#nuki-pin-code').textContent : null,
            positions: positions.map(p => ({ desc: p.desc, qty: p.qty, price: p.price })),
            voucherCode: invoiceVoucherCode(),
            bookingId: invoiceLink.bookingId || null,
            guestId: invoiceLink.guestId || null,
            invoiceId: invoiceRecordId || null,
            timestamp: Date.now()
        };
    }

    function saveDraft() {
        try {
            localStorage.setItem(STORAGE_KEYS.draft, JSON.stringify(collectFormData()));
        } catch (e) { /* storage full */ }
    }

    function scheduleDraftSave() {
        clearTimeout(draftTimer);
        draftTimer = setTimeout(saveDraft, 500);
    }

    function loadDraft() {
        const raw = localStorage.getItem(STORAGE_KEYS.draft);
        if (!raw) return false;
        try {
            const d = JSON.parse(raw);
            invoiceLink = { bookingId: d.bookingId || null, guestId: d.guestId || null };
            invoiceRecordId = d.invoiceId || null;
            if (d.gName) $('#g-name').value = d.gName;
            if (d.gAdresse) $('#g-adresse').value = d.gAdresse;
            if (d.gEmail) $('#g-email').value = d.gEmail;
            if (d.rNummer) $('#r-nummer').value = d.rNummer;
            if (d.rDatum) $('#r-datum').value = d.rDatum;
            if (d.aAnreise) $('#a-anreise').value = d.aAnreise;
            if (d.aAbreise) $('#a-abreise').value = d.aAbreise;
            if (d.mwstSatz !== undefined) $('#mwst-satz').value = d.mwstSatz;
            if (d.kleinunternehmer !== undefined) {
                $('#kleinunternehmer').checked = d.kleinunternehmer;
                $('#mwst-group').style.display = d.kleinunternehmer ? 'none' : 'block';
            }
            if (d.zBezahlt !== undefined) $('#z-bezahlt').checked = d.zBezahlt;
            if (d.zMethode) $('#z-methode').value = d.zMethode;
            if (d.zDatum) $('#z-datum').value = d.zDatum;
            if (d.zShowBank !== undefined) {
                $('#z-show-bank').checked = d.zShowBank;
                $('#fieldset-bank').style.display = d.zShowBank ? 'block' : 'none';
            }
            if (d.nukiPin) {
                $('#nuki-pin-result').style.display = 'block';
                $('#nuki-pin-code').textContent = d.nukiPin;
            } else {
                $('#nuki-pin-result').style.display = 'none';
            }
            if (d.positions && d.positions.length > 0) {
                positions = [];
                positionIdCounter = 0;
                d.positions.forEach(p => {
                    const id = ++positionIdCounter;
                    positions.push({ id, desc: p.desc || '', qty: p.qty || 0, price: p.price || 0 });
                });
                renderPositions();
            }
            return true;
        } catch (e) {
            return false;
        }
    }

    function clearDraft() {
        localStorage.removeItem(STORAGE_KEYS.draft);
    }

    // =======================
    // Invoice Archive
    // =======================
    // =======================
    // Invoice Archive (Server API)
    // =======================
    let cachedArchive = [];

    async function fetchArchive() {
        try {
            const res = await fetch('/api/invoices');
            const data = await res.json();
            if (data.success) {
                cachedArchive = data.invoices.map(inv => {
                    const d = (typeof inv.data === 'string' ? JSON.parse(inv.data || '{}') : inv.data) || {};
                    return {
                        ...d,
                        _dbId: inv.id,
                        guestId: inv.guest_id,
                        // DB column is the authoritative total — always keep it as fallback
                        totalAmount: d.totalAmount || inv.total_amount || 0
                    };
                });
            }
        } catch (e) {
            console.error('Fetch archive error:', e);
        }
        return cachedArchive;
    }

    function getArchive() {
        return cachedArchive;
    }

    // =======================
    // Unique invoice numbers
    // =======================
    function setNumberWarning(text) {
        const input = $('#r-nummer');
        if (!input) return;
        let hint = $('#r-nummer-warning');
        if (!hint && text) {
            hint = document.createElement('div');
            hint.id = 'r-nummer-warning';
            hint.setAttribute('role', 'alert');
            hint.style.cssText = 'color:#c0392b; font-size:12px; margin-top:4px; line-height:1.35;';
            input.insertAdjacentElement('afterend', hint);
        }
        input.style.borderColor = text ? '#c0392b' : '';
        if (hint) { hint.textContent = text || ''; hint.style.display = text ? '' : 'none'; }
    }

    function takenByText(t) {
        if (!t) return '';
        const parts = [t.guest, t.date ? `vom ${formatDate(t.date)}` : ''].filter(Boolean);
        return parts.length ? ` (${parts.join(', ')})` : '';
    }

    /** The number is used by another invoice: put the next free number in the form and say so. */
    function applyTakenNumber(number, info) {
        const next = info && info.nextNumber ? freshInvoiceNumber(info.nextNumber) : getNextRechnungsnr();
        $('#r-nummer').value = next;
        updatePreview();
        scheduleDraftSave();
        setNumberWarning(`Nr. ${number} gibt es schon${takenByText(info && info.takenBy)}. Neue Nummer ${next} eingetragen.`);
        showToast(`Rechnungsnummer ${number} ist schon vergeben – neue Nummer ${next} eingetragen. Bitte noch einmal ausführen.`, 'error', 8000);
    }

    async function checkInvoiceNumber(number) {
        const n = String(number || '').trim();
        if (!n) return { taken: false };
        const q = `number=${encodeURIComponent(n)}${invoiceRecordId ? `&id=${encodeURIComponent(invoiceRecordId)}` : ''}`;
        return apiJson(`/api/invoices/number-check?${q}`);
    }

    /** Before printing/sending: true if the number in the form is free (or belongs to this invoice). */
    async function ensureFreeInvoiceNumber() {
        const nummer = ($('#r-nummer').value || '').trim();
        if (!nummer) return true; // the actions check for a missing number themselves
        try {
            const r = await checkInvoiceNumber(nummer);
            if (r && r.taken) { applyTakenNumber(nummer, r); return false; }
        } catch (e) { console.warn('Rechnungsnummer-Prüfung fehlgeschlagen:', e.message); }
        setNumberWarning(null);
        return true;
    }

    /**
     * New invoice / restored draft: the number must be free, and a fresh counter number moves up to the server's next
     * number (Telegram, WhatsApp and guests number there too). A number the user typed by hand stays if it is free.
     */
    async function syncInvoiceNumberWithServer() {
        const before = ($('#r-nummer').value || '').trim();
        try {
            const r = await apiJson(`/api/invoices/number-check?number=${encodeURIComponent(before)}${invoiceRecordId ? `&id=${encodeURIComponent(invoiceRecordId)}` : ''}`);
            if (!r || !r.success) return;
            if (($('#r-nummer').value || '').trim() !== before) return; // the user typed in the meantime
            const year = new Date().getFullYear();
            const num = x => { const m = /^(\d{4})-(\d+)$/.exec(String(x || '')); return m && +m[1] === year ? parseInt(m[2], 10) : 0; };
            const counterLike = before && before === `${year}-${String(num(before)).padStart(3, '0')}`;
            const behind = !invoiceRecordId && counterLike && num(r.nextNumber) > num(before);
            if (!before || r.taken || behind) {
                $('#r-nummer').value = freshInvoiceNumber(r.nextNumber);
                updatePreview();
                scheduleDraftSave();
            }
            setNumberWarning(null);
        } catch (e) { console.warn('Rechnungsnummer vom Server nicht geladen:', e.message); }
    }

    // Typing a number by hand: say right away if another invoice already has it
    const rNummerInput = $('#r-nummer');
    if (rNummerInput) rNummerInput.addEventListener('change', async () => {
        const n = (rNummerInput.value || '').trim();
        if (!n) return setNumberWarning(null);
        try {
            const r = await checkInvoiceNumber(n);
            if ((rNummerInput.value || '').trim() !== n) return;
            setNumberWarning(r && r.taken ? `Nr. ${n} gibt es schon${takenByText(r.takenBy)}. Nächste freie Nummer: ${r.nextNumber}` : null);
        } catch (e) { /* offline: the server checks again when saving */ }
    });

    async function archiveInvoice() {
        const nummer = $('#r-nummer').value;
        const gastName = $('#g-name').value;
        if (!nummer) {
            showToast('Rechnungsnummer erforderlich zum Archivieren', 'error');
            return false;
        }

        const invoiceData = {
            ...collectFormData(),
            vName: $('#v-name').value,
            vAdresse: $('#v-adresse').value,
            vTelefon: $('#v-telefon').value,
            vEmail: $('#v-email').value,
            vSteuernr: $('#v-steuernr').value,
            bInhaber: $('#b-inhaber').value,
            bIban: $('#b-iban').value,
            bBic: $('#b-bic').value,
            bBank: $('#b-bank').value,
            totalAmount: getSubtotal() * (1 + ($('#kleinunternehmer').checked ? 0 : getMwstRate()) / 100),
            archivedAt: new Date().toISOString()
        };

        try {
            const res = await fetch('/api/invoices', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(invoiceData)
            });
            const data = await res.json();
            if (res.status === 409 && data.numberTaken) {
                applyTakenNumber(nummer, data);
                return 'conflict';
            }
            if (data.success) {
                if (data.id) invoiceRecordId = data.id;
                setNumberWarning(null);
                scheduleDraftSave();
                showToast(`Rechnung ${nummer} ${data.message}`, 'success');
                if (data.voucherWarning) showToast(`Gutschein nicht eingelöst: ${data.voucherWarning}`, 'error', 7000);
                await fetchArchive();
                loadDashboard(); // Refresh stats after archiving
                return true;
            } else {
                showToast('Fehler beim Archivieren', 'error');
                return false;
            }
        } catch (e) {
            console.error('Archive error:', e);
            showToast('Server-Fehler beim Archivieren', 'error');
            return false;
        }
    }

    // =======================
    // View Switcher
    // =======================
    let currentView = 'dashboard';
    let viewPollInterval = null;
    let viewRefresh = null;

    function startViewPolling(viewId) {
        clearInterval(viewPollInterval);
        viewPollInterval = null;
        const POLL_MS = 20000;
        let refresh = null;
        if (viewId === 'calendar') {
            refresh = () => { if (!document.querySelector('#tl-pop:not([hidden]) input')) loadCalendarHome(); };
        } else if (viewId === 'dashboard') {
            refresh = loadDashboard;
        } else if (viewId === 'expenses') {
            refresh = loadExpenses;
        } else if (viewId === 'bookings') {
            refresh = () => { if (!document.querySelector('#bookings-list input')) loadBookings(); };
        } else if (viewId === 'chat') {
            refresh = () => { loadChatQuiet(); };
        } else if (viewId === 'website') {
            refresh = () => { if (siteTab === 'requests' && !document.querySelector('#site-requests input')) loadSiteRequests(); };
        }
        // 'invoice' view has no background data to poll
        // Skip refreshes while the tab is hidden (saves CPU/battery on weak devices)
        viewRefresh = refresh;
        if (refresh) viewPollInterval = setInterval(() => { if (!document.hidden) refresh(); }, viewId === 'chat' ? 6000 : POLL_MS);
    }

    // Catch up immediately when the tab becomes visible again
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && viewRefresh) viewRefresh();
    });

    function switchView(viewId) {
        const views = [viewDashboard, viewInvoiceForm, viewExpenses, viewEstate, viewBookings, viewWebsite, viewCalendar, viewOccupancy, viewFinance, $('#view-chat'), $('#view-vouchers')];
        const navItems = [navDashboard, navInvoice, navGuests, navExpenses, navEstate, navBookings, navWebsite, navCalendar, navOccupancy, navFinance, $('#nav-chat'), $('#nav-vouchers')];

        views.forEach(v => {
            if (v) v.style.display = 'none';
        });
        navItems.forEach(n => {
            if (n) n.classList.remove('active');
        });

        currentView = viewId;

        if (viewId === 'calendar' && viewCalendar) {
            viewCalendar.style.display = 'flex';
            navCalendar.classList.add('active');
            loadCalendarHome();
        } else if (viewId === 'dashboard') {
            viewDashboard.style.display = 'flex';
            navDashboard.classList.add('active');
            loadDashboard();
        } else if (viewId === 'invoice') {
            viewInvoiceForm.style.display = 'flex';
            navInvoice.classList.add('active');
            updatePreview();
            // A new invoice catches up with numbers given out in the meantime (Telegram, WhatsApp, guests)
            if (!invoiceRecordId) syncInvoiceNumberWithServer();
        } else if (viewId === 'expenses') {
            viewExpenses.style.display = 'flex';
            navExpenses.classList.add('active');
            loadExpenses();
        } else if (viewId === 'bookings') {
            viewBookings.style.display = 'flex';
            navBookings.classList.add('active');
            loadBookings();
        } else if (viewId === 'estate') {
            viewEstate.style.display = 'flex';
            navEstate.classList.add('active');
            loadEstateData();
        } else if (viewId === 'website') {
            viewWebsite.style.display = 'flex';
            navWebsite.classList.add('active');
            loadWebsite();
        } else if (viewId === 'occupancy' && viewOccupancy) {
            viewOccupancy.style.display = 'flex';
            navOccupancy.classList.add('active');
            loadReview(reviewYear);
        } else if (viewId === 'chat' && $('#view-chat')) {
            $('#view-chat').style.display = 'flex';
            $('#nav-chat').classList.add('active');
            loadChat();
        } else if (viewId === 'finance' && viewFinance) {
            viewFinance.style.display = 'flex';
            navFinance.classList.add('active');
            loadFinance();
        } else if (viewId === 'vouchers' && $('#view-vouchers')) {
            $('#view-vouchers').style.display = 'flex';
            $('#nav-vouchers').classList.add('active');
            loadVouchers();
        }

        startViewPolling(viewId);
        syncNavGroups();
        hideTlPop();

        // Close mobile sidebar if open
        if (window.innerWidth <= 768) {
            appWrapper.classList.remove('sidebar-open');
        }
    }

    navDashboard.addEventListener('click', () => switchView('dashboard'));
    if (navCalendar) navCalendar.addEventListener('click', () => switchView('calendar'));
    navInvoice.addEventListener('click', () => switchView('invoice'));
    navExpenses.addEventListener('click', () => switchView('expenses'));
    if (navBookings) navBookings.addEventListener('click', () => switchView('bookings'));
    if (navEstate) navEstate.addEventListener('click', () => switchView('estate'));
    if (navWebsite) navWebsite.addEventListener('click', () => switchView('website'));
    if (navOccupancy) navOccupancy.addEventListener('click', () => switchView('occupancy'));
    if (navFinance) navFinance.addEventListener('click', () => switchView('finance'));
    if ($('#nav-chat')) $('#nav-chat').addEventListener('click', () => switchView('chat'));
    if ($('#nav-vouchers')) $('#nav-vouchers').addEventListener('click', () => switchView('vouchers'));

    if (navWelcome) {
        navWelcome.addEventListener('click', () => {
            // Vorschau: genau die Seite, die auch die TV-Box zeigt (die eingebaute Ansicht lag
            // innerhalb des ausgeblendeten App-Rahmens und blieb deshalb leer)
            window.open('/welcome.html', '_blank');
        });
    }



    // =======================
    // Heute-Übersicht, Buchungen, Status
    // =======================
    const fmtDE = ymd => ymd ? ymd.split('-').reverse().join('.').slice(0, 6) : '';
    const fmtDEfull = ymd => ymd ? ymd.split('-').reverse().join('.') : '';
    const weekdayDE = ymd => ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(ymd + 'T12:00:00').getDay()];
    const srcClass = s => /airbnb/i.test(s) ? 'airbnb' : (s === 'manual' ? 'manual' : s === 'Direkt' ? 'direct' : 'booking');
    const srcLabel = s => s === 'manual' ? 'Manuell' : s;

    async function apiJson(url, opts) {
        const res = await fetch(url, opts);
        return res.json();
    }

    async function loadOverview() {
        const sec = $('#today-section');
        if (!sec) return;
        try {
            const d = await apiJson('/api/overview');
            if (!d.success) return;
            $('#today-date').textContent = `${weekdayDE(d.today)}, ${fmtDEfull(d.today)}`;

            const inh = $('#today-inhouse');
            inh.innerHTML = d.inHouse.length ? d.inHouse.map(b => `
                <div class="today-row"><span>${escapeHtml(b.name || (b.source + '-Buchung'))}<span class="tag">${escapeHtml(srcLabel(b.source))}</span></span>
                <small>bis ${fmtDE(b.checkout)}${b.state === 'departing' ? ' · heute' : ''}</small></div>`).join('')
                : '<div class="today-empty">Aktuell ist niemand im Haus.</div>';

            const ev = $('#today-events');
            ev.innerHTML = d.events.length ? d.events.map(e => `
                <div class="today-row"><span>${e.type === 'arrival' ? '<span class="tag arr">Anreise</span>' : '<span class="tag dep">Abreise</span>'} ${escapeHtml(e.booking.name || (e.booking.source + '-Buchung'))}</span>
                <small>${e.date === d.today ? 'heute' : weekdayDE(e.date) + ' ' + fmtDE(e.date)}</small></div>`).join('')
                : '<div class="today-empty">In den nächsten 14 Tagen keine Anreisen oder Abreisen.</div>';

            const todo = [];
            if (d.namesMissing > 0) todo.push(`<div class="today-warn">❓ ${d.namesMissing} Buchung${d.namesMissing === 1 ? '' : 'en'} ohne Namen – <button class="today-link" data-goto="noname">jetzt eintragen</button></div>`);
            if (d.openInvoices && d.openInvoices.count > 0) todo.push(`<div>🧾 ${d.openInvoices.count} offene Rechnung${d.openInvoices.count === 1 ? '' : 'en'} (${formatCurrency(d.openInvoices.total)})</div>`);
            if (d.addressIssues > 0) todo.push(`<div class="today-warn">📇 ${d.addressIssues} Anschrift${d.addressIssues === 1 ? '' : 'en'} vermutlich vertauscht – <button class="today-link" data-addrcheck="1">jetzt prüfen</button></div>`);
            d.warnings.forEach(w => {
                const bad = w.type === 'overlap' || w.type === 'sync' || w.bad;
                const icon = w.type === 'lock' ? '🔋' : w.type === 'backup' ? '💾' : '⚠️';
                const ack = w.type === 'overlap' && w.key ? ` <button class="today-link" data-ack="${escapeHtml(w.key)}">ist in Ordnung</button>` : '';
                todo.push(`<div class="${bad ? 'today-bad' : 'today-warn'}">${icon} ${escapeHtml(w.text)}${ack}</div>`);
            });
            $('#today-todo').innerHTML = todo.length ? todo.join('') : '<div class="today-empty">✅ Alles erledigt – nichts offen.</div>';
            $('#today-todo').querySelectorAll('[data-addrcheck]').forEach(b => b.addEventListener('click', () => openAddressCheck()));
            $('#today-todo').querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => {
                bookingsFilter = 'noname';
                switchView('bookings');
            }));
            $('#today-todo').querySelectorAll('[data-ack]').forEach(b => b.addEventListener('click', async () => {
                if (!confirm('Überschneidung geprüft und in Ordnung? Danach kommt dazu keine Erinnerung mehr.')) return;
                try {
                    await apiJson('/api/overlaps/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: b.dataset.ack }) });
                } catch (e) { showToast('Speichern fehlgeschlagen', 'error'); }
                loadOverview();
            }));

            const st = $('#today-status');
            if (d.sync && d.sync.at) {
                const mins = Math.max(0, Math.round((Date.now() - new Date(d.sync.at).getTime()) / 60000));
                const failed = (d.sync.feeds || []).filter(f => !f.ok).length;
                st.textContent = `Kalender zuletzt abgefragt: ${mins < 1 ? 'gerade eben' : mins < 90 ? `vor ${mins} Min.` : new Date(d.sync.at).toLocaleString('de-DE')}${failed ? ' · ⚠️ Fehler' : ''}`;
            } else {
                st.textContent = 'Kalender noch nicht abgefragt';
            }
        } catch (e) { /* keep last state */ }
    }

    const overviewSyncBtn = $('#btn-overview-sync');
    if (overviewSyncBtn) {
        overviewSyncBtn.addEventListener('click', async () => {
            overviewSyncBtn.disabled = true;
            const old = overviewSyncBtn.textContent;
            overviewSyncBtn.textContent = 'Frage ab …';
            try {
                const d = await apiJson('/api/ical/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                if (d.success) showToast('Kalender abgefragt' + (d.newCount ? ` – ${d.newCount} neue Buchung(en)` : ''), 'success');
                else showToast(d.error || 'Abfrage fehlgeschlagen', 'error');
            } catch (e) { showToast('Abfrage fehlgeschlagen', 'error'); }
            overviewSyncBtn.disabled = false;
            overviewSyncBtn.textContent = old;
            loadOverview();
        });
    }

    // ---- Buchungen
    let bookingsFilter = 'upcoming';
    let bookingsQuery = '';
    let bookingsData = [];

    // ---- Belegungskalender
    let bookingsMode = 'list';
    let calMonth = null; // 'YYYY-MM', null = current month
    const ymdAdd = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
    const monthShift = (ym, n) => ymdAdd(`${ym}-15`, n * 30).slice(0, 7);
    const nightsTxt = n => `${n} ${n === 1 ? 'Nacht' : 'Nächte'}`;

    function setBookingsMode(mode) {
        bookingsMode = mode;
        $$('#bookings-mode button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
        const cal = mode === 'calendar';
        $('#bookings-calendar').style.display = cal ? 'block' : 'none';
        $('#bookings-list').style.display = cal ? 'none' : '';
        $('#view-bookings .bookings-toolbar').style.display = cal ? 'none' : '';
        loadBookings();
    }

    async function loadCalendar() {
        const grid = $('#occ-grid');
        try {
            const d = await apiJson('/api/calendar' + (calMonth ? `?month=${calMonth}` : ''));
            if (!d.success) { grid.innerHTML = '<div class="bookings-empty">Kalender konnte nicht geladen werden.</div>'; return; }
            calMonth = d.month;
            renderCalendar(d);
        } catch (e) {
            grid.innerHTML = '<div class="bookings-empty">Keine Verbindung zum Server.</div>';
        }
    }

    function renderCalendar(d) {
        const [y, m] = d.month.split('-').map(Number);
        $('#occ-title').textContent = new Date(y, m - 1, 1).toLocaleString('de-DE', { month: 'long', year: 'numeric' });
        $('#occ-rate').textContent = `Auslastung ${d.occupancy.rate} % · ${d.occupancy.nights} von ${d.occupancy.days} Nächten`;

        const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Monday first
        const cells = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(w => `<div class="occ-wd">${w}</div>`);
        for (let i = 0; i < lead; i++) cells.push('<div class="occ-day blank"></div>');
        for (let i = 0; i < d.daysInMonth; i++) {
            const day = ymdAdd(d.first, i);
            const nights = d.bookings.filter(b => b.checkin <= day && day < b.checkout);
            const departs = d.bookings.filter(b => b.checkout === day);
            const cls = ['occ-day'];
            if (day === d.today) cls.push('today');
            if (day < d.today) cls.push('past');
            if (nights.length > 1) cls.push('conflict');
            const weekStart = (lead + i) % 7 === 0;
            const bars = nights.map(b => {
                const start = b.checkin === day;
                const label = start || weekStart || i === 0;
                const name = b.name || `${srcLabel(b.source)}-Buchung`;
                const tip = `${name} · ${fmtDEfull(b.checkin)} – ${fmtDEfull(b.checkout)} · ${nightsTxt(b.nights)}`;
                return `<div class="occ-bar ${srcClass(b.source)}${start ? ' start' : ''}${ymdAdd(day, 1) === b.checkout ? ' end' : ''}" title="${escapeHtml(tip)}">${label ? escapeHtml(name) : '&nbsp;'}</div>`;
            }).join('');
            const out = departs.length && !nights.length ? '<div class="occ-out">Abreise</div>' : '';
            cells.push(`<div class="${cls.join(' ')}"><span class="occ-num">${i + 1}</span>${bars}${out}</div>`);
        }
        $('#occ-grid').innerHTML = cells.join('');

        $('#occ-gaps').innerHTML = d.gaps.length ? d.gaps.map(g => `
            <div class="today-row"><span>${weekdayDE(g.from)} ${fmtDEfull(g.from)} – ${g.open ? 'offen' : weekdayDE(g.to) + ' ' + fmtDEfull(g.to)}${!g.open && g.nights <= 2 ? '<span class="tag dep">kurz</span>' : ''}</span>
            <small>${g.open ? 'ab hier frei' : nightsTxt(g.nights)}</small></div>`).join('')
            : '<div class="today-empty">Keine freien Nächte in den nächsten 120 Tagen.</div>';
    }

    $$('#bookings-mode button').forEach(btn => btn.addEventListener('click', () => setBookingsMode(btn.dataset.mode)));
    const occNav = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', () => { fn(); loadCalendar(); }); };
    occNav('#occ-prev', () => { calMonth = monthShift(calMonth, -1); });
    occNav('#occ-next', () => { calMonth = monthShift(calMonth, 1); });
    occNav('#occ-today', () => { calMonth = null; });

    async function loadBookings() {
        if (bookingsMode === 'calendar') return loadCalendar();
        const list = $('#bookings-list');
        if (!list) return;
        $$('#bookings-filter button').forEach(b => b.classList.toggle('active', b.dataset.filter === bookingsFilter));
        try {
            const d = await apiJson(`/api/bookings?filter=${encodeURIComponent(bookingsFilter)}&q=${encodeURIComponent(bookingsQuery)}`);
            if (!d.success) { list.innerHTML = '<div class="bookings-empty">Buchungen konnten nicht geladen werden.</div>'; return; }
            bookingsData = d.bookings;
            renderBookings();
        } catch (e) {
            list.innerHTML = '<div class="bookings-empty">Keine Verbindung zum Server.</div>';
        }
    }

    function renderBookings() {
        const list = $('#bookings-list');
        if (!bookingsData.length) { list.innerHTML = '<div class="bookings-empty">Keine Buchungen gefunden.</div>'; return; }
        list.innerHTML = bookingsData.map(b => {
            const stateTxt = b.state === 'inhouse' ? 'Im Haus' : b.state === 'departing' ? 'Reist heute ab' : b.state === 'past' ? 'Beendet' : '';
            const code = b.hasCode ? (b.arrivedAt ? '🔑 Code genutzt' : '🔑 Code angelegt') : '— kein Code';
            return `<div class="card booking-card" data-id="${b.id}">
                <div>
                    <div class="booking-name">${b.needsName ? '<span class="booking-noname">❓ Name fehlt</span>' : escapeHtml(b.name)}<span class="src ${srcClass(b.source)}">${escapeHtml(srcLabel(b.source))}</span></div>
                    <div class="booking-sub">${stateTxt}</div>
                </div>
                <div><div>${fmtDEfull(b.checkin)} – ${fmtDEfull(b.checkout)}</div><div class="booking-sub">${nightsTxt(b.nights)}</div></div>
                <div class="booking-sub">${code}${b.guestCode ? `<br>Gastcode ${escapeHtml(b.guestCode)}` : ''}</div>
                <div class="booking-actions">
                    <button class="btn-mini" data-act="name">${b.needsName ? 'Namen eintragen' : 'Name ändern'}</button>
                    ${b.state !== 'past' && b.guestCode ? '<button class="btn-mini" data-act="guestlink" title="Nachricht mit Link und Buchungscode für den Gast kopieren">Gastlink</button>' : ''}
                    <button class="btn-mini" data-act="chat" title="WhatsApp, SMS oder E-Mail an den Gast">Nachricht</button>
                    <button class="btn-mini" data-act="invoice">Rechnung erstellen</button>
                </div>
            </div>`;
        }).join('');
    }

    function startNameEdit(card, b) {
        const nameBox = card.querySelector('.booking-name');
        nameBox.innerHTML = `<input type="text" maxlength="80" placeholder="Vor- und Nachname" value="${escapeHtml(b.name || '').replace(/"/g, '&quot;')}">`;
        const input = nameBox.querySelector('input');
        input.focus();
        let busy = false;
        const save = async () => {
            if (busy) return;
            const name = input.value.trim();
            if (name.length < 2) { renderBookings(); return; }
            busy = true;
            try {
                const d = await apiJson(`/api/bookings/${b.id}/guest`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
                if (d.success) showToast('Name gespeichert' + (d.nukiRenamed ? ' – Türcode umbenannt' : ''), 'success');
                else showToast(d.error || 'Speichern fehlgeschlagen', 'error');
            } catch (e) { showToast('Speichern fehlgeschlagen', 'error'); }
            loadBookings();
        };
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') renderBookings();
        });
        input.addEventListener('blur', save);
    }

    /**
     * Next invoice number. The server's next free number wins (it knows every saved invoice, also from Telegram,
     * WhatsApp and guests, and skips used numbers); the local counter follows it and is only the offline fallback.
     */
    function freshInvoiceNumber(serverNext) {
        const year = new Date().getFullYear();
        const m = /^(\d{4})-(\d+)$/.exec(String(serverNext || ''));
        if (m && +m[1] === year) {
            localStorage.setItem(STORAGE_KEYS.rechnungsnr, JSON.stringify({ nr: parseInt(m[2], 10), year }));
            return serverNext;
        }
        return getNextRechnungsnr();
    }

    /**
     * New invoice for a booking. Everything guest-related is replaced (also with empty values), so nothing of the
     * previous invoice in the form survives: name, e-mail, address, door code, voucher. The data comes fresh from the
     * server for exactly this booking; the list entry is only the fallback.
     */
    async function invoiceFromBooking(b) {
        switchView('invoice');
        let p = null;
        try { p = await apiJson(`/api/invoices/prefill/${encodeURIComponent(b.id)}?current=${encodeURIComponent($('#r-nummer').value || '')}`); }
        catch (e) { p = null; }
        if (!p || !p.success) {
            p = { name: b.name || '', email: b.guestEmail || '', address: b.guestAddress || '', checkin: b.checkin, checkout: b.checkout, guestId: b.guestId || null, numberTaken: false };
        }
        const put = (sel, val) => {
            const el = $(sel);
            if (!el) return;
            el.value = val || '';
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        put('#g-name', p.name);
        put('#g-email', p.email);
        put('#g-adresse', p.address);
        put('#a-anreise', p.checkin || b.checkin);
        put('#a-abreise', p.checkout || b.checkout);
        if ($('#guest-autocomplete')) $('#guest-autocomplete').style.display = 'none';
        invoiceLink = { bookingId: b.id, guestId: p.guestId || null };
        invoiceRecordId = null;
        setNumberWarning(null);

        // The number of an invoice that is already saved must not be reused (saving would overwrite it)
        if (p.numberTaken || !$('#r-nummer').value) put('#r-nummer', freshInvoiceNumber(p.nextNumber));
        put('#r-datum', new Date().toISOString().split('T')[0]);

        // Door code of this booking, not of the previous invoice
        if (b.pin) {
            $('#nuki-pin-result').style.display = 'block';
            $('#nuki-pin-code').textContent = b.pin;
        } else {
            $('#nuki-pin-result').style.display = 'none';
            $('#nuki-pin-code').textContent = '——-';
        }
        // Voucher lines belong to the previous invoice; nights follow the new stay
        const nights = calcNights(p.checkin || b.checkin, p.checkout || b.checkout);
        positions = positions.filter(x => !/^Gutschein [A-Z0-9-]{4,}/.test(String(x.desc || '')));
        positions.forEach(x => { if (/^Übernachtung/i.test(String(x.desc || '')) && nights > 0) x.qty = nights; });
        renderPositions();
        if ($('#inv-voucher-info')) $('#inv-voucher-info').hidden = true;
        updateSummary();
        updatePreview();
        saveDraft();

        if (!p.name) showToast('Bitte noch den Gastnamen eintragen', 'info');
        else if (!p.address) showToast('Für diesen Gast ist noch keine Anschrift hinterlegt', 'info');
        else if (p.addressSource === 'meldeschein') showToast('Anschrift aus dem Meldeschein übernommen', 'info');
        if (b.voucherCode && !invoiceVoucherCode()) setTimeout(() => applyInvoiceVoucher(b.voucherCode, b.id), 300);
    }

    const bookingsListEl = $('#bookings-list');
    if (bookingsListEl) {
        bookingsListEl.addEventListener('mousedown', e => { /* keep blur-save from swallowing button clicks */ });
        bookingsListEl.addEventListener('click', e => {
            const btn = e.target.closest('[data-act]');
            if (!btn) return;
            const card = btn.closest('.booking-card');
            const b = bookingsData.find(x => String(x.id) === card.dataset.id);
            if (!b) return;
            if (btn.dataset.act === 'name') startNameEdit(card, b);
            else if (btn.dataset.act === 'guestlink') copyGuestMessage(b);
            else if (btn.dataset.act === 'chat') chatWithBooking(b);
            else invoiceFromBooking(b);
        });
        $$('#bookings-filter button').forEach(btn => btn.addEventListener('click', () => { bookingsFilter = btn.dataset.filter; loadBookings(); }));
        let searchTimer = null;
        const searchEl = $('#bookings-search');
        if (searchEl) searchEl.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { bookingsQuery = searchEl.value.trim(); loadBookings(); }, 250); });
    }

    // =======================
    // Kalender-Startseite (Zeitleiste, bevorstehende Buchungen, Aktivitätsfeed)
    // =======================
    const TL_DAYS = 56;
    const berlinYmd = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
    const MONTHS_DE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
    const pfKey = s => /airbnb/i.test(s || '') ? 'airbnb' : s === 'manual' ? 'manual' : s === 'Direkt' ? 'direct' : s === 'request' ? 'request' : 'booking';
    const pfLetter = { booking: 'B', airbnb: 'A', direct: 'D', manual: 'M', request: '?' };
    const pfBadge = s => { const k = pfKey(s); return `<i class="pf pf-${k}" title="${escapeHtml(k === 'request' ? 'Anfrage' : srcLabel(s))}">${pfLetter[k]}</i>`; };
    const dateLong = ymd => `${weekdayDE(ymd)} ${fmtDEfull(ymd)}`;
    const ICON = {
        person: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/></svg>',
        moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/></svg>',
        clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
        inn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M3 12h11M10 8l4 4-4 4"/></svg>',
        out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M21 12H10M17 8l4 4-4 4"/></svg>',
        euro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>',
        home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></svg>'
    };

    let tlStart = null;
    let calHome = { bookings: [], requests: [], activity: [], overview: null, site: null, today: berlinYmd() };

    function relTime(iso) {
        if (!iso) return '';
        const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
        if (isNaN(mins)) return '';
        if (mins < 1) return 'gerade eben';
        if (mins < 60) return `vor ${mins} Min.`;
        const h = Math.round(mins / 60);
        if (h < 24) return h === 1 ? 'vor einer Stunde' : `vor ${h} Stunden`;
        const d = Math.round(h / 24);
        if (d < 30) return d === 1 ? 'vor einem Tag' : `vor ${d} Tagen`;
        return new Date(iso).toLocaleDateString('de-DE');
    }

    async function loadCalendarHome() {
        if (!viewCalendar) return;
        calHome.today = berlinYmd();
        if (!tlStart) tlStart = ymdAdd(calHome.today, -3);
        const get = url => apiJson(url).catch(() => null);
        const [b, r, a, o, s] = await Promise.all([
            get('/api/bookings?filter=all'), get('/api/site/requests'), get('/api/activity'), get('/api/overview'),
            calHome.site ? Promise.resolve(null) : get('/api/site/settings')
        ]);
        if (b && b.success) calHome.bookings = b.bookings;
        if (r && r.success) calHome.requests = r.requests.filter(x => x.status === 'pending');
        if (a && a.success) calHome.activity = a.items;
        if (o && o.success) { calHome.overview = o; calHome.today = o.today || calHome.today; }
        if (s && s.success) calHome.site = s.site;
        renderTimeline();
        renderUpcoming();
        renderActivity();
        renderCalAlerts();
    }

    function renderTimeline() {
        const today = calHome.today;
        const days = Array.from({ length: TL_DAYS }, (_, i) => ymdAdd(tlStart, i));
        const end = ymdAdd(tlStart, TL_DAYS);
        const idx = ymd => nightsBetweenYmd(tlStart, ymd);
        const mid = ymdAdd(tlStart, 3);
        const [my, mm] = mid.split('-').map(Number);
        $('#tl-label').textContent = `${MONTHS_DE[mm - 1]} ${my}`;
        $('#tl-month').value = mid.slice(0, 7);

        // Auslastung des angezeigten Monats
        const mFirst = `${mid.slice(0, 7)}-01`;
        const mNext = ymdAdd(mFirst, 32).slice(0, 7) + '-01';
        const mDays = nightsBetweenYmd(mFirst, mNext);
        const booked = new Set();
        calHome.bookings.forEach(bk => { for (let d = bk.checkin < mFirst ? mFirst : bk.checkin; d < bk.checkout && d < mNext; d = ymdAdd(d, 1)) booked.add(d); });
        $('#tl-rate').textContent = `Auslastung ${MONTHS_DE[mm - 1]}: ${Math.round(booked.size / mDays * 100)} % (${booked.size}/${mDays} Nächte)`;

        // Kopf: Monate und Tage
        const months = [];
        days.forEach((d, i) => {
            const key = d.slice(0, 7);
            if (!months.length || months[months.length - 1].key !== key) months.push({ key, from: i, n: 0 });
            months[months.length - 1].n++;
        });
        const head = `<div class="tl-months">${months.map(m => `<div class="tl-month" style="left:calc(var(--tl-day) * ${m.from});width:calc(var(--tl-day) * ${m.n})"><span>${MONTHS_DE[Number(m.key.slice(5)) - 1]}${m.key.slice(0, 4) !== today.slice(0, 4) ? ' ' + m.key.slice(0, 4) : ''}</span></div>`).join('')}</div>
            <div class="tl-days">${days.map(d => {
                const wd = new Date(d + 'T12:00:00').getDay();
                return `<div class="tl-day${wd === 0 || wd === 6 ? ' we' : ''}${d === today ? ' today' : ''}"><span class="tl-wd">${weekdayDE(d)}</span><span class="tl-dn">${Number(d.slice(8))}</span></div>`;
            }).join('')}</div>`;

        const cells = days.map(d => {
            const wd = new Date(d + 'T12:00:00').getDay();
            return `<div class="tl-cell${wd === 0 || wd === 6 ? ' we' : ''}${d < today ? ' past' : ''}" data-day="${d}"></div>`;
        }).join('');

        const bar = (item, key, label, attrs) => {
            const a = Math.max(idx(item.checkin) + 0.5, 0);
            const z = Math.min(idx(item.checkout) + 0.5, TL_DAYS);
            if (z <= 0 || a >= TL_DAYS || z - a <= 0) return '';
            const cls = ['tl-bar', `pf-bg-${key}`];
            if (idx(item.checkin) + 0.5 < 0) cls.push('cut-l');
            if (idx(item.checkout) + 0.5 > TL_DAYS) cls.push('cut-r');
            if (item.checkout <= today) cls.push('done');
            const tip = `${label} · ${fmtDEfull(item.checkin)} – ${fmtDEfull(item.checkout)} · ${nightsTxt(item.nights)}`;
            return `<button type="button" class="${cls.join(' ')}" style="left:calc(var(--tl-day) * ${a} + 2px);width:calc(var(--tl-day) * ${z - a} - 4px)" title="${escapeHtml(tip)}" ${attrs}><i class="pf pf-${key}">${pfLetter[key]}</i><span>${escapeHtml(label)}</span></button>`;
        };
        const inRange = x => x.checkin < end && x.checkout > tlStart;
        const bookingBars = calHome.bookings.filter(inRange).map(bk => bar(bk, pfKey(bk.source), bk.name || `${srcLabel(bk.source)}-Gast`, `data-bid="${bk.id}"`)).join('');
        const requestBars = calHome.requests.filter(inRange).map(rq => bar({ ...rq, nights: rq.nights }, 'request', rq.name, `data-rid="${rq.id}"`)).join('');
        const todayLine = today >= tlStart && today < end ? `<div class="tl-now" style="left:calc(var(--tl-day) * ${idx(today) + 0.5})"></div>` : '';

        const unit = (calHome.site && calHome.site.title) || 'Ferienwohnung';
        $('#tl-side').innerHTML = `<div class="tl-side-head"></div>
            <div class="tl-side-row" title="${escapeHtml(unit)}">${escapeHtml(unit)}</div>
            <div class="tl-side-row tl-side-sub">Offene Anfragen${calHome.requests.length ? ` <b>${calHome.requests.length}</b>` : ''}</div>`;
        $('#tl-inner').style.setProperty('--tl-n', TL_DAYS);
        $('#tl-inner').innerHTML = `<div class="tl-head">${head}</div>
            <div class="tl-row" data-row="unit">${cells}${bookingBars}${todayLine}</div>
            <div class="tl-row tl-row-sub" data-row="requests">${cells}${requestBars}${todayLine}</div>`;
    }

    function nightsBetweenYmd(a, b) {
        return Math.round((Date.UTC(...b.split('-').map((x, i) => i === 1 ? x - 1 : +x)) - Date.UTC(...a.split('-').map((x, i) => i === 1 ? x - 1 : +x))) / 86400000);
    }

    function renderUpcoming() {
        const today = calHome.today;
        const site = calHome.site || {};
        // Eine Karte pro Buchung: Check-in und Check-out nebeneinander, sortiert nach dem nächsten Termin
        const list = calHome.bookings.filter(bk => bk.checkout >= today)
            .map(bk => ({ b: bk, next: bk.checkin >= today ? bk.checkin : bk.checkout }))
            .sort((x, y) => x.next.localeCompare(y.next) || x.b.checkin.localeCompare(y.b.checkin));
        const box = $('#cal-upcoming');
        if (!list.length) { box.innerHTML = '<div class="panel-empty">Keine bevorstehenden An- oder Abreisen.</div>'; return; }
        const when = d => d === today ? 'Heute' : d === ymdAdd(today, 1) ? 'Morgen' : weekdayDE(d);
        const stop = (type, d, time, done) => `<span class="up-stop${done ? ' done' : ''}${d === today ? ' today' : ''}">
                <span class="chip ${type === 'in' ? 'chip-in' : 'chip-out'}">${type === 'in' ? 'Check-in' : 'Check-out'}</span>
                <span class="meta"><b>${when(d)}</b> ${fmtDEfull(d)}</span>
                ${time ? `<span class="meta">${ICON.clock}${escapeHtml(time)}</span>` : ''}
            </span>`;
        box.innerHTML = list.slice(0, 10).map(({ b }) => {
            const inHouse = b.checkin < today;
            const state = b.checkin === today ? '<span class="chip chip-new">reist heute an</span>'
                : b.checkout === today ? '<span class="chip chip-warn">reist heute ab</span>'
                : inHouse ? '<span class="chip chip-gray">im Haus</span>' : '';
            const code = b.hasCode ? '<span class="meta ok">Türcode ✓</span>' : (!inHouse ? '<span class="meta warn">kein Türcode</span>' : '');
            return `<button type="button" class="up-card" data-bid="${b.id}">
                <div class="up-line">
                    <span class="meta up-name">${ICON.person}${b.name ? escapeHtml(b.name) : '<em>Name fehlt</em>'}</span>
                    <span class="meta">${pfBadge(b.source)}${escapeHtml(srcLabel(b.source))}</span>
                    ${state}
                    <span class="push">${code}<span class="meta">${ICON.moon}${b.nights}</span></span>
                </div>
                <div class="up-line up-stops">
                    ${stop('in', b.checkin, b.doorTime || site.checkin_time || '', inHouse)}
                    <span class="up-arrow" aria-hidden="true">→</span>
                    ${stop('out', b.checkout, site.checkout_time || '', false)}
                </div>
            </button>`;
        }).join('');
    }

    function renderActivity() {
        const box = $('#cal-activity');
        const items = calHome.activity;
        if (!items.length) { box.innerHTML = '<div class="panel-empty">Noch keine Aktivitäten.</div>'; return; }
        const label = it => {
            if (it.type === 'booking') return ['chip-new', 'Neue Buchung'];
            if (it.type === 'manual') return ['chip-new', 'Eingetragen'];
            if (it.type === 'arrival') return ['chip-gray', 'Angereist'];
            if (it.type === 'invoice') return ['chip-blue', `Rechnung ${it.number || ''}`.trim()];
            if (it.status === 'confirmed') return ['chip-new', 'Anfrage bestätigt'];
            if (it.status === 'declined' || it.status === 'cancelled') return ['chip-gray', 'Anfrage abgelehnt'];
            return ['chip-warn', 'Neue Anfrage'];
        };
        box.innerHTML = items.map(it => {
            const [cls, txt] = label(it);
            const src = it.type === 'invoice' ? 'invoice' : it.type === 'request' ? 'request' : it.source;
            const badge = src === 'invoice' ? '<i class="pf pf-invoice">€</i>' : pfBadge(src);
            const right1 = [
                it.amount ? `<span class="meta">${ICON.euro}${formatCurrency(it.amount)}</span>` : '',
                it.nights ? `<span class="meta">${ICON.moon}${it.nights}</span>` : ''
            ].join('');
            const attrs = it.bookingId ? `data-bid="${it.bookingId}"` : it.type === 'request' ? 'data-goto="requests"' : it.type === 'invoice' ? 'data-goto="invoice"' : '';
            return `<button type="button" class="act-card" ${attrs}>
                <div class="up-line">${badge}<span class="chip ${cls}">${escapeHtml(txt)}</span>${it.type === 'invoice' && it.paid ? '<span class="chip chip-new">bezahlt</span>' : ''}<span class="push">${right1}</span></div>
                <div class="up-line"><span class="meta">${ICON.person}${it.name ? escapeHtml(it.name) : '<em>Name fehlt</em>'}</span>${it.checkin ? `<span class="meta push">${ICON.inn}${dateLong(it.checkin)}</span>` : ''}</div>
                <div class="up-line"><span class="meta muted">${ICON.home}${escapeHtml(it.type === 'invoice' ? 'Rechnung' : it.type === 'request' ? 'Webseite' : srcLabel(it.source || ''))}</span><span class="meta push muted">${relTime(it.at)}</span></div>
            </button>`;
        }).join('');
    }

    function renderCalAlerts() {
        const o = calHome.overview;
        const box = $('#cal-alerts');
        const sync = $('#cal-sync');
        if (!o) { box.innerHTML = ''; return; }
        const list = [];
        if (o.namesMissing > 0) list.push(`<button type="button" class="alert warn" data-goto="noname">${o.namesMissing} Buchung${o.namesMissing === 1 ? '' : 'en'} ohne Namen – jetzt eintragen</button>`);
        if (calHome.requests.length) list.push(`<button type="button" class="alert info" data-goto="requests">${calHome.requests.length} offene Anfrage${calHome.requests.length === 1 ? '' : 'n'} von der Webseite</button>`);
        if (o.addressIssues > 0) list.push(`<button type="button" class="alert warn" data-goto="addrcheck">${o.addressIssues} Anschrift${o.addressIssues === 1 ? '' : 'en'} vermutlich vertauscht – jetzt prüfen</button>`);
        if (o.openInvoices && o.openInvoices.count > 0) list.push(`<span class="alert">${o.openInvoices.count} offene Rechnung${o.openInvoices.count === 1 ? '' : 'en'} (${formatCurrency(o.openInvoices.total)})</span>`);
        (o.warnings || []).forEach(w => list.push(`<span class="alert ${w.type === 'overlap' || w.type === 'sync' ? 'bad' : 'warn'}">${escapeHtml(w.text)}</span>`));
        box.innerHTML = list.join('');
        if (o.sync && o.sync.at) {
            const mins = Math.max(0, Math.round((Date.now() - new Date(o.sync.at).getTime()) / 60000));
            const failed = (o.sync.feeds || []).filter(f => !f.ok).length;
            sync.textContent = `Portale abgefragt ${mins < 1 ? 'gerade eben' : mins < 90 ? `vor ${mins} Min.` : new Date(o.sync.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}${failed ? ' · Fehler' : ''}`;
        } else sync.textContent = 'Portale noch nicht abgefragt';
    }

    // ---- Details-Fenster zu einem Balken
    const tlPop = $('#tl-pop');
    function hideTlPop() { if (tlPop) { tlPop.hidden = true; tlPop.innerHTML = ''; } }

    function placePop(anchor) {
        tlPop.hidden = false;
        const r = anchor.getBoundingClientRect();
        const w = tlPop.offsetWidth, h = tlPop.offsetHeight;
        let left = Math.min(Math.max(8, r.left + Math.min(r.width, 240) / 2 - w / 2), window.innerWidth - w - 8);
        let top = r.bottom + 8;
        if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 8);
        tlPop.style.left = `${left}px`;
        tlPop.style.top = `${top}px`;
    }

    function showBookingPop(bk, anchor) {
        const today = calHome.today;
        const state = bk.state === 'inhouse' ? 'Im Haus' : bk.state === 'departing' ? 'Reist heute ab' : bk.state === 'past' ? 'Beendet' : bk.checkin === today ? 'Reist heute an' : 'Bevorstehend';
        tlPop.innerHTML = `
            <div class="pop-head">${pfBadge(bk.source)}<strong class="pop-name">${bk.name ? escapeHtml(bk.name) : '<em>Name fehlt</em>'}</strong><button type="button" class="pop-x" data-pop="close" aria-label="Schließen">✕</button></div>
            <dl class="pop-dl">
                <dt>Zeitraum</dt><dd>${dateLong(bk.checkin)} – ${dateLong(bk.checkout)}</dd>
                <dt>Dauer</dt><dd>${nightsTxt(bk.nights)}</dd>
                <dt>Quelle</dt><dd>${escapeHtml(srcLabel(bk.source))}${bk.manualEntry ? ' · selbst eingetragen' : ''}</dd>
                <dt>Status</dt><dd>${state}</dd>
                <dt>Türcode</dt><dd>${bk.hasCode ? (bk.pin ? `<code>${escapeHtml(bk.pin)}</code>` : 'angelegt') + (bk.arrivedAt ? ' · genutzt' : '') : 'kein Code'}</dd>
                ${bk.guestCode ? `<dt>Gastcode</dt><dd><code>${escapeHtml(bk.guestCode)}</code></dd>` : ''}
                ${bk.guestEmail ? `<dt>E-Mail</dt><dd>${escapeHtml(bk.guestEmail)}</dd>` : ''}
                ${bk.guestPhone ? `<dt>Telefon</dt><dd>${escapeHtml(bk.guestPhone)}</dd>` : ''}
                ${bk.guestAddress ? `<dt>Anschrift</dt><dd>${escapeHtml(bk.guestAddress).replace(/\n/g, ', ')}</dd>` : ''}
                ${bk.state !== 'past' && canDo('bookings', 'edit') ? `<dt>Sprache</dt><dd><select class="pop-lang" data-pop-lang aria-label="Sprache der Gäste-App, des Fernsehers und der Gästenachrichten">
                    <option value="">Automatisch</option>${Object.entries(GUEST_LANGS).map(([k, v]) => `<option value="${k}"${bk.lang === k ? ' selected' : ''}>${v}</option>`).join('')}</select></dd>` : ''}
                <dt>Meldeschein</dt><dd>${bk.meldescheinId ? 'ausgefüllt ✓' : bk.state === 'past' ? '–' : 'fehlt noch'}</dd>
                ${bk.voucherCode ? `<dt>Gutschein</dt><dd><code>${escapeHtml(bk.voucherCode)}</code> eingelöst</dd>` : ''}
            </dl>
            <div class="pop-actions">
                <button type="button" class="pill" data-pop="name">${bk.needsName ? 'Namen eintragen' : 'Name ändern'}</button>
                <button type="button" class="pill" data-pop="invoice">Rechnung erstellen</button>
                ${bk.meldescheinId ? '<button type="button" class="pill" data-pop="meldeschein">Meldeschein</button>' : ''}
                ${bk.state !== 'past' ? `<button type="button" class="pill" data-pop="doorcode">${bk.hasCode ? 'Türcode bearbeiten' : 'Türcode anlegen'}</button>` : ''}
                ${bk.state !== 'past' && bk.guestCode ? '<button type="button" class="pill" data-pop="guestlink">Gastlink kopieren</button>' : ''}
                <button type="button" class="pill" data-pop="chat">Nachricht</button>
                ${bk.name && canDo('vouchers', 'edit') ? '<button type="button" class="pill" data-pop="voucher">Gutschein schenken</button>' : ''}
                ${canDo('bookings', 'edit') ? '<button type="button" class="pill" data-pop="print">Ausdrucken</button>' : ''}
                ${bk.manualEntry ? '<button type="button" class="pill pill-danger" data-pop="delete">Löschen</button>' : ''}
            </div>`;
        tlPop.dataset.bid = bk.id;
        delete tlPop.dataset.rid;
        placePop(anchor);
        const langSel = tlPop.querySelector('[data-pop-lang]');
        if (langSel) {
            // What "Automatisch" means for this guest right now
            apiJson(`/api/bookings/${bk.id}/lang`).then(d => {
                if (!d || !d.success || !langSel.isConnected) return;
                const auto = d.pick || d.auto;
                langSel.options[0].textContent = auto ? `Automatisch · ${GUEST_LANGS[auto]}` : 'Automatisch · Browser';
                langSel.title = auto ? (d.pick ? 'Vom Gast auf „Meine Buchung“ gewählt' : `Erkannt aus ${d.from}`) : 'Keine Angaben zum Gast: Meine Buchung nimmt die Sprache des Browsers, Fernseher und Nachrichten Deutsch';
            }).catch(() => { });
            langSel.addEventListener('change', async () => {
                const d = await apiJson(`/api/bookings/${bk.id}/lang`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: langSel.value }) }).catch(() => null);
                if (d && d.success) { bk.lang = langSel.value; showToast(langSel.value ? `Sprache: ${GUEST_LANGS[langSel.value]}` : 'Sprache wieder automatisch', 'success'); }
                else showToast((d && d.error) || 'Speichern fehlgeschlagen', 'error');
            });
        }
    }
    const GUEST_LANGS = { de: 'Deutsch', en: 'Englisch', nl: 'Niederländisch', pl: 'Polnisch' };

    function showRequestPop(rq, anchor) {
        tlPop.innerHTML = `
            <div class="pop-head">${pfBadge('request')}<strong class="pop-name">${escapeHtml(rq.name)}</strong><button type="button" class="pop-x" data-pop="close" aria-label="Schließen">✕</button></div>
            <dl class="pop-dl">
                <dt>Zeitraum</dt><dd>${dateLong(rq.checkin)} – ${dateLong(rq.checkout)}</dd>
                <dt>Dauer</dt><dd>${nightsTxt(rq.nights)}</dd>
                <dt>Gäste</dt><dd>${rq.adults || 1} Erw.${rq.children ? ` · ${rq.children} Kinder` : ''}</dd>
                ${rq.price_total ? `<dt>Preis</dt><dd>${formatCurrency(rq.price_total)}</dd>` : ''}
                ${rq.voucher_code ? `<dt>Gutschein</dt><dd>${escapeHtml(rq.voucher_code)} (−${formatCurrency(rq.voucher_discount || 0)})</dd>` : ''}
                ${rq.conflict ? `<dt>Achtung</dt><dd class="bad">überschneidet sich mit ${escapeHtml(rq.conflict.source)}</dd>` : ''}
            </dl>
            <div class="pop-actions"><button type="button" class="pill pill-primary" data-pop="request">Anfrage bearbeiten</button></div>`;
        tlPop.dataset.rid = rq.id;
        delete tlPop.dataset.bid;
        placePop(anchor);
    }

    function openRequests() {
        switchView('website');
        setSiteTab('requests');
    }

    if (viewCalendar) {
        viewCalendar.addEventListener('click', e => {
            const goto = e.target.closest('[data-goto]');
            if (goto) {
                const g = goto.dataset.goto;
                if (g === 'requests') return openRequests();
                if (g === 'invoice') return switchView('invoice');
                if (g === 'addrcheck') return openAddressCheck();
                if (g === 'noname') { bookingsFilter = 'noname'; return switchView('bookings'); }
            }
            const bEl = e.target.closest('[data-bid]');
            if (bEl) {
                const bk = calHome.bookings.find(x => String(x.id) === bEl.dataset.bid);
                if (bk) { e.stopPropagation(); return showBookingPop(bk, bEl); }
            }
            const rEl = e.target.closest('[data-rid]');
            if (rEl) {
                const rq = calHome.requests.find(x => String(x.id) === rEl.dataset.rid);
                if (rq) { e.stopPropagation(); return showRequestPop(rq, rEl); }
            }
            const cell = e.target.closest('.tl-row[data-row="unit"] .tl-cell');
            if (cell && cell.dataset.day >= calHome.today) { e.stopPropagation(); openNewBooking(cell.dataset.day); return; }
            const tog = e.target.closest('.panel-toggle');
            if (tog) tog.closest('.panel').classList.toggle('collapsed');
        });

        tlPop.addEventListener('click', async e => {
            const btn = e.target.closest('[data-pop]');
            if (!btn) return;
            e.stopPropagation();
            const act = btn.dataset.pop;
            if (act === 'close') return hideTlPop();
            if (act === 'request') { hideTlPop(); return openRequests(); }
            const bk = calHome.bookings.find(x => String(x.id) === tlPop.dataset.bid);
            if (!bk) return hideTlPop();
            if (act === 'invoice') { hideTlPop(); return invoiceFromBooking(bk); }
            if (act === 'guestlink') return copyGuestMessage(bk);
            if (act === 'chat') { hideTlPop(); return chatWithBooking(bk); }
            if (act === 'meldeschein') { hideTlPop(); return window.open(`/api/meldescheine/${bk.meldescheinId}/druck`, '_blank', 'noopener'); }
            if (act === 'doorcode') { hideTlPop(); return openDoorCode(bk); }
            if (act === 'print') {
                const d = await apiJson(`/api/bookings/${bk.id}/print`, { method: 'POST' }).catch(() => null);
                if (d && d.success) showToast('Druckauftrag angelegt, die TV-Box druckt in etwa einer Minute', 'success');
                else showToast((d && d.error) || 'Drucken hat nicht geklappt', 'error');
                return;
            }
            if (act === 'voucher') { hideTlPop(); return openVoucherModal(null, { guestId: bk.guestId, guestName: bk.name }); }
            if (act === 'delete') {
                if (!confirm(`Buchung von ${bk.name || 'diesem Gast'} (${fmtDEfull(bk.checkin)} – ${fmtDEfull(bk.checkout)}) löschen?${bk.hasCode ? ' Der Türcode wird ebenfalls gelöscht.' : ''}`)) return;
                const d = await apiJson(`/api/bookings/${bk.id}`, { method: 'DELETE' }).catch(() => null);
                if (d && d.success) { showToast('Buchung gelöscht', 'success'); hideTlPop(); loadCalendarHome(); }
                else showToast((d && d.error) || 'Löschen fehlgeschlagen', 'error');
                return;
            }
            if (act === 'name') {
                const nameEl = tlPop.querySelector('.pop-name');
                nameEl.innerHTML = `<input type="text" maxlength="80" placeholder="Vor- und Nachname" value="${escapeHtml(bk.name || '').replace(/"/g, '&quot;')}">`;
                const input = nameEl.querySelector('input');
                input.focus();
                input.addEventListener('keydown', async ev => {
                    if (ev.key === 'Escape') return showBookingPop(bk, btn);
                    if (ev.key !== 'Enter') return;
                    const name = input.value.trim();
                    if (name.length < 2) return;
                    const d = await apiJson(`/api/bookings/${bk.id}/guest`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }).catch(() => null);
                    if (d && d.success) { showToast('Name gespeichert' + (d.nukiRenamed ? ' – Türcode umbenannt' : ''), 'success'); hideTlPop(); loadCalendarHome(); }
                    else showToast((d && d.error) || 'Speichern fehlgeschlagen', 'error');
                });
            }
        });
        document.addEventListener('click', e => { if (!tlPop.hidden && !tlPop.contains(e.target)) hideTlPop(); });
        document.addEventListener('keydown', e => { if (e.key === 'Escape') hideTlPop(); });
        $('#tl-scroll').addEventListener('scroll', hideTlPop, { passive: true });

        const tlGo = fn => { fn(); hideTlPop(); renderTimeline(); };
        $('#tl-prev').addEventListener('click', () => tlGo(() => { tlStart = ymdAdd(tlStart, -14); }));
        $('#tl-next').addEventListener('click', () => tlGo(() => { tlStart = ymdAdd(tlStart, 14); }));
        $('#tl-today').addEventListener('click', () => tlGo(() => { tlStart = ymdAdd(calHome.today, -3); $('#tl-scroll').scrollLeft = 0; }));
        $('#tl-month').addEventListener('change', e => { if (e.target.value) tlGo(() => { tlStart = `${e.target.value}-01`; $('#tl-scroll').scrollLeft = 0; }); });

        $('#cal-sync-btn').addEventListener('click', async e => {
            const btn = e.currentTarget;
            btn.disabled = true;
            const old = btn.textContent;
            btn.textContent = 'Frage ab …';
            try {
                const d = await apiJson('/api/ical/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                if (d.success) showToast('Kalender abgefragt' + (d.newCount ? ` – ${d.newCount} neue Buchung(en)` : ''), 'success');
                else showToast(d.error || 'Abfrage fehlgeschlagen', 'error');
            } catch (err) { showToast('Abfrage fehlgeschlagen', 'error'); }
            btn.disabled = false;
            btn.textContent = old;
            loadCalendarHome();
        });
    }

    // ---- Buchung eintragen
    const modalNewBooking = $('#modal-new-booking');
    let nbForce = false;

    function nbUpdateNights() {
        const a = $('#nb-checkin').value, b = $('#nb-checkout').value;
        const n = a && b ? nightsBetweenYmd(a, b) : 0;
        $('#nb-nights').textContent = n > 0 ? nightsTxt(n) : '';
    }

    async function nbCheckVoucher() {
        const info = $('#nb-voucher-info');
        const code = $('#nb-voucher').value.trim();
        if (!code) { info.hidden = true; return; }
        const q = new URLSearchParams({ code, checkin: $('#nb-checkin').value, checkout: $('#nb-checkout').value });
        const d = await apiJson(`/api/vouchers/check?${q}`).catch(() => null);
        info.hidden = false;
        info.classList.toggle('bad', !(d && d.success));
        info.textContent = d && d.success
            ? `✓ ${d.label}${d.voucher.guestName ? ` für ${d.voucher.guestName}` : ''}${d.discount ? ` · entspricht ${formatCurrency(d.discount)}` : ''}`
            : `✗ ${(d && d.error) || 'Code konnte nicht geprüft werden'}`;
    }

    function openNewBooking(day) {
        if (!modalNewBooking) return;
        hideTlPop();
        $('#nb-form').reset();
        $('#nb-pin').checked = true;
        $('#nb-time').value = '';
        $('#nb-time-wrap').hidden = false;
        const from = day || calHome.today || berlinYmd();
        $('#nb-checkin').value = from;
        $('#nb-checkout').value = ymdAdd(from, 1);
        $('#nb-msg').hidden = true;
        $('#nb-voucher-info').hidden = true;
        nbForce = false;
        $('#btn-save-new-booking').textContent = 'Buchung speichern';
        nbUpdateNights();
        modalNewBooking.style.display = 'flex';
        setTimeout(() => $('#nb-name').focus(), 50);
    }
    const closeNewBooking = () => { modalNewBooking.style.display = 'none'; };

    if (modalNewBooking) {
        $('#btn-new-booking').addEventListener('click', () => openNewBooking());
        $('#btn-close-new-booking').addEventListener('click', closeNewBooking);
        $('#btn-cancel-new-booking').addEventListener('click', closeNewBooking);
        modalNewBooking.addEventListener('click', e => { if (e.target === modalNewBooking) closeNewBooking(); });
        ['#nb-checkin', '#nb-checkout'].forEach(sel => $(sel).addEventListener('change', () => {
            if (sel === '#nb-checkin' && $('#nb-checkout').value <= $('#nb-checkin').value) $('#nb-checkout').value = ymdAdd($('#nb-checkin').value, 1);
            nbForce = false;
            $('#btn-save-new-booking').textContent = 'Buchung speichern';
            nbUpdateNights();
            nbCheckVoucher();
        }));
        let nbVoucherTimer = null;
        $('#nb-pin').addEventListener('change', () => { $('#nb-time-wrap').hidden = !$('#nb-pin').checked; });
        $('#nb-voucher').addEventListener('input', () => { clearTimeout(nbVoucherTimer); nbVoucherTimer = setTimeout(nbCheckVoucher, 450); });
        $('#nb-form').addEventListener('submit', async e => {
            e.preventDefault();
            const msg = $('#nb-msg');
            const btn = $('#btn-save-new-booking');
            const body = {
                name: $('#nb-name').value.trim(), email: $('#nb-email').value.trim(), phone: $('#nb-phone').value.trim(),
                checkin: $('#nb-checkin').value, checkout: $('#nb-checkout').value, note: $('#nb-note').value.trim(),
                createPin: $('#nb-pin').checked, force: nbForce, voucherCode: $('#nb-voucher').value.trim(),
                doorTime: $('#nb-time').value || ''
            };
            btn.disabled = true;
            try {
                const res = await fetch('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                const d = await res.json();
                if (d.success) {
                    closeNewBooking();
                    showToast(`Buchung gespeichert${d.pin ? ` – Türcode ${d.pin}` : ''}${d.voucher ? ` – Gutschein ${d.voucher.code} eingelöst` : ''}`, 'success', 5000);
                    if (d.pinError) showToast(`Türcode nicht angelegt: ${d.pinError}`, 'error', 6000);
                    tlStart = ymdAdd(body.checkin, -3);
                    if (currentView === 'calendar') loadCalendarHome(); else switchView('calendar');
                } else {
                    msg.hidden = false;
                    msg.textContent = d.error || 'Speichern fehlgeschlagen';
                    if (d.conflict) { nbForce = true; btn.textContent = 'Trotzdem speichern'; }
                }
            } catch (err) {
                msg.hidden = false;
                msg.textContent = 'Keine Verbindung zum Server.';
            }
            btn.disabled = false;
        });
    }

    // ---- Türcode einer Buchung bearbeiten (Name + Gültigkeit direkt im Nuki-Schloss)
    const modalDoorCode = $('#modal-door-code');
    let dcBooking = null, dcCreate = false;
    let dcTimes = { from: '', until: '', def: '', doorTime: null, site: '' };
    // What the guest will see: a chosen start time is also the guest's check-in time; the default keeps the normal one
    function dcTimeHint() {
        const t = $('#dc-from-time').value;
        const changed = t && t !== dcTimes.from;
        let guest;
        if (changed) guest = t === dcTimes.def ? (dcTimes.site ? `normale Check-in-Zeit (${dcTimes.site} Uhr)` : 'normale Check-in-Zeit') : `Check-in ab ${t} Uhr`;
        else guest = dcTimes.doorTime ? `Check-in ab ${dcTimes.doorTime} Uhr` : (dcTimes.site ? `normale Check-in-Zeit (${dcTimes.site} Uhr)` : 'normale Check-in-Zeit');
        $('#dc-time-hint').textContent = `Standard für neue Codes: ${dcTimes.def} Uhr. Der Gast sieht auf „Meine Buchung“: ${guest}.`;
    }
    const closeDoorCode = () => { if (modalDoorCode) modalDoorCode.style.display = 'none'; };
    async function openDoorCode(bk) {
        if (!modalDoorCode) return;
        dcBooking = bk;
        const msg = $('#dc-msg');
        msg.hidden = true;
        $('#dc-pin').textContent = 'Lade Türcode aus dem Nuki-Schloss …';
        $('#dc-name').value = '';
        $('#dc-from').value = bk.checkin;
        $('#dc-until').value = bk.checkout;
        $('#dc-from-time').value = '';
        $('#dc-until-time').value = '';
        $('#dc-time-hint').textContent = '';
        dcTimes = { from: '', until: '', def: '', doorTime: null, site: '' };
        $('#btn-save-door-code').disabled = true;
        $('#btn-save-door-code').textContent = 'Speichern';
        modalDoorCode.style.display = 'flex';
        const d = await apiJson(`/api/bookings/${bk.id}/nuki`).catch(e => ({ success: false, error: e.message }));
        if (!d || !d.success) {
            $('#dc-pin').textContent = '';
            msg.hidden = false;
            msg.textContent = (d && d.error) || 'Türcode konnte nicht geladen werden.';
            return;
        }
        dcCreate = !d.hasCode;
        $('#dc-title').textContent = dcCreate ? 'Türcode anlegen' : 'Türcode bearbeiten';
        $('#dc-hint').textContent = dcCreate
            ? (d.lost ? `Der bisherige Code ${d.pin || ''} ist nicht mehr im Schloss. Es wird ein neuer Code angelegt.` : 'Für diese Buchung gibt es noch keinen Türcode. Es wird ein neuer Code angelegt.')
            : 'Der vorhandene Code wird direkt im Nuki-Schloss geändert. Die Ziffern bleiben gleich, es entsteht kein zweiter Code.';
        $('#dc-pin').innerHTML = d.hasCode ? `Code: <code>${escapeHtml(d.pin)}</code>${d.enabled === false ? ' · <span class="bad">deaktiviert</span>' : ''}` : '';
        $('#dc-name').value = d.hasCode ? (d.name || d.suggestedName) : d.suggestedName;
        $('#dc-from').value = (d.hasCode && d.from) || d.checkin;
        $('#dc-until').value = (d.hasCode && d.until) || d.checkout;
        dcTimes = {
            from: (d.hasCode && d.fromTime) || d.doorTime || d.defaultTime || '11:00',
            until: (d.hasCode && d.untilTime) || '', def: d.defaultTime || '11:00', doorTime: d.doorTime || null, site: d.siteCheckinTime || ''
        };
        $('#dc-from-time').value = dcTimes.from;
        $('#dc-until-time').value = dcTimes.until;
        dcTimeHint();
        $('#dc-also-wrap').hidden = !d.editableBooking;
        $('#dc-also').checked = true;
        $('#btn-save-door-code').disabled = false;
        setTimeout(() => $('#dc-name').focus(), 50);
    }
    if (modalDoorCode) {
        $('#btn-close-door-code').addEventListener('click', closeDoorCode);
        $('#btn-cancel-door-code').addEventListener('click', closeDoorCode);
        modalDoorCode.addEventListener('click', e => { if (e.target === modalDoorCode) closeDoorCode(); });
        $('#dc-from').addEventListener('change', () => {
            if ($('#dc-until').value <= $('#dc-from').value) $('#dc-until').value = ymdAdd($('#dc-from').value, 1);
        });
        $('#dc-from-time').addEventListener('input', dcTimeHint);
        $('#dc-form').addEventListener('submit', async e => {
            e.preventDefault();
            if (!dcBooking) return;
            const msg = $('#dc-msg');
            const btn = $('#btn-save-door-code');
            const body = {
                name: $('#dc-name').value.trim(), from: $('#dc-from').value, until: $('#dc-until').value,
                alsoBooking: !$('#dc-also-wrap').hidden && $('#dc-also').checked, createIfMissing: dcCreate
            };
            // Only a changed time is sent: renaming a code keeps the guest's check-in time as it is.
            // Back to the default time = the guest sees the normal check-in time again.
            const ft = $('#dc-from-time').value, ut = $('#dc-until-time').value;
            if (ft && (ft !== dcTimes.from || dcCreate)) {
                if (ft === dcTimes.def) { body.resetTime = true; if (!dcCreate) body.fromTime = ft; } else body.fromTime = ft;
            }
            if (ut && ut !== dcTimes.until) body.untilTime = ut;
            btn.disabled = true;
            msg.hidden = true;
            try {
                const res = await fetch(`/api/bookings/${dcBooking.id}/nuki`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                const d = await res.json();
                if (d.success) {
                    closeDoorCode();
                    showToast(d.created ? `Türcode ${d.pin} angelegt` : `Türcode ${d.pin} geändert`, 'success', 5000);
                    if (currentView === 'calendar') loadCalendarHome();
                } else {
                    msg.hidden = false;
                    msg.textContent = d.error || 'Speichern fehlgeschlagen';
                    if (d.missing) { dcCreate = true; btn.textContent = 'Neuen Code anlegen'; }
                }
            } catch (err) {
                msg.hidden = false;
                msg.textContent = 'Keine Verbindung zum Server.';
            }
            btn.disabled = false;
        });
    }

    // ---- Suche in der Kopfzeile
    const topSearch = $('#topbar-search');
    if (topSearch) {
        let tsTimer = null;
        const runSearch = () => {
            const q = topSearch.value.trim();
            if (!q && currentView !== 'bookings') return;
            bookingsQuery = q;
            bookingsFilter = q ? 'all' : 'upcoming';
            const inner = $('#bookings-search');
            if (inner) inner.value = q;
            if (bookingsMode === 'calendar') setBookingsMode('list');
            if (currentView !== 'bookings') switchView('bookings'); else loadBookings();
        };
        topSearch.addEventListener('input', () => { clearTimeout(tsTimer); tsTimer = setTimeout(runSearch, 300); });
        topSearch.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(tsTimer); runSearch(); } });
    }

    // ---- Seitenleiste: Gruppen und Einklappen
    function syncNavGroups() {
        $$('.nav-group').forEach(g => {
            const hasActive = !!g.querySelector('.sidebar-item.active');
            if (hasActive) g.classList.add('open');
            g.classList.toggle('has-active', hasActive);
            g.querySelector('.nav-group-toggle').setAttribute('aria-expanded', g.classList.contains('open'));
        });
    }
    $$('.nav-group-toggle').forEach(t => t.addEventListener('click', () => {
        const g = t.closest('.nav-group');
        if (appWrapper.classList.contains('nav-collapsed')) appWrapper.classList.remove('nav-collapsed');
        g.classList.toggle('open');
        t.setAttribute('aria-expanded', g.classList.contains('open'));
    }));
    const navCollapseBtn = $('#btn-nav-collapse');
    try { if (localStorage.getItem('navCollapsed') === '1' && window.innerWidth > 768) appWrapper.classList.add('nav-collapsed'); } catch (e) { /* ignore */ }
    if (navCollapseBtn) navCollapseBtn.addEventListener('click', () => {
        const on = appWrapper.classList.toggle('nav-collapsed');
        try { localStorage.setItem('navCollapsed', on ? '1' : '0'); } catch (e) { /* ignore */ }
    });

    // ---- Darstellung: Hell / Dunkel / Automatisch (je Benutzer gespeichert, Gerät merkt sich die letzte Wahl)
    const THEME_KEY = 'adminTheme';
    const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    let themePref = 'auto';
    try { themePref = localStorage.getItem(THEME_KEY) || 'auto'; } catch (e) { /* ignore */ }

    function isDarkTheme() { return document.documentElement.getAttribute('data-theme') === 'dark'; }

    function applyTheme(pref) {
        themePref = ['light', 'dark', 'auto'].includes(pref) ? pref : 'auto';
        const dark = themePref === 'dark' || (themePref === 'auto' && !!(darkQuery && darkQuery.matches));
        const changed = isDarkTheme() !== dark;
        document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
        try { localStorage.setItem(THEME_KEY, themePref); } catch (e) { /* ignore */ }
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', dark ? '#161c25' : '#ffffff');
        document.querySelectorAll('#theme-menu [data-theme-pref]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.themePref === themePref)));
        if (changed) restyleCharts();
    }

    /** Farben für Chart.js aus den CSS-Variablen (hell oder dunkel) */
    function chartColors() {
        const cs = getComputedStyle(document.documentElement);
        const v = (n, f) => (cs.getPropertyValue(n) || '').trim() || f;
        return { text: v('--chart-text', '#6b7385'), grid: v('--chart-grid', '#e4e7ee'), bar: v('--chart-bar', '#2b62e3'), bar2: v('--chart-bar-2', '#c4b8a5') };
    }
    window.chartColors = chartColors;

    function setChartDefaults() {
        if (!window.Chart) return;
        const c = chartColors();
        Chart.defaults.color = c.text;
        Chart.defaults.borderColor = c.grid;
    }

    // Bereits gezeichnete Diagramme an die neue Darstellung anpassen
    function restyleCharts() {
        if (!window.Chart) return;
        setChartDefaults();
        const c = chartColors();
        [window.myRevenueChart, window.myReviewRevenueChart, window.myReviewChart].forEach(ch => {
            if (!ch) return;
            Object.values(ch.options.scales || {}).forEach(sc => {
                if (sc.ticks) sc.ticks.color = c.text;
                if (sc.grid) sc.grid.color = c.grid;
                if (sc.border) sc.border.color = c.grid;
                if (sc.title) sc.title.color = c.text;
            });
            if (ch.options.plugins && ch.options.plugins.legend && ch.options.plugins.legend.labels) ch.options.plugins.legend.labels.color = c.text;
            ch.data.datasets.forEach((ds, i) => { ds.backgroundColor = i === 0 ? c.bar : c.bar2; });
            ch.update('none');
        });
    }

    applyTheme(themePref);
    if (darkQuery) {
        const onSystemChange = () => { if (themePref === 'auto') applyTheme('auto'); };
        if (darkQuery.addEventListener) darkQuery.addEventListener('change', onSystemChange);
        else if (darkQuery.addListener) darkQuery.addListener(onSystemChange);
    }

    (function initThemeSwitch() {
        const btn = $('#theme-btn');
        const menu = $('#theme-menu');
        if (!btn || !menu) return;
        const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const open = menu.hidden;
            menu.hidden = !open;
            btn.setAttribute('aria-expanded', String(open));
        });
        menu.addEventListener('click', (e) => {
            const b = e.target.closest('[data-theme-pref]');
            if (!b) return;
            applyTheme(b.dataset.themePref);
            close();
            fetch('/api/me/theme', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: themePref }) }).catch(() => { });
        });
        document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.theme-switch')) close(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) close(); });
    })();

    // ---- Benutzername oben rechts
    async function loadTopbarUser() {
        try {
            const d = await apiJson('/api/me');
            const u = d && d.user;
            const name = typeof u === 'string' ? u : (u && (u.username || u.name)) || '';
            const el = $('#topbar-user');
            if (el) el.textContent = name;
            // Darstellung des Benutzers übernehmen (z. B. auf einem neuen Gerät)
            if (u && typeof u === 'object' && u.theme && u.theme !== themePref) applyTheme(u.theme);
        } catch (e) { /* ignore */ }
    }

    // =======================
    // Gäste-Webseite (Anfragen, Inhalte, Einrichtung)
    // =======================
    let siteTab = 'requests';
    let siteData = null;
    let siteRequests = [];

    async function copyText(text) {
        try { await navigator.clipboard.writeText(text); return true; } catch (e) {
            const ta = document.createElement('textarea');
            ta.value = text; document.body.appendChild(ta); ta.select();
            const ok = document.execCommand('copy'); ta.remove(); return ok;
        }
    }

    async function copyGuestMessage(b) {
        try {
            const d = await apiJson(`/api/site/guest-message/${b.id}`);
            if (!d.success) return showToast('Gastlink nicht verfügbar', 'error');
            if (await copyText(d.text)) showToast(`Nachricht mit Code ${d.code} kopiert – im Portal-Chat einfügen`, 'success', 5000);
            else window.prompt('Nachricht kopieren:', d.text);
        } catch (e) { showToast('Gastlink nicht verfügbar', 'error'); }
    }

    async function refreshSiteBadge() {
        try {
            const d = await apiJson('/api/site/requests');
            const badge = $('#website-badge');
            if (!badge || !d.success) return;
            badge.textContent = d.pending;
            badge.hidden = !d.pending;
            siteRequests = d.requests;
        } catch (e) { /* badge stays */ }
    }
    setInterval(() => { if (!document.hidden && appWrapper.classList.contains('authenticated')) refreshSiteBadge(); }, 60000);

    function setSiteTab(tab) {
        siteTab = tab;
        $$('#website-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        $$('#view-website .site-pane').forEach(p => { p.style.display = p.dataset.pane === tab ? 'flex' : 'none'; });
        if (tab === 'meldescheine') loadMeldescheine();
        if (tab === 'live') loadLive();
        if (tab === 'arrival') loadArrival();
        if (tab === 'wifi') loadWifi();
    }
    $$('#website-tabs button').forEach(b => b.addEventListener('click', () => setSiteTab(b.dataset.tab)));

    async function loadWebsite() {
        setSiteTab(siteTab);
        loadSiteRequests();
        loadDoorCard();
        loadEmergencyCard();
        try {
            const d = await apiJson('/api/site/settings');
            if (!d.success) return;
            siteData = d.site;
            fillSiteForm(d);
            loadSiteVideo();
        } catch (e) { showToast('Webseiten-Einstellungen konnten nicht geladen werden', 'error'); }
    }

    const SITE_FIELDS = {
        title: '#site-title', tagline: '#site-tagline', description: '#site-description', features: '#site-features',
        location: '#site-location', house_rules: '#site-house-rules', arrival_info: '#site-arrival-info',
        imprint: '#site-imprint', privacy: '#site-privacy', public_url: '#site-public-url',
        max_guests: '#site-max-guests', min_nights: '#site-min-nights', lead_days: '#site-lead-days',
        checkin_time: '#site-checkin', checkout_time: '#site-checkout', pin_days: '#site-pin-days', payment_info: '#site-payment-info',
        testimonials: '#site-testimonials', bedrooms: '#site-bedrooms', size_sqm: '#site-size',
        wifi_name: '#site-wifi-name', wifi_password: '#site-wifi-password', parking: '#site-parking', guide: '#site-guide',
        guest_invoice: '#site-guest-invoice', meldeschein: '#site-meldeschein'
    };
    const SITE_CHECKS = { enabled: '#site-enabled', show_bank: '#site-show-bank', show_contact: '#site-show-contact' };

    function fillSiteForm(d) {
        const s = d.site;
        Object.entries(SITE_FIELDS).forEach(([k, sel]) => { const el = $(sel); if (el) el.value = s[k] == null ? '' : s[k]; });
        Object.entries(SITE_CHECKS).forEach(([k, sel]) => { const el = $(sel); if (el) el.checked = !!s[k]; });
        const base = s.public_url ? s.public_url.replace(/\/gast$/, '') : location.origin;
        $('#site-ical-url').value = base + d.icalPath;
        $('#site-link').href = s.public_url ? s.public_url + '/' : '/gast/';
        $('#site-smtp-hint').textContent = d.smtpReady
            ? 'E-Mails an Gäste (Eingangsbestätigung, Zusage, Absage) werden über dein SMTP-Konto verschickt.'
            : 'Hinweis: Ohne E-Mail-Einstellungen (SMTP) bekommen Gäste keine E-Mails. Sie sehen den Stand dann nur auf der Webseite.';
        renderSitePhotos();
        fillSiteExtras(s);
    }

    function renderSitePhotos() {
        const photos = (siteData && siteData.photos) || [];
        $('#site-photos').innerHTML = photos.length ? photos.map((f, i) => `
            <div class="site-photo${i === 0 ? ' cover' : ''}" data-file="${escapeHtml(f)}">
                <img src="/api/site/photo/${encodeURIComponent(f)}" alt="">
                <div class="site-photo-actions">
                    ${i > 0 ? '<button type="button" class="btn-mini" data-ph="up" title="Nach vorne">◀</button>' : '<span></span>'}
                    <button type="button" class="btn-mini" data-ph="del" title="Löschen">✕</button>
                </div>
            </div>`).join('') : '<div class="text-muted" style="font-size:.85rem">Noch keine Bilder.</div>';
    }

    $('#site-photos').addEventListener('click', async e => {
        const btn = e.target.closest('[data-ph]');
        if (!btn) return;
        const file = btn.closest('.site-photo').dataset.file;
        let d;
        if (btn.dataset.ph === 'del') {
            if (!confirm('Bild löschen?')) return;
            d = await apiJson(`/api/site/photos/${encodeURIComponent(file)}`, { method: 'DELETE' });
        } else {
            const order = siteData.photos.slice();
            const i = order.indexOf(file);
            [order[i - 1], order[i]] = [order[i], order[i - 1]];
            d = await apiJson('/api/site/photos/order', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photos: order }) });
        }
        if (d && d.success) { siteData.photos = d.photos; renderSitePhotos(); }
        else showToast('Aktion fehlgeschlagen', 'error');
    });

    $('#site-photo-input').addEventListener('change', async e => {
        for (const file of Array.from(e.target.files || [])) {
            const fd = new FormData();
            fd.append('photo', file);
            try {
                const d = await apiJson('/api/site/photos', { method: 'POST', body: fd });
                if (d.success) { siteData.photos = d.photos; renderSitePhotos(); }
                else showToast(d.error || 'Upload fehlgeschlagen', 'error');
            } catch (x) { showToast('Upload fehlgeschlagen', 'error'); }
        }
        e.target.value = '';
    });

    // Background video of the apartment (site-video.js): chunked upload, server converts it with ffmpeg
    let siteVideo = null;
    let siteVideoTimer = null;
    const mb = n => `${(n / 1048576).toLocaleString('de-DE', { maximumFractionDigits: n < 10485760 ? 1 : 0 })} MB`;

    function videoProgress(pct, text) {
        const box = $('#site-video-progress');
        box.hidden = pct == null;
        if (pct == null) return;
        $('#site-video-bar').style.width = `${Math.max(2, Math.min(100, pct))}%`;
        $('#site-video-step').textContent = text || '';
    }

    function renderSiteVideo(d) {
        siteVideo = d;
        const v = d.video || {};
        const job = d.job;
        const busy = job && job.state === 'processing';
        const prev = $('#site-video-preview');
        const cur = prev.dataset.url || '';
        if (v.url !== cur) {
            prev.dataset.url = v.url || '';
            prev.innerHTML = v.url
                ? `<video src="${escapeHtml(v.url)}" ${v.posterUrl ? `poster="${escapeHtml(v.posterUrl)}"` : ''} muted loop autoplay playsinline style="${v.baked ? '' : `filter:blur(${Number(v.blur) || 0}px);transform:scale(1.08)`}"></video>`
                + `<span class="site-video-meta">${[v.duration ? `${v.duration} s` : '', v.size ? mb(v.size) : ''].filter(Boolean).join(' · ')}</span>`
                : '<div class="site-video-empty">Noch kein Video. Ohne Video zeigen die Seiten wie bisher das Titelbild.</div>';
            const vid = prev.querySelector('video');
            if (vid) { vid.muted = true; vid.play().catch(() => { }); }
        }
        $('#site-video-del').hidden = !v.url || busy;
        $('#site-video-opts').hidden = !v.url;
        $('#site-video-pick').style.display = busy ? 'none' : 'inline-block';
        $('#site-video-pick').firstChild.textContent = v.url ? 'Anderes Video hochladen' : 'Video hochladen';
        $('#site-video-blur').value = v.blur;
        $('#site-video-blur-val').textContent = `(${Number(v.blur) ? v.blur : 'aus'})`;
        $('#site-video-blur').disabled = !!busy;
        $('#site-video-on-site').checked = !!v.on_site;
        $('#site-video-on-account').checked = !!v.on_account;
        $('#site-video-on-tv').checked = !!v.on_tv;
        $('#site-video-phones').checked = !!v.phones;
        clearTimeout(siteVideoTimer);
        if (busy) {
            const steps = { master: 'Video wird umgewandelt', blur: 'Unschärfe wird eingerechnet', poster: 'Standbild wird erstellt' };
            videoProgress(job.progress || 1, `${steps[job.step] || 'Wird verarbeitet'} … ${job.progress || 0} %. Du kannst die Seite verlassen.`);
            siteVideoTimer = setTimeout(loadSiteVideo, 1500);
        } else if (job && job.state === 'error') {
            videoProgress(null);
            if (!renderSiteVideo.shownError || renderSiteVideo.shownError !== job.error) showToast(`Video: ${job.error}`, 'error', 8000);
            renderSiteVideo.shownError = job.error;
        } else {
            videoProgress(null);
            renderSiteVideo.shownError = '';
        }
        if (!d.ffmpeg) $('#site-video-step').textContent = 'Hinweis: Auf dem Server fehlt ffmpeg. Dann geht nur eine fertige MP4-Datei (max. ~50 MB), die Unschärfe macht der Browser.';
    }

    async function loadSiteVideo() {
        try {
            const d = await apiJson('/api/site/video');
            if (d && d.success) renderSiteVideo(d);
        } catch (e) { /* ignore */ }
    }

    async function uploadSiteVideo(file) {
        const json = (url, body) => apiJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const start = await json('/api/site/video/start', { name: file.name, size: file.size });
        if (!start || !start.success) { showToast((start && start.error) || 'Upload fehlgeschlagen', 'error'); return; }
        $('#site-video-pick').style.display = 'none';
        const size = start.chunkSize || 8388608;
        let offset = 0;
        try {
            while (offset < file.size) {
                const part = file.slice(offset, offset + size);
                let res = null;
                for (let attempt = 0; attempt < 4; attempt++) {
                    try {
                        res = await fetch(`/api/site/video/chunk/${start.id}?offset=${offset}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: part });
                        if (res.ok || res.status === 409 || res.status === 404) break;
                    } catch (e) { res = null; }
                    await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
                }
                const d = res ? await res.json().catch(() => null) : null;
                if (res && res.status === 409 && d && typeof d.size === 'number') { offset = d.size; continue; }
                if (!d || !d.success) throw new Error((d && d.error) || 'Verbindung unterbrochen');
                offset = d.size;
                videoProgress(offset / file.size * 100, `Hochladen … ${mb(offset)} von ${mb(file.size)}`);
            }
            const fin = await apiJson(`/api/site/video/finish/${start.id}`, { method: 'POST' });
            if (!fin || !fin.success) throw new Error((fin && fin.error) || 'Upload fehlgeschlagen');
            renderSiteVideo(fin);
        } catch (e) {
            showToast(`Video-Upload: ${e.message}`, 'error', 8000);
            loadSiteVideo();
        }
    }

    $('#site-video-input').addEventListener('change', e => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (file) uploadSiteVideo(file);
    });

    async function saveSiteVideo() {
        const body = {
            blur: Number($('#site-video-blur').value),
            on_site: $('#site-video-on-site').checked, on_account: $('#site-video-on-account').checked,
            on_tv: $('#site-video-on-tv').checked, phones: $('#site-video-phones').checked
        };
        const d = await apiJson('/api/site/video', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (d && d.success) { renderSiteVideo(d); showToast('Video-Einstellungen gespeichert', 'success'); }
        else showToast((d && d.error) || 'Speichern fehlgeschlagen', 'error');
    }
    ['#site-video-on-site', '#site-video-on-account', '#site-video-on-tv', '#site-video-phones', '#site-video-blur'].forEach(sel => $(sel).addEventListener('change', saveSiteVideo));
    $('#site-video-blur').addEventListener('input', e => { $('#site-video-blur-val').textContent = `(${Number(e.target.value) ? e.target.value : 'aus'})`; });

    $('#site-video-del').addEventListener('click', async () => {
        if (!confirm('Hintergrund-Video entfernen? Die Seiten zeigen dann wieder das Titelbild.')) return;
        const d = await apiJson('/api/site/video', { method: 'DELETE' });
        if (d && d.success) renderSiteVideo(d);
        else showToast((d && d.error) || 'Aktion fehlgeschlagen', 'error');
    });

    // Floor plan, reviews, location and excursion tips
    function renderFloorplan() {
        const f = siteData && siteData.floorplan;
        $('#site-floorplan').innerHTML = f
            ? `<div class="site-photo plan"><img src="/api/site/photo/${encodeURIComponent(f)}" alt="Grundriss"></div>`
            : '<div class="text-muted" style="font-size:.85rem">Noch kein Grundriss.</div>';
        $('#site-floorplan-del').hidden = !f;
    }

    $('#site-floorplan-input').addEventListener('change', async e => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const fd = new FormData();
        fd.append('photo', file);
        try {
            const d = await apiJson('/api/site/floorplan', { method: 'POST', body: fd });
            if (d.success) { siteData.floorplan = d.floorplan; renderFloorplan(); }
            else showToast(d.error || 'Upload fehlgeschlagen', 'error');
        } catch (x) { showToast('Upload fehlgeschlagen', 'error'); }
    });

    $('#site-floorplan-del').addEventListener('click', async () => {
        if (!confirm('Grundriss entfernen?')) return;
        const d = await apiJson('/api/site/floorplan', { method: 'DELETE' });
        if (d && d.success) { siteData.floorplan = ''; renderFloorplan(); }
        else showToast('Aktion fehlgeschlagen', 'error');
    });

    const REVIEW_PLATFORMS = { booking: 'Booking.com', airbnb: 'Airbnb', google: 'Google', direct: 'Direkt' };
    const decDE = n => (n ? String(n).replace('.', ',') : '');

    function reviewRow(r = {}) {
        const opt = (val, label, cur) => `<option value="${val}"${String(cur) === String(val) ? ' selected' : ''}>${label}</option>`;
        const starOpts = ['', 5, 4.5, 4, 3.5, 3, 2, 1].map(v => opt(v, v ? `${decDE(v)} ★` : 'keine', r.rating || '')).join('');
        return `<div class="list-item" data-kind="review">
            <div><label>Name</label><input type="text" data-f="name" maxlength="80" value="${escapeHtml(r.name || '')}" placeholder="z. B. Familie M."></div>
            <div><label>Plattform</label><select data-f="platform">${Object.entries(REVIEW_PLATFORMS).map(([k, v]) => opt(k, v, r.platform || 'booking')).join('')}</select></div>
            <div><label>Sterne</label><select data-f="rating">${starOpts}</select></div>
            <div><label>Monat</label><input type="month" data-f="date" value="${escapeHtml(r.date || '')}"></div>
            <div class="li-wide"><label>Text</label><textarea data-f="text" rows="3" maxlength="1500">${escapeHtml(r.text || '')}</textarea></div>
            <div class="li-actions"><button type="button" class="btn-mini" data-li="up" title="Nach oben">▲</button><button type="button" class="btn-mini" data-li="del">Entfernen</button></div>
        </div>`;
    }

    function tipRow(t = {}) {
        return `<div class="list-item" data-kind="tip">
            <div style="grid-column:span 2"><label>Name</label><input type="text" data-f="name" maxlength="100" value="${escapeHtml(t.name || '')}" placeholder="z. B. Burg Altena"></div>
            <div><label>Entfernung</label><input type="text" data-f="distance" maxlength="40" value="${escapeHtml(t.distance || '')}" placeholder="z. B. 15 Min. mit dem Auto"></div>
            <div><label>Link <small>(optional)</small></label><input type="url" data-f="url" maxlength="500" value="${escapeHtml(t.url || '')}" placeholder="https://…"></div>
            <div class="li-wide"><label>Beschreibung</label><textarea data-f="text" rows="2" maxlength="800">${escapeHtml(t.text || '')}</textarea></div>
            <div class="li-actions"><button type="button" class="btn-mini" data-li="up" title="Nach oben">▲</button><button type="button" class="btn-mini" data-li="del">Entfernen</button></div>
        </div>`;
    }

    function fillSiteExtras(s) {
        renderFloorplan();
        $$('#view-website .rating-row').forEach(row => {
            const r = (s.ratings || {})[row.dataset.platform] || {};
            row.querySelector('[data-r="score"]').value = decDE(r.score);
            row.querySelector('[data-r="count"]').value = r.count || '';
            row.querySelector('[data-r="url"]').value = r.url || '';
        });
        $('#site-reviews').innerHTML = (s.reviews || []).map(reviewRow).join('');
        $('#site-tips').innerHTML = (s.tips || []).map(tipRow).join('');
        $('#site-address').value = s.address || '';
        $('#site-show-map').checked = s.show_map !== false;
        $('#site-directions').value = s.directions || '';
    }

    function collectSiteExtras() {
        const ratings = {};
        $$('#view-website .rating-row').forEach(row => {
            ratings[row.dataset.platform] = {
                score: row.querySelector('[data-r="score"]').value,
                count: row.querySelector('[data-r="count"]').value,
                url: row.querySelector('[data-r="url"]').value
            };
        });
        const rows = sel => Array.from($$(`${sel} .list-item`)).map(item => {
            const o = {};
            item.querySelectorAll('[data-f]').forEach(el => { o[el.dataset.f] = el.value; });
            return o;
        });
        return {
            ratings, reviews: rows('#site-reviews'), tips: rows('#site-tips'),
            address: $('#site-address').value, show_map: $('#site-show-map').checked, directions: $('#site-directions').value
        };
    }

    $('#site-review-add').addEventListener('click', () => {
        $('#site-reviews').insertAdjacentHTML('beforeend', reviewRow());
        $('#site-reviews').lastElementChild.querySelector('textarea').focus();
    });
    $('#site-tip-add').addEventListener('click', () => {
        $('#site-tips').insertAdjacentHTML('beforeend', tipRow());
        $('#site-tips').lastElementChild.querySelector('input').focus();
    });
    ['#site-reviews', '#site-tips'].forEach(sel => $(sel).addEventListener('click', e => {
        const btn = e.target.closest('[data-li]');
        if (!btn) return;
        const item = btn.closest('.list-item');
        if (btn.dataset.li === 'del') item.remove();
        else if (item.previousElementSibling) item.parentNode.insertBefore(item, item.previousElementSibling);
    }));

    $$('#view-website .site-save').forEach(btn => btn.addEventListener('click', async () => {
        const site = {};
        Object.entries(SITE_FIELDS).forEach(([k, sel]) => { site[k] = $(sel).value; });
        Object.entries(SITE_CHECKS).forEach(([k, sel]) => { site[k] = $(sel).checked; });
        Object.assign(site, collectSiteExtras());
        try {
            const d = await apiJson('/api/site/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ site }) });
            if (d.success) { siteData = d.site; showToast('Webseite gespeichert', 'success'); loadWebsite(); }
            else showToast(d.error || 'Speichern fehlgeschlagen', 'error');
        } catch (e) { showToast('Speichern fehlgeschlagen', 'error'); }
    }));

    // Emergency door opening (QR code at the door)
    const DOOR_RESULTS = { opened: 'geöffnet', denied: 'abgelehnt', error: 'Fehler' };
    const DOOR_REASONS = { early: 'zu früh', late: 'Aufenthalt vorbei', limit: 'Limit erreicht', disabled: 'ausgeschaltet', key: 'falscher QR-Code', login: 'nicht angemeldet' };
    async function loadDoorCard() {
        try {
            const d = await apiJson('/api/notfall/settings');
            if (!d.success) return;
            $('#door-enabled').checked = d.enabled;
            $('#door-hint').textContent = d.hasPublicUrl
                ? 'Nach „Neuen QR-Code erzeugen“ funktioniert der alte Aushang nicht mehr. Dann bitte neu drucken.'
                : 'Hinweis: Bitte zuerst oben die öffentliche Adresse der Webseite eintragen, sonst zeigt der QR-Code auf die interne Adresse.';
            $('#door-log').innerHTML = d.log.length
                ? '<div class="today-title" style="margin-top:.5rem">Protokoll</div>' + d.log.map(l => {
                    const t = new Date(l.created_at.replace(' ', 'T') + 'Z').toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
                    const why = l.result === 'denied' ? ` (${DOOR_REASONS[l.detail] || l.detail})` : l.result === 'error' ? ` (${l.detail || ''})` : '';
                    return `<div>${escapeHtml(t)} · ${escapeHtml(l.guest_code || '–')} · <b>${escapeHtml(DOOR_RESULTS[l.result] || l.result)}</b>${escapeHtml(why)}</div>`;
                }).join('')
                : '';
        } catch (e) { /* card stays */ }
    }
    $('#door-enabled').addEventListener('change', async e => {
        try {
            const d = await apiJson('/api/notfall/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: e.target.checked }) });
            if (d.success) showToast(d.enabled ? 'Notfall-Öffnen eingeschaltet' : 'Notfall-Öffnen ausgeschaltet', 'success');
        } catch (err) { showToast('Speichern fehlgeschlagen', 'error'); }
    });
    $('#door-new-key').addEventListener('click', async () => {
        if (!confirm('Neuen QR-Code erzeugen? Der aufgehängte Aushang funktioniert danach nicht mehr und muss neu gedruckt werden.')) return;
        try {
            const d = await apiJson('/api/notfall/new-key', { method: 'POST' });
            if (d.success) showToast('Neuer QR-Code erzeugt. Bitte Aushang neu drucken.', 'success');
        } catch (e) { showToast('Fehlgeschlagen', 'error'); }
    });

    // Printable emergency card for the apartment (see emergency-card.js)
    async function loadEmergencyCard() {
        try {
            const d = await apiJson('/api/notfallkarte/settings');
            if (!d.success) return;
            const c = d.card;
            $$('#ecard-langs input').forEach(i => { i.checked = c.langs.includes(i.value); });
            $('#ecard-address').value = c.address; $('#ecard-address').placeholder = d.defaults.address || 'Straße Nr., PLZ Ort';
            $('#ecard-host-name').value = c.host_name; $('#ecard-host-name').placeholder = d.defaults.host_name;
            $('#ecard-host-phone').value = c.host_phone; $('#ecard-host-phone').placeholder = d.defaults.host_phone;
            $('#ecard-doctor').value = c.doctor;
            $('#ecard-pharmacy').value = c.pharmacy;
            $('#ecard-numbers').value = c.numbers;
            $('#ecard-hints').value = c.hints;
            $('#ecard-wifi').checked = c.show_wifi;
            $('#ecard-door').checked = c.show_door;
            $('#ecard-guest').checked = c.show_guest;
            const hints = [];
            if (!d.hasPublicUrl) hints.push('Bitte zuerst oben die öffentliche Adresse der Webseite eintragen, sonst zeigen die QR-Codes auf die interne Adresse.');
            if (!d.wifi) hints.push('WLAN: noch kein WLAN eingetragen (Webseite → WLAN), es fehlt auf der Karte.');
            else if (d.wifi.perBooking) hints.push(`WLAN „${d.wifi.name}“: das Kennwort wechselt pro Buchung, deshalb steht es nicht auf der Karte (nur der Hinweis auf Meine Buchung).`);
            else if (d.wifi.portal) hints.push(`WLAN „${d.wifi.name}“ mit Anmeldeseite: der QR-Code verbindet, den Zugangscode findet der Gast auf Meine Buchung.`);
            if (!d.doorEnabled) hints.push('Notfall-Öffnen ist aus, der QR-Code dafür fehlt auf der Karte.');
            $('#ecard-hint').textContent = hints.join(' ');
        } catch (e) { /* card stays */ }
    }
    async function saveEmergencyCard() {
        const body = {
            langs: [...$$('#ecard-langs input')].filter(i => i.checked).map(i => i.value),
            address: $('#ecard-address').value, host_name: $('#ecard-host-name').value, host_phone: $('#ecard-host-phone').value,
            doctor: $('#ecard-doctor').value, pharmacy: $('#ecard-pharmacy').value, numbers: $('#ecard-numbers').value, hints: $('#ecard-hints').value,
            show_wifi: $('#ecard-wifi').checked, show_door: $('#ecard-door').checked, show_guest: $('#ecard-guest').checked
        };
        const d = await apiJson('/api/notfallkarte/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!d.success) throw new Error(d.error || 'Speichern fehlgeschlagen');
        return d;
    }
    $('#ecard-save').addEventListener('click', async () => {
        try { await saveEmergencyCard(); showToast('Notfallkarte gespeichert', 'success'); loadEmergencyCard(); }
        catch (e) { showToast(e.message || 'Speichern fehlgeschlagen', 'error'); }
    });
    $('#ecard-print').addEventListener('click', async () => {
        const w = window.open('', '_blank');
        try {
            await saveEmergencyCard();
            if (w) w.location = '/api/notfallkarte/druck'; else location.href = '/api/notfallkarte/druck';
        } catch (e) { if (w) w.close(); showToast(e.message || 'Speichern fehlgeschlagen', 'error'); }
    });

    $('#site-ical-copy').addEventListener('click', async () => {
        if (await copyText($('#site-ical-url').value)) showToast('Kalender-Link kopiert', 'success');
    });

    // ---- Live-Tipps (Wetter, Veranstaltungen, Öffnungszeiten), see local-live.js ----
    let liveCfg = null;

    function livePlaceRow(p = {}) {
        return `<div class="list-item" data-kind="place"${p.osm ? ` data-osm="${escapeHtml(p.osm)}"` : ''}>
            <div style="grid-column:span 2"><label>Name</label><input type="text" data-f="name" maxlength="100" value="${escapeHtml(p.name || '')}" placeholder="z. B. Bäckerei Schmidt"></div>
            <div><label>Art</label><input type="text" data-f="kind" maxlength="40" value="${escapeHtml(p.kind || '')}" placeholder="z. B. Bäckerei"></div>
            <div><label>Entfernung</label><input type="text" data-f="distance" maxlength="40" value="${escapeHtml(p.distance || '')}" placeholder="z. B. 400 m"></div>
            <div class="li-wide"><label>Öffnungszeiten${p.osm ? ' <small>(aus OpenStreetMap, wird täglich aktualisiert)</small>' : ''}</label><input type="text" data-f="hours" maxlength="300" value="${escapeHtml(p.hours || '')}" placeholder="Mo-Fr 07:00-18:00; Sa 07:00-12:00; So off"></div>
            <div class="li-wide"><label>Link <small>(optional)</small></label><input type="url" data-f="url" maxlength="500" value="${escapeHtml(p.url || '')}" placeholder="https://…"></div>
            <div class="li-actions"><button type="button" class="btn-mini" data-li="up" title="Nach oben">▲</button><button type="button" class="btn-mini" data-li="del">Entfernen</button></div>
        </div>`;
    }

    function liveEventRow(e = {}) {
        return `<div class="list-item" data-kind="event">
            <div style="grid-column:span 2"><label>Titel</label><input type="text" data-f="title" maxlength="120" value="${escapeHtml(e.title || '')}" placeholder="z. B. Weihnachtsmarkt"></div>
            <div><label>Datum</label><input type="date" data-f="date" value="${escapeHtml(e.date || '')}"></div>
            <div><label>bis <small>(optional)</small></label><input type="date" data-f="end" value="${escapeHtml(e.end || '')}"></div>
            <div><label>Uhrzeit <small>(optional)</small></label><input type="time" data-f="time" value="${escapeHtml(e.time || '')}"></div>
            <div><label>Ort</label><input type="text" data-f="place" maxlength="120" value="${escapeHtml(e.place || '')}" placeholder="z. B. Marktplatz"></div>
            <div style="grid-column:span 2"><label>Link <small>(optional)</small></label><input type="url" data-f="url" maxlength="500" value="${escapeHtml(e.url || '')}" placeholder="https://…"></div>
            <div class="li-actions"><button type="button" class="btn-mini" data-li="up" title="Nach oben">▲</button><button type="button" class="btn-mini" data-li="del">Entfernen</button></div>
        </div>`;
    }

    function showLivePlace() {
        const c = liveCfg || {};
        $('#live-place-current').textContent = c.lat != null
            ? `Gewählt: ${c.place || 'Ort'} (${String(c.lat).replace('.', ',')}, ${String(c.lon).replace('.', ',')})`
            : 'Noch kein Ort gewählt: ohne Ort gibt es kein Wetter und keine Suche in OpenStreetMap.';
    }

    function fillLive(c) {
        liveCfg = c;
        $('#live-enabled').checked = !!c.enabled;
        $('#live-show-tv').checked = c.show_tv !== false;
        $('#live-show-app').checked = c.show_app !== false;
        $('#live-weather').checked = c.weather !== false;
        $('#live-place-q').value = c.place || '';
        $('#live-events-days').value = c.events_days || 14;
        $('#live-radius').value = c.radius_km || 25;
        $('#live-tm-key').value = '';
        $('#live-tm-key').placeholder = c.has_ticketmaster_key ? '•••••• gespeichert' : 'leer = ohne Ticketmaster';
        $('#live-tm-clear').checked = false;
        $('#live-tm-clear-wrap').hidden = !c.has_ticketmaster_key;
        $('#live-ics').value = (c.ics_urls || []).join('\n');
        $('#live-places').innerHTML = (c.places || []).map(livePlaceRow).join('');
        $('#live-events').innerHTML = (c.events || []).map(liveEventRow).join('');
        $('#live-place-results').innerHTML = '';
        $('#live-osm-results').innerHTML = '';
        showLivePlace();
    }

    const fmtLiveDate = ymd => new Date(ymd + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });

    function renderLivePreview(p, st) {
        const box = $('#live-preview');
        const errs = (st && st.errors) || [];
        const errHtml = errs.length ? `<div class="live-errors">${errs.map(e => `<div>⚠️ ${escapeHtml(e)}</div>`).join('')}</div>` : '';
        if (!p || !p.enabled) { box.innerHTML = `<p class="text-muted" style="font-size:.85rem">Live-Tipps sind ausgeschaltet.</p>${errHtml}`; return; }
        const w = p.weather;
        const weather = w ? `<div><strong>${w.now.temp}°</strong> ${escapeHtml(w.now.label)} · gefühlt ${w.now.feels}° · ${w.days.slice(1, 4).map(d => `${fmtLiveDate(d.date).split(',')[0]} ${d.min}–${d.max}°`).join(' · ')}</div>`
            : '<div class="text-muted">Kein Wetter (Ort fehlt oder Abruf fehlgeschlagen).</div>';
        const places = p.places.length ? `<ul>${p.places.map(x => `<li><span class="live-dot ${x.open === true ? (x.soon ? 'soon' : 'open') : x.open === false ? 'closed' : ''}"></span><strong>${escapeHtml(x.name)}</strong> ${escapeHtml(x.state || x.hours || '')}${x.open == null && x.hours ? ' <small class="text-muted">(Format nicht erkannt, wird so angezeigt)</small>' : ''}</li>`).join('')}</ul>` : '<div class="text-muted">Keine Orte.</div>';
        const events = p.events.length ? `<ul>${p.events.slice(0, 8).map(e => `<li>${fmtLiveDate(e.date)}${e.time ? ` ${escapeHtml(e.time)}` : ''} · <strong>${escapeHtml(e.title)}</strong>${e.place ? ` · ${escapeHtml(e.place)}` : ''}</li>`).join('')}</ul>${p.events.length > 8 ? `<div class="text-muted">… und ${p.events.length - 8} weitere</div>` : ''}` : '<div class="text-muted">Keine Termine in den nächsten Tagen.</div>';
        box.innerHTML = `<div class="live-prev-sec"><div class="live-prev-h">Wetter ${escapeHtml(p.place || '')}</div>${weather}</div>
            <div class="live-prev-sec"><div class="live-prev-h">Öffnungszeiten jetzt</div>${places}</div>
            <div class="live-prev-sec"><div class="live-prev-h">Veranstaltungen</div>${events}</div>${errHtml}`;
    }

    async function loadLive() {
        try {
            const d = await apiJson('/api/site/live');
            if (!d.success) return;
            fillLive(d.config);
            if (d.config.enabled) {
                const pv = await apiJson('/api/site/live/preview');
                if (pv.success) renderLivePreview(pv.preview, pv.status);
            } else renderLivePreview(null, d.status);
        } catch (e) { showToast('Live-Tipps konnten nicht geladen werden', 'error'); }
    }

    $('#live-place-search').addEventListener('click', async () => {
        const q = $('#live-place-q').value.trim();
        const box = $('#live-place-results');
        if (q.length < 2) return showToast('Bitte einen Ort oder eine PLZ eingeben', 'error');
        box.innerHTML = '<div class="text-muted">Suche …</div>';
        try {
            const d = await apiJson(`/api/site/live/geocode?q=${encodeURIComponent(q)}`);
            if (!d.success) { box.innerHTML = `<div class="text-muted">${escapeHtml(d.error || 'Suche fehlgeschlagen')}</div>`; return; }
            if (!d.results.length) { box.innerHTML = '<div class="text-muted">Nichts gefunden. Versuch es mit dem Ortsnamen ohne Straße.</div>'; return; }
            box.innerHTML = d.results.map((r, i) => `<button type="button" class="live-result" data-i="${i}"><strong>${escapeHtml(r.name)}</strong> <span>${escapeHtml([r.postcode, r.region].filter(Boolean).join(' · '))}</span></button>`).join('');
            box.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => {
                const r = d.results[+b.dataset.i];
                liveCfg = { ...(liveCfg || {}), place: r.name, lat: r.lat, lon: r.lon };
                $('#live-place-q').value = r.name;
                box.innerHTML = '';
                showLivePlace();
                showToast('Ort übernommen – bitte speichern', 'success');
            }));
        } catch (e) { box.innerHTML = '<div class="text-muted">Suche fehlgeschlagen</div>'; }
    });
    $('#live-place-q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#live-place-search').click(); } });

    $('#live-osm-search').addEventListener('click', async () => {
        const box = $('#live-osm-results');
        if (!liveCfg || liveCfg.lat == null) return showToast('Bitte zuerst oben den Ort wählen und speichern', 'error');
        box.innerHTML = '<div class="text-muted">Suche in OpenStreetMap … (kann bis zu 30 Sekunden dauern)</div>';
        try {
            const d = await apiJson(`/api/site/live/osm?radius=${encodeURIComponent($('#live-osm-radius').value)}&q=${encodeURIComponent($('#live-osm-q').value.trim())}`);
            if (!d.success) { box.innerHTML = `<div class="text-muted">${escapeHtml(d.error || 'Suche fehlgeschlagen')}</div>`; return; }
            const have = new Set(Array.from($$('#live-places .list-item')).map(el => el.dataset.osm).filter(Boolean));
            if (!d.places.length) { box.innerHTML = '<div class="text-muted">Keine Orte mit Öffnungszeiten gefunden. Größeren Umkreis probieren oder von Hand eintragen.</div>'; return; }
            box.innerHTML = `<div class="text-muted" style="font-size:.8rem;margin-bottom:4px">${d.places.length} Orte mit Öffnungszeiten. Klick übernimmt den Ort in die Liste.</div>` +
                d.places.map((p, i) => `<button type="button" class="live-result" data-i="${i}"${have.has(p.osm) ? ' disabled' : ''}><strong>${escapeHtml(p.name)}</strong> <span>${escapeHtml([p.kind, p.distance].filter(Boolean).join(' · '))}</span><small>${escapeHtml(p.hours)}${p.readable ? '' : ' (Format nicht erkannt)'}</small></button>`).join('');
            box.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => {
                const p = d.places[+b.dataset.i];
                $('#live-places').insertAdjacentHTML('beforeend', livePlaceRow(p));
                b.disabled = true;
            }));
        } catch (e) { box.innerHTML = '<div class="text-muted">Suche fehlgeschlagen</div>'; }
    });

    $('#live-place-add').addEventListener('click', () => {
        $('#live-places').insertAdjacentHTML('beforeend', livePlaceRow());
        $('#live-places').lastElementChild.querySelector('input').focus();
    });
    $('#live-event-add').addEventListener('click', () => {
        $('#live-events').insertAdjacentHTML('beforeend', liveEventRow());
        $('#live-events').lastElementChild.querySelector('input').focus();
    });
    ['#live-places', '#live-events'].forEach(sel => $(sel).addEventListener('click', e => {
        const btn = e.target.closest('[data-li]');
        if (!btn) return;
        const item = btn.closest('.list-item');
        if (btn.dataset.li === 'del') item.remove();
        else if (item.previousElementSibling) item.parentNode.insertBefore(item, item.previousElementSibling);
    }));

    $('#live-save').addEventListener('click', async () => {
        const rows = sel => Array.from($$(`${sel} .list-item`)).map(item => {
            const o = {};
            item.querySelectorAll('[data-f]').forEach(el => { o[el.dataset.f] = el.value; });
            if (item.dataset.osm) o.osm = item.dataset.osm;
            return o;
        });
        const c = liveCfg || {};
        const live = {
            enabled: $('#live-enabled').checked, show_tv: $('#live-show-tv').checked, show_app: $('#live-show-app').checked,
            weather: $('#live-weather').checked,
            place: c.lat != null ? (c.place || $('#live-place-q').value.trim()) : $('#live-place-q').value.trim(), lat: c.lat, lon: c.lon,
            events_days: $('#live-events-days').value, radius_km: $('#live-radius').value,
            ics_urls: $('#live-ics').value.split(/\s+/).filter(Boolean),
            ticketmaster_key: $('#live-tm-key').value, ticketmaster_key_clear: $('#live-tm-clear').checked,
            places: rows('#live-places'), events: rows('#live-events')
        };
        try {
            const d = await apiJson('/api/site/live', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ live }) });
            if (!d.success) return showToast(d.error || 'Speichern fehlgeschlagen', 'error');
            showToast('Live-Tipps gespeichert', 'success');
            loadLive();
        } catch (e) { showToast('Speichern fehlgeschlagen', 'error'); }
    });

    $('#live-refresh').addEventListener('click', async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
            const d = await apiJson('/api/site/live/refresh', { method: 'POST' });
            if (d.success) {
                renderLivePreview(d.preview, d.status);
                if (d.hours && d.hours.updated) { showToast(`${d.hours.updated} Öffnungszeit(en) aktualisiert`, 'success'); const c = await apiJson('/api/site/live'); if (c.success) fillLive(c.config); }
            }
        } catch (x) { showToast('Abruf fehlgeschlagen', 'error'); }
        btn.disabled = false;
    });

    // ---- Anfahrts-Assistent (Webseite → Ankunft) ----------------------------
    let arrCfg = null;
    const ARR_CH = { wa: 'WhatsApp', sms: 'SMS', mail: 'E-Mail', telegram: 'Telegram (von Hand weitergeleitet)' };
    const arrPhotoUrl = f => `/api/site/arrival/photo/${encodeURIComponent(f)}`;

    function arrSlotHtml(file, label = 'Foto') {
        return file
            ? `<div class="site-photo" data-file="${escapeHtml(file)}"><img src="${arrPhotoUrl(file)}" alt=""><div class="site-photo-actions"><span></span><button type="button" class="btn-mini" data-arr="del-photo" title="Foto entfernen">✕</button></div></div>`
            : `<label class="btn-mini" style="display:inline-block">+ ${label}<input type="file" accept="image/jpeg,image/png,image/webp" data-arr="upload" hidden></label>`;
    }

    function arrFillSlot(slot, file) {
        slot.dataset.file = file || '';
        slot.innerHTML = arrSlotHtml(file, slot.dataset.label || 'Foto');
    }

    function arrStepRow(st = {}) {
        return `<div class="list-item arr-step">
            <span class="arr-num"></span>
            <div><textarea data-f="text" rows="2" maxlength="500" placeholder="z. B. Türcode eingeben: {code}">${escapeHtml(st.text || '')}</textarea></div>
            <span></span>
            <div class="arr-photo-slot" data-label="Foto zum Schritt"></div>
            <div class="li-actions"><button type="button" class="btn-mini" data-li="up" title="Nach oben">▲</button><button type="button" class="btn-mini" data-li="del">Entfernen</button></div>
        </div>`;
    }

    function arrNumber() {
        $$('#arr-steps .arr-step').forEach((el, i) => { el.querySelector('.arr-num').textContent = i + 1; });
        $('#arr-step-add').disabled = $$('#arr-steps .arr-step').length >= 10;
    }

    function arrAddStep(st) {
        $('#arr-steps').insertAdjacentHTML('beforeend', arrStepRow(st));
        arrFillSlot($('#arr-steps').lastElementChild.querySelector('.arr-photo-slot'), st && st.photo);
        arrNumber();
    }

    function fillArrival(d) {
        const c = d.config;
        arrCfg = c;
        $('#arr-auto').checked = !!c.auto_send;
        $('#arr-time').value = c.send_time || '10:00';
        $('#arr-notify').checked = c.notify_host !== false;
        $('#arr-route-note').value = c.route_note || '';
        $('#arr-parking').value = c.parking || '';
        $('#arr-parking').placeholder = d.site.parking || 'z. B. Stellplatz Nr. 3 im Hof, kostenlos';
        $('#arr-parking-hint').textContent = d.site.parking ? '(leer = Text aus der Gästemappe)' : '';
        $('#arr-door').value = c.door_text || '';
        $('#arr-address-hint').innerHTML = d.site.address
            ? `Route führt zu <b>${escapeHtml(d.site.address)}</b> (Google Maps). Ändern unter Inhalte → Lage &amp; Umgebung.`
            : 'Noch keine Adresse: unter Inhalte → Lage &amp; Umgebung eintragen, dann bekommt der Gast einen Routen-Link.';
        const slots = $$('#view-website [data-pane="arrival"] > .card .arr-photo-slot[data-slot]');
        slots.forEach(sl => { sl.dataset.label = sl.dataset.slot === 'door_photo' ? 'Foto der Haustür' : 'Foto vom Parkplatz'; arrFillSlot(sl, c[sl.dataset.slot]); });
        $('#arr-steps').innerHTML = '';
        (c.steps || []).forEach(arrAddStep);
        arrNumber();
        const ch = d.channels || {};
        const ways = [ch.whatsapp ? 'WhatsApp verbunden' : 'WhatsApp nicht verbunden', ch.sms ? 'SMS eingerichtet' : 'SMS nicht eingerichtet', ch.mail ? 'E-Mail eingerichtet' : 'E-Mail nicht eingerichtet'];
        $('#arr-channels').textContent = ch.enabled === false
            ? 'Der Gäste-Chat ist ausgeschaltet: du bekommst die Nachricht immer per Telegram zum Weiterleiten.'
            : `Stand jetzt: ${ways.join(' · ')}.${d.site.public_url ? '' : ' Ohne öffentliche Adresse der Webseite (Einrichtung) fehlt der Link zu den Fotos.'}`;
        renderArrUpcoming(d.upcoming, d.today);
    }

    function renderArrUpcoming(list, today) {
        const box = $('#arr-upcoming');
        if (!list || !list.length) { box.innerHTML = '<div class="text-muted" style="font-size:.85rem">Keine Anreisen in den nächsten 30 Tagen.</div>'; return; }
        box.innerHTML = list.map(b => {
            let st = '', cls = '';
            if (b.sentAt) { st = `Gesendet per ${ARR_CH[b.channel] || b.channel}, ${new Date(b.sentAt.replace(' ', 'T') + 'Z').toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`; cls = 'ok'; }
            else if (b.error) { st = `Nicht gesendet: ${b.error}`; cls = 'bad'; }
            else if (b.checkin === today) st = arrCfg && arrCfg.auto_send ? `Heute, wird um ${arrCfg.send_time} gesendet` : 'Heute, automatisches Senden ist aus';
            else st = arrCfg && arrCfg.auto_send ? `Wird am ${fmtDEfull(b.checkin)} um ${arrCfg.send_time} gesendet` : 'Automatisches Senden ist aus';
            if (!b.hasPin) st += ' · kein Türcode';
            return `<div class="arr-row" data-id="${b.id}">
                <div class="arr-who"><strong>${escapeHtml(b.name || 'Gast')} · ${weekdayDE(b.checkin)} ${fmtDEfull(b.checkin)}</strong><span class="arr-state ${cls}">${escapeHtml(b.source || '')}${b.source ? ' · ' : ''}${escapeHtml(st)}</span></div>
                <div class="arr-actions"><button type="button" class="btn-mini" data-arr="preview">Vorschau</button><button type="button" class="btn-mini" data-arr="send">${b.sentAt ? 'Erneut senden' : 'Jetzt senden'}</button></div>
            </div>`;
        }).join('');
    }

    async function loadArrival() {
        try {
            const d = await apiJson('/api/site/arrival');
            if (d.success) fillArrival(d);
        } catch (e) { showToast('Ankunft konnte nicht geladen werden', 'error'); }
    }

    function arrCollect() {
        const slot = name => ($(`#view-website .arr-photo-slot[data-slot="${name}"]`).dataset.file || '');
        return {
            auto_send: $('#arr-auto').checked, send_time: $('#arr-time').value, notify_host: $('#arr-notify').checked,
            route_note: $('#arr-route-note').value, parking: $('#arr-parking').value, door_text: $('#arr-door').value,
            parking_photo: slot('parking_photo'), door_photo: slot('door_photo'),
            steps: Array.from($$('#arr-steps .arr-step')).map(el => ({ text: el.querySelector('[data-f="text"]').value, photo: el.querySelector('.arr-photo-slot').dataset.file || '' }))
        };
    }

    $('#view-website [data-pane="arrival"]').addEventListener('change', async e => {
        const input = e.target.closest('[data-arr="upload"]');
        if (!input) return;
        const file = input.files && input.files[0];
        const slot = input.closest('.arr-photo-slot');
        if (!file) return;
        const fd = new FormData();
        fd.append('photo', file);
        try {
            const d = await apiJson('/api/site/arrival/photo', { method: 'POST', body: fd });
            if (d.success) { arrFillSlot(slot, d.file); showToast('Foto hochgeladen – bitte speichern', 'success'); }
            else showToast(d.error || 'Upload fehlgeschlagen', 'error');
        } catch (x) { showToast('Upload fehlgeschlagen', 'error'); }
    });

    $('#view-website [data-pane="arrival"]').addEventListener('click', async e => {
        const del = e.target.closest('[data-arr="del-photo"]');
        if (del) { arrFillSlot(del.closest('.arr-photo-slot'), ''); return; }
        const li = e.target.closest('#arr-steps [data-li]');
        if (li) {
            const item = li.closest('.list-item');
            if (li.dataset.li === 'del') item.remove();
            else if (item.previousElementSibling) item.parentNode.insertBefore(item, item.previousElementSibling);
            arrNumber();
            return;
        }
        const act = e.target.closest('.arr-row [data-arr]');
        if (!act) return;
        const id = act.closest('.arr-row').dataset.id;
        const box = $('#arr-preview');
        if (act.dataset.arr === 'preview') {
            const d = await apiJson(`/api/site/arrival/preview/${id}`);
            if (!d.success) return showToast(d.error || 'Vorschau fehlgeschlagen', 'error');
            box.hidden = false;
            box.innerHTML = `<pre>${escapeHtml(d.text)}</pre>${d.warnings.map(w => `<p class="arr-warn">⚠️ ${escapeHtml(w)}</p>`).join('')}
                <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.6rem"><button type="button" class="btn-mini" id="arr-copy">Text kopieren</button>
                <button type="button" class="btn-mini" id="arr-lang">${d.lang === 'en' ? 'Auf Deutsch' : 'Auf Englisch'}</button></div>`;
            $('#arr-copy').onclick = () => navigator.clipboard.writeText(d.text).then(() => showToast('Kopiert', 'success'), () => showToast('Kopieren nicht möglich', 'error'));
            $('#arr-lang').onclick = async () => {
                const x = await apiJson(`/api/site/arrival/preview/${id}?lang=${d.lang === 'en' ? 'de' : 'en'}`);
                if (x.success) { d.text = x.text; d.lang = x.lang; box.querySelector('pre').textContent = x.text; $('#arr-lang').textContent = x.lang === 'en' ? 'Auf Deutsch' : 'Auf Englisch'; }
            };
            box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            return;
        }
        if (act.dataset.arr === 'send') {
            if (!confirm('Anfahrts-Infos jetzt an den Gast senden?')) return;
            act.disabled = true;
            let d = await apiJson(`/api/site/arrival/send/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
            if (!d.success && d.noChannel && confirm(`${d.error}\n\nStattdessen den Text per Telegram an dich schicken, damit du ihn über Booking.com oder Airbnb weiterleitest?`)) {
                d = await apiJson(`/api/site/arrival/send/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ telegram: true }) });
            }
            if (d.success) showToast(`Gesendet per ${d.channelName}`, 'success');
            else showToast(d.error || 'Senden fehlgeschlagen', 'error', 7000);
            if (d.upcoming) renderArrUpcoming(d.upcoming, (await apiJson('/api/site/arrival')).today);
            act.disabled = false;
        }
    });

    $('#arr-step-add').addEventListener('click', () => {
        arrAddStep({});
        $('#arr-steps').lastElementChild.querySelector('textarea').focus();
    });
    $('#arr-step-sample').addEventListener('click', () => {
        if ($$('#arr-steps .arr-step').length && !confirm('Die vorhandenen Schritte durch das Beispiel ersetzen?')) return;
        $('#arr-steps').innerHTML = '';
        [
            'Einmal auf das Tastenfeld tippen, damit es aufleuchtet.',
            'Türcode eingeben: {code}',
            'Mit der Taste mit dem Nuki-Symbol (unten rechts) bestätigen.',
            'Kurz warten, bis das Schloss summt und die Tür entriegelt (ca. 3 Sekunden), dann die Tür aufdrücken.',
            'Beim Gehen die Tür einfach zuziehen, sie schließt von selbst ab.'
        ].forEach(text => arrAddStep({ text }));
        showToast('Beispiel eingesetzt – bitte anpassen und speichern', 'success');
    });

    $('#arr-save').addEventListener('click', async () => {
        try {
            const d = await apiJson('/api/site/arrival', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ arrival: arrCollect() }) });
            if (!d.success) return showToast(d.error || 'Speichern fehlgeschlagen', 'error');
            fillArrival(d);
            showToast('Ankunft gespeichert', 'success');
        } catch (e) { showToast('Speichern fehlgeschlagen', 'error'); }
    });

    // ---- WLAN für Gäste (Webseite → WLAN) -----------------------------------
    let wifiState = null;
    const wifiMode = () => (Array.from($$('input[name="wifi-mode"]')).find(r => r.checked) || {}).value || 'static';
    const fmtDT = iso => iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

    function wifiIndexOptions(wlans, selected) {
        const sel = $('#wifi-index');
        const opts = ['<option value="0">Automatisch (Gastzugang)</option>'];
        (wlans || []).forEach(w => opts.push(`<option value="${w.index}">${w.index}: ${escapeHtml(w.ssid || '(ohne Namen)')}${w.enabled ? '' : ' (aus)'}</option>`));
        if (selected && !(wlans || []).some(w => w.index === selected)) opts.push(`<option value="${selected}">WLAN ${selected}</option>`);
        sel.innerHTML = opts.join('');
        sel.value = String(selected || 0);
    }

    function wifiToggleFritz() {
        const mode = wifiMode();
        $('#wifi-fritz-card').hidden = mode !== 'fritzbox';
        $('#wifi-portal-card').hidden = mode !== 'portal';
        $('#wifi-list-card').hidden = mode === 'static';
        const portal = mode === 'portal';
        $('#wifi-list-title').textContent = portal ? 'Zugangscodes der nächsten Buchungen' : 'Passwörter der nächsten Buchungen';
        $('#wifi-list-hint').textContent = portal
            ? 'Jede Buchung hat einen 6-stelligen Zugangscode. Der Gast sieht ihn ab dem Anreisetag auf „Meine Buchung“, in der Anfahrts-Nachricht und auf dem Fernseher. Er gilt vom Anreisetag bis zum Check-out (plus Nachlauf). „Neu“ macht den alten Code ungültig.'
            : 'Jede Buchung bekommt automatisch ein leicht tippbares Passwort. Der Gast sieht es ab dem Anreisetag. „Neu“ erzeugt ein anderes Passwort, ist der Gast gerade da, wird die FRITZ!Box sofort umgestellt.';
    }

    function fillWifiPortal(d) {
        const p = d.config.portal || {};
        $('#wifi-portal-ssid').value = p.ssid || '';
        $('#wifi-portal-wpa').value = p.wpa || '';
        $('#wifi-portal-devices').value = p.max_devices || 5;
        $('#wifi-portal-grace').value = p.grace_min != null ? p.grace_min : 60;
        $('#wifi-portal-alert').checked = p.alert !== false;
        $('#wifi-portal-vacant').checked = !!p.vacant_off;
        $('#wifi-portal-owner').textContent = p.owner_code || '– (erst speichern)';
        const ps = d.portal;
        const st = $('#wifi-portal-status');
        const cmd = $('#wifi-portal-cmd');
        if (!ps) {
            st.innerHTML = '<span class="wifi-dot"></span>Noch nicht gespeichert: Modus wählen und unten „Speichern“ drücken, dann erscheint der Einrichtungs-Befehl.';
            cmd.textContent = 'Erscheint nach dem Speichern.'; cmd.classList.add('empty');
            $('#wifi-portal-devices-list').innerHTML = '';
            $('#wifi-portal-power').innerHTML = ''; $('#wifi-portal-stats').innerHTML = '';
            $('#wifi-priv-list').innerHTML = '';
            return;
        }
        const r = ps.router || {};
        if (ps.publicUrlProblem) st.innerHTML = `<span class="wifi-dot bad"></span>${escapeHtml(ps.publicUrlProblem)}`;
        else if (r.online) st.innerHTML = `<span class="wifi-dot ok"></span><b>Router verbunden</b>${r.version ? ` (openNDS ${escapeHtml(r.version)})` : ''}. <small>Zuletzt gemeldet ${fmtDT(r.lastSeen)}.</small>`;
        else if (r.lastSeen) st.innerHTML = `<span class="wifi-dot bad"></span><b>Router meldet sich nicht</b> seit ${fmtDT(r.lastSeen)}. Strom und Kabel zur FRITZ!Box prüfen; neue Gäste kommen sonst nicht ins WLAN.`;
        else st.innerHTML = '<span class="wifi-dot warn"></span>Der Router hat sich noch nie gemeldet. Sobald er eingerichtet ist (Anleitung unten), steht hier „Router verbunden“.';
        if (ps.command) { cmd.textContent = ps.command; cmd.classList.remove('empty'); }
        else { cmd.textContent = ps.publicUrlProblem || 'Erscheint nach dem Speichern.'; cmd.classList.add('empty'); }
        $('#wifi-portal-copy').disabled = !ps.command;
        const up = ps.update || {}, upEl = $('#wifi-portal-update');
        upEl.hidden = !(r.lastSeen && up.current);
        if (!up.router) upEl.innerHTML = '<span class="wifi-dot warn"></span>Automatische Updates sind auf dem Router noch nicht eingerichtet. Einmal den Einrichtungs-Befehl unten auf dem Router ausführen, danach aktualisiert er sich selbst.';
        else if (up.upToDate) upEl.innerHTML = '<span class="wifi-dot ok"></span>Router-Skript ist aktuell. Neue Versionen holt sich der Router selbst.';
        else upEl.innerHTML = `<span class="wifi-dot warn"></span>${up.now ? 'Update angefordert, der Router holt es sich in den nächsten Minuten.' : 'Neue Version für den Router liegt bereit. Er holt sie nachts zwischen 3 und 5 Uhr oder sobald kein Gast online ist.'} ${up.now ? '' : '<button type="button" class="btn-mini" id="wifi-portal-update-now">Jetzt aktualisieren</button>'}`;
        fillWifiPower(ps.power, ps.stats);
        fillWifiPrivate(ps.codes);
        fillWifiStats(ps.stats);
        const list = ps.devices || [];
        $('#wifi-portal-devices-list').innerHTML = list.length ? list.map(x => `<div class="arr-row" data-dev="${x.id}">
            <div class="arr-who"><strong>${escapeHtml(x.ua)} · ${escapeHtml(x.who)}</strong>
                <span class="arr-state">seit ${fmtDT(x.since)} · online bis ${fmtDT(x.until)}${x.volume ? ` · ${escapeHtml(x.volume)}` : ''} · ${escapeHtml(x.mac)}</span></div>
            <div class="arr-actions"><button type="button" class="btn-mini" data-wifi="forget">Vergessen</button></div>
        </div>`).join('') : '<div class="text-muted" style="font-size:.85rem">Gerade ist kein Gerät angemeldet.</div>';
    }

    function fillWifiPower(pw, stats) {
        const el = $('#wifi-portal-power');
        if (!pw) { el.innerHTML = ''; return; }
        let txt;
        if (pw.reason === 'pinned') txt = '<b>Immer eingeschaltet</b>, auch wenn niemand da ist. „Automatik“ schaltet wieder nach Buchungen.';
        else if (pw.reason === 'manual') txt = pw.on ? `<b>Von Hand eingeschaltet</b> bis ${fmtDT(pw.until)}, danach wieder Automatik.` : `<b>Von Hand ausgeschaltet</b> bis ${fmtDT(pw.until)}, danach wieder Automatik.`;
        else if (pw.reason === 'always') txt = '<b>Immer an.</b> Den Haken oben setzen, damit das WLAN bei Leerstand ausgeht.';
        else if (pw.reason === 'guest') txt = `<b>An</b>, weil ${escapeHtml(pw.name || 'ein Gast')} da ist (bis ${fmtDT(pw.until)}).`;
        else txt = `<b>Aus</b>, gerade ist niemand da.${pw.next ? ` Geht am ${fmtDT(pw.next)} wieder an.` : ' Keine Buchung in Sicht.'} Für eigene Geräte „24 Std. einschalten“ oder „WLAN immer eingeschaltet lassen“.`;
        let router = '';
        if (stats && stats.fresh && stats.wifiOn != null && stats.wifiOn !== pw.on) router = ' <small>Der Router stellt in den nächsten 2 Minuten um.</small>';
        else if (stats && stats.fresh && stats.wifiOn != null) router = ` <small>Router meldet: WLAN ${stats.wifiOn ? 'an' : 'aus'}.</small>`;
        el.innerHTML = `<span class="wifi-dot ${pw.on ? 'ok' : ''}"></span>${txt}${router}`;
        $('#wifi-portal-power-auto').disabled = pw.reason !== 'manual' && pw.reason !== 'pinned';
        $('#wifi-portal-power-always').disabled = pw.reason === 'pinned' || pw.reason === 'always';
    }

    // Zugänge für Privatgäste / Besucher (zusätzliche WLAN-Codes)
    const wifiPrivDate = iso => new Date(iso).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
    const wifiPrivTime = iso => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' Uhr';
    function wifiPrivSpan(x) {
        return x.privat && x.from ? `${wifiPrivDate(x.from)} bis ${wifiPrivTime(x.until)}` : `bis ${wifiPrivTime(x.until)}`;
    }
    function fillWifiPrivate(list) {
        const box = $('#wifi-priv-list');
        list = list || [];
        if (!list.length) { box.innerHTML = '<div class="text-muted" style="font-size:.85rem">Gerade gibt es keine zusätzlichen Zugänge.</div>'; return; }
        const now = Date.now();
        box.innerHTML = list.map(x => {
            const waiting = x.from && Date.parse(x.from) > now;
            return `<div class="arr-row" data-code="${x.id}">
            <div class="arr-who"><strong>${escapeHtml(x.note || (x.privat ? 'Privatgast' : 'Besucher'))}</strong>
                <span class="arr-state ${waiting ? '' : 'ok'}">${x.privat ? 'Privatgast · ' : ''}${escapeHtml(wifiPrivSpan(x))}${waiting ? ' · noch nicht gültig' : ' · gilt gerade'}${x.devices ? ` · ${x.devices} Gerät${x.devices === 1 ? '' : 'e'}` : ''}</span></div>
            <div class="arr-actions"><code class="wifi-pw">${escapeHtml(x.code)}</code>
                <button type="button" class="btn-mini" data-priv="copy">Text kopieren</button>
                <button type="button" class="btn-mini" data-priv="print" title="Druckt die Karte mit QR-Code auf dem Drucker in der Wohnung">Karte drucken</button>
                <a class="btn-mini" href="/api/site/wifi/portal/codes/${x.id}/card" target="_blank" rel="noopener" title="Karte im Browser ansehen">Ansehen</a>
                <button type="button" class="btn-mini" data-priv="del">Löschen</button></div>
        </div>`;
        }).join('');
    }
    function wifiPrivText(x) {
        const p = (wifiState && wifiState.config.portal) || {};
        return [
            `Hallo${x.note && x.privat ? ` ${x.note}` : ''}, hier ist euer WLAN-Zugang:`,
            `WLAN: ${p.ssid || ''}`,
            p.wpa ? `Passwort: ${p.wpa}` : '',
            `Zugangscode: ${x.code}`,
            `Gültig ${wifiPrivSpan(x)}.`,
            'Mit dem WLAN verbinden, es öffnet sich eine Anmeldeseite, dort den Code eingeben.'
        ].filter(Boolean).join('\n');
    }
    // Karte drucken: an den Drucker in der Wohnung (über die TV-Box); ohne eingerichteten Drucker im Browser
    async function wifiPrivPrint(x, btn) {
        btn.disabled = true;
        try {
            const d = await apiJson(`/api/site/wifi/portal/codes/${x.id}/print`, { method: 'POST' });
            if (d.success) return showToast('Karte geht an den Drucker, du bekommst per Telegram Bescheid, wenn sie gedruckt ist', 'success');
            if (d.noPrinter) {
                window.open(`/api/site/wifi/portal/codes/${x.id}/card?print=1`, '_blank');
                return showToast('Kein Drucker eingerichtet (Einstellungen → Drucker), die Karte öffnet sich zum Drucken im Browser', 'info');
            }
            showToast(d.error || 'Drucken fehlgeschlagen', 'error');
        } catch (e) { showToast('Drucken fehlgeschlagen', 'error'); } finally { btn.disabled = false; }
    }
    async function wifiPrivCreate(body, btn) {
        btn.disabled = true;
        try {
            const d = await apiJson('/api/site/wifi/portal/codes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            if (d.config) fillWifi(d);
            if (!d.success) return showToast(d.error || 'Fehlgeschlagen', 'error');
            $('#wifi-priv-name').value = ''; $('#wifi-priv-in').value = ''; $('#wifi-priv-out').value = '';
            showToast(`Neuer WLAN-Code: ${d.code}`, 'success');
        } catch (e) { showToast('Fehlgeschlagen', 'error'); } finally { btn.disabled = false; }
    }
    $('#wifi-priv-create').addEventListener('click', e => {
        const name = $('#wifi-priv-name').value.trim(), checkin = $('#wifi-priv-in').value, checkout = $('#wifi-priv-out').value;
        if (!name) return showToast('Bitte den Namen des Gastes eintragen', 'error');
        if (!checkin || !checkout) return showToast('Bitte Anreise und Abreise wählen', 'error');
        if (checkout < checkin) return showToast('Die Abreise liegt vor der Anreise', 'error');
        wifiPrivCreate({ name, checkin, checkout }, e.currentTarget);
    });
    $('#wifi-priv-in').addEventListener('change', () => {
        const a = $('#wifi-priv-in').value, b = $('#wifi-priv-out');
        b.min = a;
        if (a && (!b.value || b.value < a)) b.value = a;
    });
    $('#wifi-portal-card').addEventListener('click', e => {
        const btn = e.target.closest('[data-priv-hours]');
        if (btn) wifiPrivCreate({ hours: Number(btn.dataset.privHours), name: $('#wifi-priv-name').value.trim() }, btn);
    });
    $('#wifi-priv-list').addEventListener('click', async e => {
        const btn = e.target.closest('[data-priv]');
        if (!btn) return;
        const id = Number(btn.closest('.arr-row').dataset.code);
        const x = ((wifiState && wifiState.portal && wifiState.portal.codes) || []).find(c => c.id === id);
        if (!x) return;
        if (btn.dataset.priv === 'copy') {
            try { await navigator.clipboard.writeText(wifiPrivText(x)); showToast('Text kopiert, z. B. in WhatsApp einfügen', 'success'); }
            catch (err) { prompt('Text kopieren:', wifiPrivText(x)); }
        } else if (btn.dataset.priv === 'print') {
            wifiPrivPrint(x, btn);
        } else if (btn.dataset.priv === 'del') {
            if (!confirm(`Zugang ${x.code} löschen? Angemeldete Geräte fliegen in spätestens 2 Minuten aus dem WLAN.`)) return;
            try {
                const d = await apiJson(`/api/site/wifi/portal/codes/${id}`, { method: 'DELETE' });
                if (d.config) fillWifi(d);
                showToast('Zugang gelöscht', 'success');
            } catch (err) { showToast('Fehlgeschlagen', 'error'); }
        }
    });

    function fillWifiStats(s) {
        const el = $('#wifi-portal-stats');
        if (!s || !s.reported) { el.innerHTML = '<div class="text-muted" style="font-size:.85rem">Noch keine Daten. Der Router meldet sich nach der Einrichtung alle 2 Minuten.</div>'; return; }
        const max = Math.max(1, ...s.chart.map(c => c.kb));
        const wd = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
        el.innerHTML = `<div class="wifi-stats">
                <div><span>Gerade online</span><strong>${s.fresh ? s.onlineCount : '–'}</strong></div>
                <div><span>Heute</span><strong>${escapeHtml(s.today)}</strong></div>
                <div><span>${s.stay ? escapeHtml(s.stay.name) : 'Aktueller Aufenthalt'}</span><strong>${s.stay ? escapeHtml(s.stay.volume) : '–'}</strong>${s.stay ? `<small>${s.stay.devices} Gerät${s.stay.devices === 1 ? '' : 'e'}</small>` : ''}</div>
                <div><span>30 Tage</span><strong>${escapeHtml(s.days30)}</strong></div>
            </div>
            <div class="wifi-bars" role="img" aria-label="Datenvolumen der letzten 14 Tage">${s.chart.map(c => `<div title="${fmtDEfull(c.day)}: ${escapeHtml(c.label)}"><i style="height:${c.kb ? Math.max(3, Math.round(c.kb / max * 100)) : 0}%"></i><small>${wd[new Date(c.day + 'T12:00:00Z').getUTCDay()]}</small></div>`).join('')}</div>
            ${s.fresh ? (s.online.length ? `<div class="arr-upcoming" style="margin-top:.6rem">${s.online.map(o => `<div class="arr-row"><div class="arr-who"><strong>${escapeHtml(o.kind)} · ${escapeHtml(o.who)}</strong><span class="arr-state">diese Sitzung ${escapeHtml(o.session)} · ${escapeHtml(o.mac)}</span></div></div>`).join('')}</div>` : '') : `<div class="text-muted" style="font-size:.82rem;margin-top:.5rem">Letzte Meldung vom Router: ${fmtDT(s.reported)}.</div>`}`;
    }

    function fillWifi(d) {
        wifiState = d;
        const c = d.config;
        $$('input[name="wifi-mode"]').forEach(r => { r.checked = r.value === c.mode; });
        $('#wifi-show-arrival').checked = c.show_arrival !== false;
        $('#wifi-show-tv').checked = c.show_tv !== false;
        $('#wifi-static-hint').innerHTML = d.site.wifi_name
            ? `Festes WLAN: <b>${escapeHtml(d.site.wifi_name)}</b>${d.site.has_password ? ' mit Passwort' : ' ohne Passwort'} (Inhalte → Gästemappe). Bei „pro Buchung“ ist es die Rückfalllösung, solange die FRITZ!Box nicht eingerichtet ist.`
            : 'Noch kein festes WLAN eingetragen (Inhalte → Gästemappe).';
        $('#wifi-url').value = c.fritz.url || '';
        $('#wifi-user').value = c.fritz.user || '';
        $('#wifi-pass').value = c.fritz.password || '';
        $('#wifi-insecure').checked = !!c.fritz.insecure;
        if (!$('#wifi-index').options.length || $('#wifi-index').options.length === 1) wifiIndexOptions([], c.fritz.index);
        else $('#wifi-index').value = String(c.fritz.index || 0);
        $('#wifi-switch-time').value = c.switch_time || '';
        $('#wifi-switch-hint').textContent = `(leer = Check-out-Zeit${d.site.checkout_time ? `, ${d.site.checkout_time} Uhr` : ''})`;
        $('#wifi-vacant-off').checked = !!c.vacant_disable;
        $('#wifi-notify').checked = c.notify !== false;
        const st = d.state;
        let html;
        if (!d.ready) html = '<span class="wifi-dot"></span>Noch nicht eingerichtet: Adresse, Benutzer und Kennwort eintragen, testen, speichern.';
        else if (st.error) html = `<span class="wifi-dot bad"></span><b>Umstellen klappt gerade nicht:</b> ${escapeHtml(st.error)} <small>(${fmtDT(st.errorAt)}, neuer Versuch alle 5 Minuten)</small>`;
        else if (st.inSync) html = `<span class="wifi-dot ok"></span><b>${escapeHtml(st.ssid || 'Gast-WLAN')}</b> ist ${st.now && st.now.vacant ? (st.enabled === false ? 'ausgeschaltet (niemand da)' : 'auf ein Zufallspasswort gestellt (niemand da)') : `eingestellt für ${escapeHtml(st.now ? st.now.name : '')}`}. <small>Zuletzt geprüft ${fmtDT(st.lastCheck)}.</small>`;
        else html = '<span class="wifi-dot warn"></span>Wird gleich umgestellt …';
        $('#wifi-status').innerHTML = html;
        $('#wifi-status').hidden = false;
        renderWifiUpcoming(d.upcoming);
        fillWifiPortal(d);
        wifiToggleFritz();
    }

    function renderWifiUpcoming(list) {
        const box = $('#wifi-upcoming');
        if (!list || !list.length) { box.innerHTML = '<div class="text-muted" style="font-size:.85rem">Keine Buchungen in den nächsten 60 Tagen.</div>'; return; }
        box.innerHTML = list.map(b => `<div class="arr-row" data-id="${b.id}">
            <div class="arr-who"><strong>${escapeHtml(b.name || 'Gast')} · ${fmtDEfull(b.checkin)} – ${fmtDEfull(b.checkout)}</strong>
                <span class="arr-state ${b.active ? 'ok' : ''}">${escapeHtml(b.source || '')}${b.source ? ' · ' : ''}${b.active ? (wifiState && wifiState.config.mode === 'portal' ? 'Code gilt gerade' : 'hat gerade das WLAN') : `ab ${fmtDEfull(b.checkin)}`}</span></div>
            <div class="arr-actions"><code class="wifi-pw">${escapeHtml(b.password)}</code><button type="button" class="btn-mini" data-wifi="renew">Neu</button>${wifiState && wifiState.config.mode === 'portal' ? '' : `<a class="btn-mini" href="/api/site/wifi/qr?booking=${b.id}" target="_blank" rel="noopener">QR-Code</a>`}</div>
        </div>`).join('');
    }

    async function loadWifi() {
        try {
            const d = await apiJson('/api/site/wifi');
            if (d.success) fillWifi(d);
        } catch (e) { showToast('WLAN konnte nicht geladen werden', 'error'); }
    }

    function wifiCollect() {
        return {
            mode: wifiMode(), show_arrival: $('#wifi-show-arrival').checked, show_tv: $('#wifi-show-tv').checked,
            switch_time: $('#wifi-switch-time').value, vacant_disable: $('#wifi-vacant-off').checked, notify: $('#wifi-notify').checked,
            fritz: { url: $('#wifi-url').value, user: $('#wifi-user').value, password: $('#wifi-pass').value, insecure: $('#wifi-insecure').checked, index: Number($('#wifi-index').value) || 0 },
            portal: {
                ssid: $('#wifi-portal-ssid').value, wpa: $('#wifi-portal-wpa').value, alert: $('#wifi-portal-alert').checked, vacant_off: $('#wifi-portal-vacant').checked,
                max_devices: Number($('#wifi-portal-devices').value) || 5, grace_min: Number($('#wifi-portal-grace').value)
            }
        };
    }

    $$('input[name="wifi-mode"]').forEach(r => r.addEventListener('change', wifiToggleFritz));

    $('#wifi-test').addEventListener('click', async () => {
        const btn = $('#wifi-test');
        const out = $('#wifi-test-result');
        btn.disabled = true;
        out.textContent = 'Verbinde mit der FRITZ!Box …';
        try {
            const d = await apiJson('/api/site/wifi/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fritz: wifiCollect().fritz }) });
            if (!d.success) { out.innerHTML = `<span class="wifi-dot bad"></span>${escapeHtml(d.error || 'Test fehlgeschlagen')}`; return; }
            const cur = Number($('#wifi-index').value) || 0;
            wifiIndexOptions(d.wlans, cur);
            const guest = d.wlans.find(w => w.index === d.guestIndex);
            out.innerHTML = `<span class="wifi-dot ok"></span>Verbunden. Gefunden: ${d.wlans.map(w => `${escapeHtml(w.ssid || '?')}${w.enabled ? '' : ' (aus)'}`).join(', ')}. Als Gast-WLAN wird <b>${escapeHtml(guest ? guest.ssid : '?')}</b> genommen${d.wlans.length < 3 ? ' (bitte prüfen, ob das wirklich der Gastzugang ist)' : ''}. Jetzt speichern.`;
        } catch (e) {
            out.textContent = 'Test fehlgeschlagen';
        } finally { btn.disabled = false; }
    });

    $('#wifi-apply').addEventListener('click', async () => {
        try {
            const d = await apiJson('/api/site/wifi/apply', { method: 'POST' });
            if (d.config) fillWifi(d);
            showToast(d.success ? (d.changed ? 'FRITZ!Box umgestellt' : 'FRITZ!Box war schon richtig eingestellt') : (d.error || 'Umstellen fehlgeschlagen'), d.success ? 'success' : 'error');
        } catch (e) { showToast('Umstellen fehlgeschlagen', 'error'); }
    });

    $('#wifi-upcoming').addEventListener('click', async e => {
        const btn = e.target.closest('[data-wifi="renew"]');
        if (!btn) return;
        const id = btn.closest('.arr-row').dataset.id;
        const portal = wifiState && wifiState.config.mode === 'portal';
        if (portal && !confirm('Neuen Zugangscode erzeugen? Der alte gilt dann nicht mehr (schon angemeldete Geräte bleiben online).')) return;
        btn.disabled = true;
        try {
            const d = await apiJson(portal ? `/api/site/wifi/code/${id}` : `/api/site/wifi/renew/${id}`, { method: 'POST' });
            if (d.config) fillWifi(d);
            showToast(d.success ? (portal ? `Neuer Code: ${d.code}` : (d.applied ? 'Neues Passwort, FRITZ!Box umgestellt' : 'Neues Passwort erzeugt')) : (d.error || 'Fehlgeschlagen'), d.success ? 'success' : 'error');
        } catch (err) { showToast('Fehlgeschlagen', 'error'); } finally { btn.disabled = false; }
    });

    $('#wifi-portal-update').addEventListener('click', async e => {
        if (!e.target.closest('#wifi-portal-update-now')) return;
        if (!confirm('Router jetzt aktualisieren? Das WLAN ist dabei etwa eine Minute weg. Bekannte Geräte kommen danach ohne Code wieder rein, die Anmeldeseite kann kurz aufgehen.')) return;
        try {
            const d = await apiJson('/api/site/wifi/portal/update', { method: 'POST' });
            if (d.config) fillWifi(d);
            showToast('Update angefordert, der Router holt es sich innerhalb von 2 Minuten', 'success');
        } catch (err) { showToast('Fehlgeschlagen', 'error'); }
    });

    $('#wifi-portal-copy').addEventListener('click', async () => {
        const text = $('#wifi-portal-cmd').textContent;
        try { await navigator.clipboard.writeText(text); showToast('Befehl kopiert', 'success'); }
        catch (e) {
            const r = document.createRange(); r.selectNodeContents($('#wifi-portal-cmd'));
            const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
            showToast('Markiert, jetzt mit Strg+C kopieren', 'info');
        }
    });
    async function wifiPortalRenew(what, question) {
        if (!confirm(question)) return;
        try {
            const d = await apiJson('/api/site/wifi/portal/renew', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ what }) });
            if (d.config) fillWifi(d);
            showToast(d.success ? (what === 'key' ? 'Neuer Schlüssel. Jetzt den Befehl auf dem Router noch einmal ausführen.' : 'Neuer Gastgeber-Code') : (d.error || 'Fehlgeschlagen'), d.success ? 'success' : 'error');
        } catch (e) { showToast('Fehlgeschlagen', 'error'); }
    }
    $('#wifi-portal-owner-new').addEventListener('click', () => wifiPortalRenew('owner', 'Neuen Gastgeber-Code erzeugen? Der alte gilt dann nicht mehr.'));
    $('#wifi-portal-key-new').addEventListener('click', () => wifiPortalRenew('key', 'Neuen Schlüssel erzeugen? Bis du den neuen Befehl auf dem Router ausgeführt hast, kommt niemand neu ins WLAN.'));
    $('#wifi-portal-card').addEventListener('click', async e => {
        const btn = e.target.closest('[data-power]');
        if (!btn) return;
        btn.disabled = true;
        try {
            const d = await apiJson('/api/site/wifi/portal/power', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: btn.dataset.power }) });
            if (d.success) { showToast({ always: 'WLAN bleibt jetzt immer eingeschaltet', on24: 'WLAN 24 Stunden an', off24: 'WLAN 24 Stunden aus', auto: 'Wieder Automatik' }[btn.dataset.power], 'success'); await loadWifi(); }
            else showToast(d.error || 'Fehlgeschlagen', 'error');
        } finally { btn.disabled = false; }
    });
    $('#wifi-portal-devices-list').addEventListener('click', async e => {
        const btn = e.target.closest('[data-wifi="forget"]');
        if (!btn) return;
        const id = btn.closest('.arr-row').dataset.dev;
        try {
            const d = await apiJson(`/api/site/wifi/portal/device/${id}`, { method: 'DELETE' });
            if (d.config) fillWifi(d);
            showToast('Gerät vergessen: es wird in spätestens 2 Minuten vom WLAN abgemeldet und muss den Code neu eingeben', 'success');
        } catch (err) { showToast('Fehlgeschlagen', 'error'); }
    });

    $('#wifi-save').addEventListener('click', async () => {
        const btn = $('#wifi-save');
        btn.disabled = true;
        try {
            const d = await apiJson('/api/site/wifi', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wifi: wifiCollect() }) });
            if (!d.success) return showToast(d.error || 'Speichern fehlgeschlagen', 'error');
            fillWifi(d);
            showToast(d.state && d.state.error && d.ready ? 'Gespeichert, aber die FRITZ!Box ist nicht erreichbar' : 'WLAN gespeichert', d.state && d.state.error && d.ready ? 'error' : 'success');
        } catch (e) { showToast('Speichern fehlgeschlagen', 'error'); } finally { btn.disabled = false; }
    });

    async function loadSiteRequests() {
        const list = $('#site-requests');
        try {
            const d = await apiJson('/api/site/requests');
            if (!d.success) { list.innerHTML = '<div class="bookings-empty">Anfragen konnten nicht geladen werden.</div>'; return; }
            siteRequests = d.requests;
            const badge = $('#website-badge');
            if (badge) { badge.textContent = d.pending; badge.hidden = !d.pending; }
            renderSiteRequests();
        } catch (e) { list.innerHTML = '<div class="bookings-empty">Keine Verbindung zum Server.</div>'; }
    }

    const REQ_STATUS = { pending: 'Offen', confirmed: 'Bestätigt', declined: 'Abgelehnt', cancelled: 'Storniert' };

    function renderSiteRequests() {
        const list = $('#site-requests');
        if (!siteRequests.length) {
            list.innerHTML = '<div class="bookings-empty">Noch keine Anfragen über die Webseite.</div>';
            return;
        }
        list.innerHTML = siteRequests.map(r => {
            const guests = `${r.adults} Erw.${r.children ? ` + ${r.children} Kind${r.children === 1 ? '' : 'er'}` : ''}`;
            const actions = r.status === 'pending'
                ? `<button class="btn-mini" data-req="confirm">Bestätigen</button><button class="btn-mini" data-req="decline">Ablehnen</button>`
                : r.status === 'confirmed' ? `<button class="btn-mini" data-req="cancel">Stornieren</button>` : '';
            return `<div class="card req-card" data-id="${r.id}">
                <div>
                    <div class="booking-name">${escapeHtml(r.name)}<span class="req-status ${r.status}">${REQ_STATUS[r.status] || r.status}</span></div>
                    <div class="booking-sub">${escapeHtml(r.email)}${r.phone ? ' · ' + escapeHtml(r.phone) : ''}</div>
                    <div class="booking-sub">Code ${escapeHtml(r.code)} · angefragt ${new Date(r.created_at.replace(' ', 'T') + 'Z').toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</div>
                </div>
                <div>
                    <div>${fmtDEfull(r.checkin)} – ${fmtDEfull(r.checkout)}</div>
                    <div class="booking-sub">${nightsTxt(r.nights)} · ${guests}${r.price_total ? ' · ' + formatCurrency(r.price_total) : ''}${r.voucher_code ? ` · 🎁 ${escapeHtml(r.voucher_code)} (−${formatCurrency(r.voucher_discount || 0)})` : ''}</div>
                    ${r.conflict ? `<div class="req-conflict">⚠️ Belegt durch ${escapeHtml(r.conflict.source)} (${fmtDEfull(r.conflict.checkin)} – ${fmtDEfull(r.conflict.checkout)})</div>` : ''}
                </div>
                <div class="booking-actions">${actions}</div>
                ${r.message ? `<div class="req-msg">💬 ${escapeHtml(r.message)}</div>` : ''}
                ${r.host_note ? `<div class="req-msg">↪ ${escapeHtml(r.host_note)}</div>` : ''}
            </div>`;
        }).join('');
    }

    $('#site-requests').addEventListener('click', async e => {
        const btn = e.target.closest('[data-req]');
        if (!btn) return;
        const r = siteRequests.find(x => String(x.id) === btn.closest('.req-card').dataset.id);
        if (!r) return;
        const act = btn.dataset.req;
        const body = {};
        if (act === 'confirm') {
            const price = prompt(`Buchung von ${r.name} bestätigen.\n\nGesamtpreis in € (leer lassen = ${r.price_total ? formatCurrency(r.price_total) : 'kein Preis'}):`, '');
            if (price === null) return;
            if (price.trim()) body.price = parseFloat(price.replace(',', '.'));
            const note = prompt('Optionale Nachricht an den Gast (erscheint in der E-Mail und auf der Webseite):', '');
            if (note === null) return;
            body.note = note;
        } else if (act === 'decline') {
            const note = prompt(`Anfrage von ${r.name} ablehnen.\n\nOptionale Nachricht an den Gast:`, '');
            if (note === null) return;
            body.note = note;
        } else if (act === 'cancel') {
            if (!confirm(`Direktbuchung von ${r.name} (${fmtDEfull(r.checkin)} – ${fmtDEfull(r.checkout)}) stornieren?\nDer Zeitraum wird wieder frei und der Türcode gelöscht. Der Gast bekommt keine automatische E-Mail.`)) return;
        }
        btn.disabled = true;
        try {
            const d = await apiJson(`/api/site/requests/${r.id}/${act}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            if (d.success) {
                const msg = act === 'confirm' ? `Buchung bestätigt${d.pin ? ` – Türcode ${d.pin}` : ''}${d.mailed ? ' – E-Mail an Gast gesendet' : ''}`
                    : act === 'decline' ? `Anfrage abgelehnt${d.mailed ? ' – E-Mail an Gast gesendet' : ''}` : 'Buchung storniert';
                showToast(msg, 'success', 5000);
            } else showToast(d.error || 'Aktion fehlgeschlagen', 'error', 6000);
        } catch (x) { showToast('Aktion fehlgeschlagen', 'error'); }
        loadSiteRequests();
    });

    // ---- Meldescheine (online ausgefüllt auf „Meine Buchung“)
    let msLoaded = false;
    function msQuery() {
        const y = $('#ms-year').value, m = $('#ms-month').value;
        return new URLSearchParams({ ...(y ? { year: y } : {}), ...(y && m ? { month: m } : {}) }).toString();
    }
    async function loadMeldescheine() {
        const list = $('#ms-list');
        if (!msLoaded) {
            const now = new Date().getFullYear();
            $('#ms-year').innerHTML = `<option value="">Alle Jahre</option>` + [now + 1, now, now - 1].map(y => `<option value="${y}"${y === now ? ' selected' : ''}>${y}</option>`).join('');
            msLoaded = true;
        }
        try {
            const d = await apiJson(`/api/meldescheine?${msQuery()}`);
            if (!d.success) throw new Error();
            const miss = $('#ms-missing');
            miss.innerHTML = !d.enabled ? '<div class="card ms-note">Der Online-Meldeschein ist ausgeschaltet (Einrichtung → Online-Meldeschein).</div>'
                : d.missing.length ? `<div class="card ms-note"><strong>Noch offen (nächste 30 Tage):</strong> ${d.missing.map(b =>
                    `<span class="ms-chip">${escapeHtml(b.name || srcLabel(b.source) || 'Gast')} · ${fmtDEfull(b.checkin)}</span>`).join('')}</div>` : '';
            list.innerHTML = d.forms.length ? d.forms.map(f => `<div class="card req-card ms-card" data-id="${f.id}">
                <div>
                    <div class="booking-name">${escapeHtml(f.name)}</div>
                    <div class="booking-sub">${escapeHtml(f.nationality)} · geb. ${fmtDEfull(f.birthDate)} · ${escapeHtml(f.city)}${f.country && !/^deutschland$/i.test(f.country) ? ', ' + escapeHtml(f.country) : ''}</div>
                    <div class="booking-sub">Code ${escapeHtml(f.code || '–')} · erfasst ${new Date(f.submittedAt.replace(' ', 'T') + 'Z').toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</div>
                </div>
                <div>
                    <div>${fmtDEfull(f.checkin)} – ${fmtDEfull(f.checkout)}</div>
                    <div class="booking-sub">${f.companions + 1} ${f.companions ? 'Personen, alle erfasst' : 'Person'}</div>
                </div>
                <div class="booking-actions"><button class="btn-mini" data-ms="print">Drucken</button><button class="btn-mini" data-ms="delete">Löschen</button></div>
            </div>`).join('') : '<div class="bookings-empty">Für diesen Zeitraum gibt es noch keine Meldescheine.</div>';
        } catch (e) { list.innerHTML = '<div class="bookings-empty">Meldescheine konnten nicht geladen werden.</div>'; }
    }
    ['#ms-year', '#ms-month'].forEach(sel => $(sel).addEventListener('change', loadMeldescheine));
    $('#ms-print-all').addEventListener('click', () => window.open(`/api/meldescheine/druck?${msQuery()}`, '_blank', 'noopener'));
    $('#ms-csv').addEventListener('click', () => { location.href = `/api/meldescheine/export.csv?${msQuery()}`; });
    $('#ms-list').addEventListener('click', async e => {
        const btn = e.target.closest('[data-ms]');
        if (!btn) return;
        const id = btn.closest('.ms-card').dataset.id;
        if (btn.dataset.ms === 'print') return window.open(`/api/meldescheine/${id}/druck`, '_blank', 'noopener');
        if (!confirm('Diesen Meldeschein endgültig löschen?')) return;
        const d = await apiJson(`/api/meldescheine/${id}`, { method: 'DELETE' }).catch(() => null);
        showToast(d && d.success ? 'Meldeschein gelöscht' : 'Löschen fehlgeschlagen', d && d.success ? 'success' : 'error');
        loadMeldescheine();
    });

    // ---- Verbindungsstatus (Punkte in den Einstellungen)
    async function loadStatusDots(refresh) {
        try {
            const d = await apiJson('/api/status' + (refresh ? '?refresh=1' : ''));
            if (!d.success) return;
            const set = (key, cls, title) => {
                $$(`.status-dot[data-status="${key}"]`).forEach(el => { el.className = 'status-dot ' + cls; el.title = title; });
            };
            set('telegram', !d.telegram.configured ? '' : d.telegram.running ? 'ok' : 'bad', !d.telegram.configured ? 'Nicht eingerichtet' : d.telegram.running ? 'Bot läuft' : 'Bot gestoppt');
            set('nuki', !d.nuki.configured ? '' : d.nuki.ok ? 'ok' : 'bad', !d.nuki.configured ? 'Nicht eingerichtet' : d.nuki.ok ? `Verbunden (${d.nuki.codes} Codes)` : 'Fehler: ' + (d.nuki.error || ''));
            const feeds = d.calendars.feeds || [];
            const calCls = !d.calendars.configured.length ? '' : (!feeds.length ? 'warn' : feeds.every(f => f.ok) ? 'ok' : 'bad');
            renderWatchdog(d.watchdog);
            if (canDo('users')) {
                const b = await apiJson('/api/backup').catch(() => null);
                if (b && b.success) set('backup', ...backupDot(b));
            }
            set('calendars', calCls, !d.calendars.configured.length ? 'Kein Kalender eingerichtet' : calCls === 'ok' ? 'Letzte Abfrage erfolgreich' : calCls === 'bad' ? 'Letzte Abfrage mit Fehler' : 'Noch nicht abgefragt');
        } catch (e) { /* dots stay neutral */ }
    }

    // ---- Datensicherung
    function backupDot(b) {
        if (!b.config.enabled) return ['warn', 'Aus'];
        if (b.last && !b.last.ok) return ['bad', 'Letzte Sicherung fehlgeschlagen'];
        if (!b.lastOk) return ['warn', 'Noch keine Sicherung'];
        return ['ok', 'Letzte Sicherung ' + new Date(b.lastOk.at).toLocaleString('de-DE')];
    }
    const fmtBytes = n => n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
    const fmtWhen = iso => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

    function backupFormConfig() {
        const v = id => ($('#' + id) || {}).value || '';
        const c = id => !!($('#' + id) || {}).checked;
        return {
            enabled: c('bk-enabled'), time: v('bk-time'), password: v('bk-password'),
            keepLocal: v('bk-keep-local'), keepRemote: v('bk-keep-remote'),
            includeWhatsApp: c('bk-whatsapp'), notifySuccess: c('bk-notify-success'),
            s3: { enabled: c('bk-s3-enabled'), endpoint: v('bk-s3-endpoint'), bucket: v('bk-s3-bucket'), region: v('bk-s3-region'), prefix: v('bk-s3-prefix'), accessKey: v('bk-s3-access'), secretKey: v('bk-s3-secret') },
            webdav: { enabled: c('bk-dav-enabled'), url: v('bk-dav-url'), user: v('bk-dav-user'), pass: v('bk-dav-pass') },
            telegram: { enabled: c('bk-tg-enabled') }
        };
    }

    function renderBackup(b) {
        const c = b.config;
        const setV = (id, val) => { const el = $('#' + id); if (el) el.value = val == null ? '' : val; };
        const setC = (id, val) => { const el = $('#' + id); if (el) el.checked = !!val; };
        setC('bk-enabled', c.enabled); setV('bk-time', c.time); setV('bk-password', c.password);
        setV('bk-keep-local', c.keepLocal); setV('bk-keep-remote', c.keepRemote);
        setC('bk-whatsapp', c.includeWhatsApp); setC('bk-notify-success', c.notifySuccess);
        setC('bk-s3-enabled', c.s3.enabled); setV('bk-s3-endpoint', c.s3.endpoint); setV('bk-s3-bucket', c.s3.bucket);
        setV('bk-s3-region', c.s3.region); setV('bk-s3-prefix', c.s3.prefix); setV('bk-s3-access', c.s3.accessKey); setV('bk-s3-secret', c.s3.secretKey);
        setC('bk-dav-enabled', c.webdav.enabled); setV('bk-dav-url', c.webdav.url); setV('bk-dav-user', c.webdav.user); setV('bk-dav-pass', c.webdav.pass);
        setC('bk-tg-enabled', c.telegram.enabled);

        const st = $('#bk-status');
        const [cls, title] = backupDot(b);
        const last = b.last;
        let html = `<div class="bk-head"><i class="status-dot ${cls}"></i><strong>${escapeHtml(title)}</strong></div>`;
        if (b.running) html += '<p class="text-muted">⏳ Sicherung läuft gerade…</p>';
        if (last) {
            html += `<p class="bk-line">${last.ok ? '✅' : '❌'} ${fmtWhen(last.at)} · ${last.trigger === 'auto' ? 'automatisch' : 'von Hand'}${last.size ? ' · ' + fmtBytes(last.size) + ' · ' + last.files + ' Dateien' : ''}</p>`;
            if (last.error) html += `<p class="bk-line bad">${escapeHtml(last.error)}</p>`;
            (last.targets || []).forEach(t => { html += `<p class="bk-line ${t.ok ? '' : 'bad'}">${t.ok ? '✓' : '✗'} ${escapeHtml(t.label)}: ${escapeHtml(t.ok ? t.info : t.error)}</p>`; });
            if (last.warning) html += `<p class="bk-line warn">${escapeHtml(last.warning)}</p>`;
        } else {
            html += '<p class="text-muted" style="margin:.3rem 0 0;">Noch keine Sicherung erstellt.</p>';
        }
        if (c.enabled) html += `<p class="text-muted" style="margin:.4rem 0 0;"><small>Nächste automatische Sicherung täglich um ${escapeHtml(c.time)} Uhr.</small></p>`;
        st.innerHTML = html;

        const list = $('#bk-local');
        list.innerHTML = b.local.length ? b.local.map(f => `<div class="bk-file"><span>${fmtWhen(f.at)} <small class="text-muted">${fmtBytes(f.size)}</small></span>
            <a class="btn btn-ghost btn-sm" href="/api/backup/download/${encodeURIComponent(f.name)}" download>Herunterladen</a></div>`).join('')
            : '<p class="text-muted">Noch keine.</p>';
        $$('.status-dot[data-status="backup"]').forEach(el => { el.className = 'status-dot ' + cls; el.title = title; });
    }

    async function loadBackup() {
        const d = await apiJson('/api/backup').catch(() => null);
        if (!d || !d.success) { $('#bk-status').innerHTML = `<p class="bk-line bad">${escapeHtml((d && d.error) || 'Konnte nicht geladen werden')}</p>`; return; }
        renderBackup(d);
    }

    async function saveBackup(quiet) {
        const d = await apiJson('/api/backup', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: backupFormConfig() }) }).catch(() => null);
        if (!d || !d.success) { showToast((d && d.error) || 'Speichern fehlgeschlagen', 'error', 6000); return false; }
        if (!quiet) showToast('Datensicherung gespeichert');
        await loadBackup();
        return true;
    }

    const bkSave = $('#btn-bk-save');
    if (bkSave) bkSave.addEventListener('click', () => saveBackup(false));
    const bkRun = $('#btn-bk-run');
    if (bkRun) bkRun.addEventListener('click', async () => {
        if (!(await saveBackup(true))) return;
        bkRun.disabled = true;
        const old = bkRun.textContent;
        bkRun.textContent = 'Sichere…';
        const d = await apiJson('/api/backup/run', { method: 'POST' }).catch(() => null);
        bkRun.disabled = false;
        bkRun.textContent = old;
        showToast(d && d.success ? 'Sicherung erstellt' : 'Sicherung: ' + ((d && d.error) || 'fehlgeschlagen'), d && d.success ? 'success' : 'error', 6000);
        loadBackup();
    });
    $$('.bk-test').forEach(btn => btn.addEventListener('click', async () => {
        const kind = btn.dataset.kind;
        btn.disabled = true;
        const d = await apiJson('/api/backup/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, config: backupFormConfig()[kind] }) }).catch(() => null);
        btn.disabled = false;
        showToast(d ? d.message : 'Test fehlgeschlagen', d && d.success ? 'success' : 'error', 7000);
    }));

    function renderWatchdog(w) {
        const ul = $('#watchdog-status');
        if (!ul) return;
        const time = ms => ms ? new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' Uhr' : '–';
        const li = (ok, text) => `<li>${ok === null ? 'ℹ️' : ok ? '✅' : '🔴'} ${escapeHtml(text)}</li>`;
        if (!w || !w.installed) {
            ul.innerHTML = li(null, 'Noch nicht eingerichtet. Auf dem Server im App-Ordner ./update.sh ausführen, dann startet der Wächter automatisch.');
            return;
        }
        const c = w.checks || {};
        const rows = [li(w.running, w.running ? `Wächter läuft (letzte Prüfung ${time(w.lastRun)})` : `Wächter läuft nicht! Letzte Prüfung ${time(w.lastRun)}. Auf dem Server: pm2 restart beckhome-watchdog`)];
        if (c.app) rows.push(li(c.app.ok, c.app.ok ? 'App antwortet' : `App: ${c.app.reason || 'keine Antwort'} (seit ${time(c.app.since)})`));
        if (c.public) rows.push(li(c.public.ok, c.public.ok ? `${w.publicHost || 'Domain'} über Tunnel erreichbar` : `${w.publicHost || 'Domain'}: ${c.public.reason || 'nicht erreichbar'} (seit ${time(c.public.since)})`));
        else rows.push(li(null, 'Keine eigene Domain als Öffentliche Adresse eingetragen, Tunnel wird nicht geprüft'));
        if (c.disk && c.disk.free) rows.push(li(c.disk.ok, `Festplatte: ${(c.disk.free / 1024 ** 3).toFixed(1).replace('.', ',')} GB frei (${String(c.disk.pct).replace('.', ',')} %)`));
        if (w.noTelegram) rows.push(li(false, 'Kein Telegram-Token oder keine Benachrichtigungs-ID eingetragen, Meldungen können nicht gesendet werden'));
        rows.push(li(w.heartbeat ? true : null, w.heartbeat ? 'Externer Heartbeat aktiv (meldet auch einen Totalausfall des Servers)' : 'Ohne externen Heartbeat meldet sich ein Totalausfall des Servers erst nach dem Neustart'));
        ul.innerHTML = rows.join('');
    }
    const settingsBtn = $('#btn-settings');
    if (settingsBtn) settingsBtn.addEventListener('click', () => loadStatusDots(false));

    // =======================
    // Dashboard Module
    // =======================
    let revenueChart = null;

    async function loadDashboard() {
        loadOverview();
        try {
            const res = await fetch('/api/stats');
            const data = await res.json();
            if (!data.success) return;

            const s = data.stats;

            // Totals
            $('#stat-total-revenue').textContent = formatCurrency(s.totals.total_revenue || 0);
            $('#stat-total-expenses').textContent = formatCurrency(s.totals.total_expenses || 0);
            $('#stat-net-income').textContent = formatCurrency((s.totals.total_revenue || 0) - (s.totals.total_expenses || 0));
            $('#stat-invoice-count').textContent = s.totals.invoice_count;

            // Top Guests
            const list = $('#top-guests-list');
            list.innerHTML = '';
            if (s.topGuests && s.topGuests.length > 0) {
                s.topGuests.forEach(g => {
                    const li = document.createElement('li');
                    li.className = 'top-guest-item';
                    li.innerHTML = `
                        <span class="top-guest-name">${escapeHtml(g.guest_name)} (${g.count} Rechnungen)</span>
                        <span class="top-guest-total">${formatCurrency(g.total)}</span>
                    `;
                    list.appendChild(li);
                });
            } else {
                list.innerHTML = '<li class="text-muted">Noch keine Daten vorhanden</li>';
            }

            renderRevenueChart(s.revenueByMonth, s.expensesByMonth);

        } catch (e) {
            console.error('Stats load error:', e);
        }
    }

    function renderRevenueChart(revenueData, expenseData) {
        // Chart.js comes from a CDN: if it did not load, the rest of the dashboard still works
        if (typeof Chart === 'undefined' || !$('#revenueChart')) return;
        const ctx = $('#revenueChart').getContext('2d');

        // Merge months to ensure alignment
        const months = [...new Set([
            ...revenueData.map(d => d.month),
            ...expenseData.map(d => d.month)
        ])].sort();

        const revValues = months.map(m => {
            const d = revenueData.find(x => x.month === m);
            return d ? d.total : 0;
        });

        const expValues = months.map(m => {
            const d = expenseData.find(x => x.month === m);
            return d ? d.total : 0;
        });

        // Chart.js refuses to draw on a canvas that is still in use, so the old chart has to go first
        if (window.myRevenueChart) window.myRevenueChart.destroy();
        // Schrift und Linien wie im restlichen Design
        Chart.defaults.font.family = "'Hanken Grotesk', 'Helvetica Neue', Arial, sans-serif";
        setChartDefaults();
        window.myRevenueChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: months.map(m => {
                    const [y, mm] = m.split('-');
                    const date = new Date(y, parseInt(mm) - 1, 1);
                    return date.toLocaleString('de-DE', { month: 'short', year: '2-digit' });
                }),
                datasets: [
                    {
                        label: 'Umsatz',
                        data: revValues,
                        backgroundColor: chartColors().bar,
                        borderRadius: 1
                    },
                    {
                        label: 'Ausgaben',
                        data: expValues,
                        backgroundColor: chartColors().bar2,
                        borderRadius: 1
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: {
                            callback: (val) => val.toLocaleString('de-DE') + ' €'
                        }
                    }
                },
                plugins: {
                    legend: {
                        position: 'top',
                        labels: { usePointStyle: true, boxWidth: 6 }
                    }
                }
            }
        });
    }

    // =======================
    // Jahresrückblick
    // =======================
    const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
    const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
    let reviewYear = null;
    let reviewMap = null;
    let reviewMarkers = null;
    let reviewGeoRun = 0;
    const numDE = (n, d = 0) => Number(n || 0).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

    async function loadReview(year) {
        const sec = $('#review-section');
        if (!sec) return;
        try {
            const d = await apiJson('/api/review' + (year ? `?year=${year}` : ''));
            if (!d.success) { $('#review-note').textContent = d.error || 'Rückblick konnte nicht geladen werden'; return; }
            renderReview(d.review);
        } catch (e) {
            $('#review-note').textContent = 'Keine Verbindung zum Server.';
        }
    }

    function renderReview(r) {
        reviewYear = r.year;
        const sel = $('#review-year');
        sel.innerHTML = r.years.map(y => `<option value="${y}"${y === r.year ? ' selected' : ''}>${y}</option>`).join('');
        const running = r.today.slice(0, 4) === String(r.year);
        $('#review-note').textContent = running ? `Stand heute – bereits gebuchte Nächte bis Jahresende zählen mit.` : '';
        const exp = $('#review-export');
        if (exp) exp.href = `/api/review/export.xlsx?year=${r.year}`;

        const p = r.previous;
        const delta = (cur, prev, pts) => {
            if (!p || prev == null || (!pts && !prev)) return '';
            const v = pts ? Math.round((cur - prev) * 10) / 10 : Math.round((cur - prev) / prev * 100);
            if (!v) return `<span class="review-delta">wie ${r.year - 1}</span>`;
            return `<span class="review-delta ${v > 0 ? 'up' : 'down'}">${v > 0 ? '▲ +' : '▼ '}${numDE(v, pts ? 1 : 0)}${pts ? ' Pkt.' : ' %'} ggü. ${r.year - 1}</span>`;
        };
        const tile = (label, value, sub, d) => `
            <div class="card stat-card"><div class="stat-label">${label}</div><div class="stat-value">${value}</div>
            ${sub ? `<div class="review-sub">${sub}</div>` : ''}${d || ''}</div>`;
        $('#review-kpis').innerHTML = [
            tile('Auslastung', `${numDE(r.occupancy, 1)} %`, `${r.nights} von ${r.days} Nächten`, delta(r.occupancy, p && p.occupancy, true)),
            tile('Aufenthalte', r.stays, `Ø ${numDE(r.avgStay, 1)} Nächte · längster ${r.longestStay}`, delta(r.stays, p && p.stays)),
            tile('Umsatz', formatCurrency(r.revenue), r.openRevenue ? `davon offen ${formatCurrency(r.openRevenue)}` : `${r.invoices} Rechnung${r.invoices === 1 ? '' : 'en'}`, delta(r.revenue, p && p.revenue)),
            tile('Pro belegter Nacht', r.perNight ? formatCurrency(r.perNight) : '–', 'Umsatz ÷ Nächte', delta(r.perNight, p && p.perNight)),
            tile('Ergebnis', formatCurrency(r.result), `Ausgaben ${formatCurrency(r.expenses)}`, delta(r.result, p && p.result)),
            tile('Gäste', r.guests, r.guests ? `davon ${r.returning} ${r.returning === 1 ? 'Stammgast' : 'Stammgäste'}` : 'mit Namen erfasst', '')
        ].join('');

        renderReviewMonths(r);

        const maxN = Math.max(1, ...r.channels.map(c => c.nights));
        $('#review-channels').innerHTML = r.channels.length ? r.channels.map(c => `
            <div class="review-bar">
                <div class="review-bar-head"><span>${escapeHtml(c.label)}</span><small>${c.stays}× · ${c.nights} Nächte${c.revenue ? ' · ' + formatCurrency(c.revenue) : ''}</small></div>
                <div class="review-bar-track"><div class="review-bar-fill" style="width:${Math.round(c.nights / maxN * 100)}%"></div></div>
            </div>`).join('') + (r.busiestMonth ? `<p class="review-hint">Stärkster Monat: ${MONTHS_LONG[r.busiestMonth - 1]} (${r.months[r.busiestMonth - 1]} Nächte)</p>` : '')
            : '<div class="today-empty">Keine Aufenthalte in diesem Jahr.</div>';

        renderReviewRevenue(r);
        renderReviewDayMap(r);
        renderReviewTables(r);
        renderReviewOrigins(r.origins);
        if (r.origins.pending) geocodeReview(r.year);
    }

    function renderReviewRevenue(r) {
        const canvas = $('#reviewRevenueChart');
        if (!canvas || typeof Chart === 'undefined') return;
        if (window.myReviewRevenueChart) window.myReviewRevenueChart.destroy();
        const datasets = [{ label: String(r.year), data: r.revenueByMonth, backgroundColor: chartColors().bar, borderRadius: 1 }];
        if (r.previous && r.previous.revenueByMonth) datasets.push({ label: String(r.year - 1), data: r.previous.revenueByMonth, backgroundColor: chartColors().bar2, borderRadius: 1 });
        setChartDefaults();
        window.myReviewRevenueChart = new Chart(canvas.getContext('2d'), {
            type: 'bar',
            data: { labels: MONTHS_SHORT, datasets },
            options: {
                responsive: true, maintainAspectRatio: false,
                scales: { y: { beginAtZero: true, ticks: { callback: v => numDE(v) + ' €' } } },
                plugins: {
                    legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 6 } },
                    tooltip: { callbacks: { label: c => `${c.dataset.label}: ${formatCurrency(c.parsed.y || 0)}` } }
                }
            }
        });
    }

    // 12 rows (months) x up to 31 days, filled = booked night
    function renderReviewDayMap(r) {
        const el = $('#review-daymap');
        if (!el) return;
        const today = r.today;
        const head = '<div class="daymap-row daymap-head"><span></span>' + Array.from({ length: 31 }, (_, i) => `<i>${(i + 1) % 5 === 0 || i === 0 ? i + 1 : ''}</i>`).join('') + '</div>';
        el.innerHTML = '<div class="daymap">' + head + (r.dayMap || []).map((str, m) => {
            const cells = [...str].map((c, d) => {
                const ymd = `${r.year}-${String(m + 1).padStart(2, '0')}-${String(d + 1).padStart(2, '0')}`;
                const cls = c === '1' ? 'on' : (ymd > today ? 'future' : '');
                return `<b class="${cls}" title="${fmtDEfull(ymd)}${c === '1' ? ' · belegt' : ' · frei'}"></b>`;
            }).join('');
            const n = (str.match(/1/g) || []).length;
            return `<div class="daymap-row"><span>${MONTHS_SHORT[m]}</span>${cells}<em>${Math.round(n / str.length * 100)} %</em></div>`;
        }).join('') + '</div><p class="review-hint">Blau = belegte Nacht. Hell = noch frei, gestrichelt = Zukunft.</p>';
    }

    function renderReviewTables(r) {
        const t = $('#review-months-table');
        if (t) {
            const prev = r.previous;
            const rows = r.months.map((n, i) => {
                const days = new Date(r.year, i + 1, 0).getDate();
                const occ = n / days * 100;
                const rev = r.revenueByMonth[i] || 0;
                return `<tr><td>${MONTHS_LONG[i]}</td><td class="num">${n}</td>
                    <td class="num"><span class="occ-cell"><span class="occ-mini"><span style="width:${Math.min(100, occ).toFixed(0)}%"></span></span>${numDE(occ, 0)} %</span></td>
                    <td class="num">${r.arrivals ? r.arrivals[i] : ''}</td><td class="num">${rev ? formatCurrency(rev) : '–'}</td>
                    <td class="num">${n && rev ? formatCurrency(rev / n) : '–'}</td>
                    ${prev ? `<td class="num muted">${prev.months[i]}</td><td class="num muted">${prev.revenueByMonth && prev.revenueByMonth[i] ? formatCurrency(prev.revenueByMonth[i]) : '–'}</td>` : ''}</tr>`;
            }).join('');
            const arr = (r.arrivals || []).reduce((a, b) => a + b, 0);
            t.innerHTML = `<thead><tr><th>Monat</th><th class="num">Nächte</th><th class="num">Auslastung</th><th class="num">Anreisen</th><th class="num">Umsatz</th><th class="num">pro Nacht</th>
                ${prev ? `<th class="num">Nächte ${r.year - 1}</th><th class="num">Umsatz ${r.year - 1}</th>` : ''}</tr></thead><tbody>${rows}</tbody>
                <tfoot><tr><td>Jahr</td><td class="num">${r.nights}</td><td class="num">${numDE(r.occupancy, 1)} %</td><td class="num">${arr}</td><td class="num">${formatCurrency(r.revenue)}</td>
                <td class="num">${r.perNight ? formatCurrency(r.perNight) : '–'}</td>${prev ? `<td class="num">${prev.nights}</td><td class="num">${formatCurrency(prev.revenue)}</td>` : ''}</tr></tfoot>`;
        }
        const h = $('#review-history-table');
        if (h) {
            const hist = (r.history || []).slice().reverse();
            const maxRev = Math.max(1, ...hist.map(x => x.revenue));
            h.innerHTML = hist.length ? `<thead><tr><th>Jahr</th><th class="num">Aufenthalte</th><th class="num">Nächte</th><th class="num">Auslastung</th><th class="num">Ø Nächte</th>
                <th>Umsatz</th><th class="num">pro Nacht</th><th class="num">Ausgaben</th><th class="num">Ergebnis</th><th class="num">Gäste</th></tr></thead><tbody>` +
                hist.map(x => `<tr class="${x.year === r.year ? 'is-current' : ''}" data-year="${x.year}"><td><button type="button" class="link-btn" data-year="${x.year}">${x.year}</button></td>
                    <td class="num">${x.stays}</td><td class="num">${x.nights}</td><td class="num">${numDE(x.occupancy, 1)} %</td><td class="num">${numDE(x.avgStay, 1)}</td>
                    <td><span class="occ-cell"><span class="occ-mini wide"><span style="width:${(x.revenue / maxRev * 100).toFixed(0)}%"></span></span>${formatCurrency(x.revenue)}</span></td>
                    <td class="num">${x.perNight ? formatCurrency(x.perNight) : '–'}</td><td class="num">${formatCurrency(x.expenses)}</td>
                    <td class="num ${x.result < 0 ? 'neg' : ''}">${formatCurrency(x.result)}</td><td class="num">${x.guests}${x.returning ? ` <small class="muted">(${x.returning} Stamm)</small>` : ''}</td></tr>`).join('') + '</tbody>'
                : '<tbody><tr><td class="muted">Noch keine Daten.</td></tr></tbody>';
        }
    }
    const histTable = $('#review-history-table');
    if (histTable) histTable.addEventListener('click', e => {
        const b = e.target.closest('[data-year]');
        if (b && b.tagName === 'BUTTON') loadReview(parseInt(b.dataset.year, 10));
    });

    function renderReviewMonths(r) {
        const canvas = $('#reviewMonthsChart');
        if (!canvas || typeof Chart === 'undefined') return;
        if (window.myReviewChart) window.myReviewChart.destroy();
        const datasets = [{ label: String(r.year), data: r.months, backgroundColor: chartColors().bar, borderRadius: 1 }];
        if (r.previous) datasets.push({ label: String(r.year - 1), data: r.previous.months, backgroundColor: chartColors().bar2, borderRadius: 1 });
        setChartDefaults();
        window.myReviewChart = new Chart(canvas.getContext('2d'), {
            type: 'bar',
            data: { labels: MONTHS_SHORT, datasets },
            options: {
                responsive: true, maintainAspectRatio: false,
                scales: { y: { beginAtZero: true, suggestedMax: 31, ticks: { precision: 0 } } },
                plugins: {
                    legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 6 } },
                    tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.parsed.y} Nächte` } }
                }
            }
        });
    }

    function renderReviewOrigins(o) {
        const list = (title, rows) => rows.length ? `<h4>${title}</h4><ul>${rows.join('')}</ul>` : '';
        $('#review-countries').innerHTML = list('Länder', o.countries.map(c =>
            `<li><span>${c.flag ? c.flag + ' ' : ''}${escapeHtml(c.name)}</span><span>${c.stays}</span></li>`));
        $('#review-places').innerHTML = list('Orte', o.places.filter(p => p.city).slice(0, 8).map(p =>
            `<li><span>${escapeHtml(p.city)}${p.cc && p.cc !== 'DE' ? ` <small>(${escapeHtml(p.country)})</small>` : ''}</span><span>${p.stays}</span></li>`));
        const notes = [];
        if (o.known) notes.push(`${o.known} Aufenthalt${o.known === 1 ? '' : 'e'} mit Adresse`);
        if (o.unknown) notes.push(`${o.unknown} ohne Adresse (z. B. Booking.com/Airbnb ohne Rechnung)`);
        if (o.pending) notes.push(`${o.pending} Ort${o.pending === 1 ? ' wird' : 'e werden'} noch auf der Karte gesucht …`);
        $('#review-origin-note').textContent = notes.join(' · ');
        drawReviewMap(o.places.filter(p => p.lat != null && p.lon != null));
    }

    let leafletLoading = null;
    function loadLeaflet() {
        if (window.L) return Promise.resolve();
        if (leafletLoading) return leafletLoading;
        leafletLoading = new Promise((resolve, reject) => {
            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
            document.head.appendChild(css);
            const js = document.createElement('script');
            js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
            js.onload = resolve;
            js.onerror = () => { leafletLoading = null; reject(new Error('Karte konnte nicht geladen werden')); };
            document.head.appendChild(js);
        });
        return leafletLoading;
    }

    async function drawReviewMap(points) {
        const el = $('#review-map');
        if (!points.length) {
            if (reviewMap) { reviewMap.remove(); reviewMap = null; }
            el.innerHTML = '<div class="review-map-empty">Noch keine Herkunftsorte. Sie kommen aus den Adressen der Gäste und Rechnungen.</div>';
            return;
        }
        try { await loadLeaflet(); } catch (e) {
            el.innerHTML = `<div class="review-map-empty">${escapeHtml(e.message)}</div>`;
            return;
        }
        if (!reviewMap) {
            el.innerHTML = '';
            reviewMap = L.map(el, { scrollWheelZoom: false, worldCopyJump: true });
            L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 12, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
            }).addTo(reviewMap);
            reviewMarkers = L.layerGroup().addTo(reviewMap);
        }
        reviewMarkers.clearLayers();
        const max = Math.max(...points.map(p => p.stays));
        points.forEach(p => {
            const label = p.city ? `${p.zip ? p.zip + ' ' : ''}${p.city}${p.country && p.cc !== 'DE' ? ', ' + p.country : ''}` : `${p.country} (Ort unbekannt)`;
            L.circleMarker([p.lat, p.lon], {
                radius: 6 + Math.round(10 * Math.sqrt(p.stays / max)),
                color: '#ffffff', weight: 2, fillColor: p.city ? '#2b62e3' : '#6b7385', fillOpacity: .85
            }).bindTooltip(`${escapeHtml(label)}: ${p.stays} Aufenthalt${p.stays === 1 ? '' : 'e'}`).addTo(reviewMarkers);
        });
        const bounds = L.latLngBounds(points.map(p => [p.lat, p.lon]));
        reviewMap.invalidateSize();
        reviewMap.fitBounds(bounds.pad(0.25), { maxZoom: 8 });
    }

    // Looks up the remaining places step by step (the server asks OpenStreetMap at most once per second)
    async function geocodeReview(year) {
        const run = ++reviewGeoRun;
        for (let i = 0; i < 15; i++) {
            let d;
            try {
                d = await apiJson('/api/review/geo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year }) });
            } catch (e) { return; }
            if (run !== reviewGeoRun || reviewYear !== year || !d.success) return;
            if (d.busy) { await new Promise(r => setTimeout(r, 3000)); continue; }
            renderReviewOrigins(d.origins);
            if (!d.remaining || !d.looked) return;
        }
    }

    const reviewYearSel = $('#review-year');
    if (reviewYearSel) reviewYearSel.addEventListener('change', () => loadReview(parseInt(reviewYearSel.value, 10)));

    // =======================
    // Finanz-Auswertung
    // =======================
    const fin = { mode: 'year', year: new Date().getFullYear(), quarter: Math.floor(new Date().getMonth() / 3) + 1, month: new Date().getMonth() + 1, from: '', to: '', basis: 'invoice', orphans: true, loaded: false };
    const pad2 = n => String(n).padStart(2, '0');
    const lastDay = (y, m) => new Date(y, m, 0).getDate();

    function finPeriod() {
        const y = fin.year;
        if (fin.mode === 'quarter') { const m0 = (fin.quarter - 1) * 3 + 1; return { from: `${y}-${pad2(m0)}-01`, to: `${y}-${pad2(m0 + 2)}-${lastDay(y, m0 + 2)}` }; }
        if (fin.mode === 'month') return { from: `${y}-${pad2(fin.month)}-01`, to: `${y}-${pad2(fin.month)}-${lastDay(y, fin.month)}` };
        if (fin.mode === 'custom' && fin.from && fin.to) return { from: fin.from, to: fin.to };
        return { from: `${y}-01-01`, to: `${y}-12-31` };
    }
    function finQuery() {
        const p = finPeriod();
        return new URLSearchParams({ from: p.from, to: p.to, basis: fin.basis, orphans: fin.orphans ? '1' : '0' }).toString();
    }

    function syncFinControls() {
        $$('#fin-mode button').forEach(b => b.classList.toggle('active', b.dataset.mode === fin.mode));
        $('#fin-year').hidden = fin.mode === 'custom';
        $('#fin-quarter').hidden = fin.mode !== 'quarter';
        $('#fin-month').hidden = fin.mode !== 'month';
        $('#fin-custom').hidden = fin.mode !== 'custom';
        const q = finQuery();
        $$('#view-finance .fin-dl').forEach(a => {
            const base = a.dataset.href;
            a.href = base + (base.includes('?') ? '&' : '?') + q;
            a.setAttribute('download', '');
        });
    }

    async function loadFinance() {
        if (!viewFinance) return;
        if (!fin.loaded) {
            $('#fin-month').innerHTML = MONTHS_LONG.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
            fin.loaded = true;
        }
        $('#fin-quarter').value = fin.quarter;
        $('#fin-month').value = fin.month;
        if (fin.mode === 'custom' && !fin.from) { const p = { from: `${fin.year}-01-01`, to: `${fin.year}-12-31` }; fin.from = p.from; fin.to = p.to; }
        $('#fin-from').value = fin.from;
        $('#fin-to').value = fin.to;
        syncFinControls();
        try {
            const d = await apiJson('/api/finance?' + finQuery());
            if (!d.success) { showToast(d.error || 'Auswertung fehlgeschlagen', 'error'); return; }
            const ys = d.years.includes(fin.year) ? d.years : [...d.years, fin.year].sort((a, b) => b - a);
            $('#fin-year').innerHTML = ys.map(y => `<option value="${y}"${y === fin.year ? ' selected' : ''}>${y}</option>`).join('');
            renderFinance(d.report);
        } catch (e) {
            showToast('Keine Verbindung zum Server', 'error');
        }
    }

    function renderFinance(r) {
        const t = r.totals;
        const money = v => formatCurrency(v || 0);
        $('#fin-label').textContent = `${r.label} · ${r.basis === 'payment' ? 'bezahlte Rechnungen nach Zahlungsdatum' : 'Rechnungen nach Rechnungsdatum'}`;
        $('#fin-orphans-label').textContent = `Rechnungen gelöschter Gäste einbeziehen${r.orphanCount ? ` (${r.orphanCount})` : ''}`;
        const tile = (label, value, sub, cls = '') => `<div class="card stat-card ${cls}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div>${sub ? `<div class="review-sub">${sub}</div>` : ''}</div>`;
        $('#fin-kpis').innerHTML = [
            tile('Einnahmen brutto', money(t.brutto), `${t.invoices} Rechnung${t.invoices === 1 ? '' : 'en'}`, 'stat-card-total'),
            tile('Einnahmen netto', money(t.netto), `Umsatzsteuer ${money(t.ust)}`),
            tile('Kurtaxe', money(t.kurtaxe), 'aus den Rechnungspositionen'),
            tile('Ausgaben', money(t.expenses), `${t.expenseCount} Beleg${t.expenseCount === 1 ? '' : 'e'}`),
            tile('Ergebnis', money(t.result), `netto ${money(t.resultNet)}`),
            tile('Offen', money(t.open), t.open ? 'noch nicht bezahlt' : 'alles bezahlt')
        ].join('');

        const num = v => `<td class="num">${v}</td>`;
        $('#fin-months').innerHTML = `<thead><tr><th>Monat</th><th class="num">Rechn.</th><th class="num">Netto</th><th class="num">USt</th><th class="num">Brutto</th><th class="num">Kurtaxe</th><th class="num">Offen</th><th class="num">Ausgaben</th><th class="num">Ergebnis</th></tr></thead><tbody>` +
            r.months.map(m => `<tr class="${!m.count && !m.expenses ? 'muted' : ''}"><td>${m.label}</td>${num(m.count)}${num(money(m.netto))}${num(money(m.ust))}${num(money(m.brutto))}${num(m.kurtaxe ? money(m.kurtaxe) : '–')}${num(m.open ? money(m.open) : '–')}${num(money(m.expenses))}<td class="num ${m.result < 0 ? 'neg' : ''}">${money(m.result)}</td></tr>`).join('') +
            `</tbody><tfoot><tr><td>Summe</td>${num(t.invoices)}${num(money(t.netto))}${num(money(t.ust))}${num(money(t.brutto))}${num(money(t.kurtaxe))}${num(money(t.open))}${num(money(t.expenses))}<td class="num ${t.result < 0 ? 'neg' : ''}">${money(t.result)}</td></tr></tfoot>`;

        $('#fin-vat').innerHTML = r.vat.length ? `<thead><tr><th>Steuersatz</th><th class="num">Rechn.</th><th class="num">Netto</th><th class="num">USt</th><th class="num">Brutto</th></tr></thead><tbody>` +
            r.vat.map(v => `<tr><td>${escapeHtml(v.label)}</td>${num(v.count)}${num(money(v.netto))}${num(money(v.ust))}${num(money(v.brutto))}</tr>`).join('') +
            `</tbody><tfoot><tr><td>Summe</td>${num(t.invoices)}${num(money(t.netto))}${num(money(t.ust))}${num(money(t.brutto))}</tr></tfoot>`
            : '<tbody><tr><td class="muted">Keine Rechnungen im Zeitraum.</td></tr></tbody>';
        const kinds = [['Übernachtung', t.stay], ['Reinigung', t.cleaning], ['Kurtaxe', t.kurtaxe], ['Sonstiges', t.other]].filter(k => k[1]);
        $('#fin-kinds').innerHTML = kinds.length ? '<tbody>' + kinds.map(([k, v]) => `<tr><td>${k}</td>${num(money(v))}</tr>`).join('') + '</tbody>' : '<tbody><tr><td class="muted">–</td></tr></tbody>';

        $('#fin-categories').innerHTML = r.expenseCategories.length ? `<thead><tr><th>Kategorie</th><th class="num">Belege</th><th class="num">Betrag</th></tr></thead><tbody>` +
            r.expenseCategories.map(c => `<tr><td>${escapeHtml(c.category)}</td>${num(c.count)}${num(money(c.amount))}</tr>`).join('') +
            `</tbody><tfoot><tr><td>Summe</td>${num(t.expenseCount)}${num(money(t.expenses))}</tr></tfoot>`
            : '<tbody><tr><td class="muted">Keine Ausgaben im Zeitraum.</td></tr></tbody>';

        $('#fin-invoices').innerHTML = r.invoices.length ? `<thead><tr><th>Nr.</th><th>Datum</th><th>Gast</th><th>Aufenthalt</th><th>Kanal</th><th class="num">Netto</th><th class="num">USt</th><th class="num">Brutto</th><th>Bezahlt</th></tr></thead><tbody>` +
            r.invoices.map(i => `<tr><td>${escapeHtml(i.number)}</td><td>${fmtDEfull(i.date)}</td><td>${escapeHtml(i.guest)}${i.note ? `<br><small class="muted">${escapeHtml(i.note)}</small>` : ''}</td>
                <td>${i.arrival ? `${fmtDE(i.arrival)}–${fmtDEfull(i.departure)}` : '–'}${i.nights ? ` <small class="muted">(${i.nights} N.)</small>` : ''}</td><td>${escapeHtml(i.channel)}</td>
                ${num(money(i.netto))}${num(money(i.ust))}${num(money(i.brutto))}<td>${i.paid === 'ja' ? `<span class="fin-paid">bezahlt</span>${i.paymentDate ? ` <small class="muted">${fmtDEfull(i.paymentDate)}</small>` : ''}` : '<span class="fin-open">offen</span>'}</td></tr>`).join('') + '</tbody>'
            : '<tbody><tr><td class="muted">Keine Rechnungen im Zeitraum.</td></tr></tbody>';
        $('#fin-stays-note').textContent = t.staysWithoutInvoice
            ? `${t.staysWithoutInvoice} von ${t.stays} Aufenthalten im Zeitraum haben keine Rechnung hier (z. B. Booking.com/Airbnb, die über das Portal abrechnen). Sie stehen im Export im Blatt „Belegung“.`
            : (t.stays ? `Alle ${t.stays} Aufenthalte im Zeitraum haben eine Rechnung.` : '');
        $('#fin-pdfs').disabled = !t.invoices;
        const nReceipts = (r.expenses || []).filter(e => e.receipt === 'ja').length;
        const rz = $('#fin-receipts');
        if (rz) { rz.hidden = !nReceipts; rz.textContent = `Alle Belege als ZIP (${nReceipts})`; }
    }

    if (viewFinance) {
        $('#fin-mode').addEventListener('click', e => {
            const b = e.target.closest('button[data-mode]');
            if (!b) return;
            if (b.dataset.mode === 'custom' && !fin.from) { const p = finPeriod(); fin.from = p.from; fin.to = p.to; }
            fin.mode = b.dataset.mode;
            loadFinance();
        });
        $('#fin-year').addEventListener('change', e => { fin.year = parseInt(e.target.value, 10); loadFinance(); });
        $('#fin-quarter').addEventListener('change', e => { fin.quarter = parseInt(e.target.value, 10); loadFinance(); });
        $('#fin-month').addEventListener('change', e => { fin.month = parseInt(e.target.value, 10); loadFinance(); });
        ['#fin-from', '#fin-to'].forEach(sel => $(sel).addEventListener('change', () => {
            if ($('#fin-from').value && $('#fin-to').value) { fin.from = $('#fin-from').value; fin.to = $('#fin-to').value; loadFinance(); }
        }));
        $('#fin-basis').addEventListener('change', e => { fin.basis = e.target.value; loadFinance(); });
        $('#fin-orphans').addEventListener('change', e => { fin.orphans = e.target.checked; loadFinance(); });

        // Invoice PDFs: made on the server one by one, so show progress and errors instead of a blank download
        $('#fin-pdfs').addEventListener('click', async () => {
            const btn = $('#fin-pdfs');
            const note = $('#fin-pdf-note');
            btn.disabled = true;
            const old = btn.textContent;
            btn.textContent = 'PDFs werden erstellt …';
            note.textContent = 'Das dauert ein paar Sekunden pro Rechnung. Bitte die Seite offen lassen.';
            try {
                const res = await fetch('/api/finance/invoices.zip?' + finQuery());
                if (!res.ok) {
                    let msg = 'PDF-Export fehlgeschlagen';
                    try { msg = (await res.json()).error || msg; } catch (e) { /* not JSON */ }
                    throw new Error(msg);
                }
                const blob = await res.blob();
                const name = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'Rechnungen.zip';
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = name;
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
                note.textContent = `Fertig: ${name}`;
            } catch (e) {
                note.textContent = '';
                showToast(e.message, 'error');
            } finally {
                btn.textContent = old;
                btn.disabled = false;
            }
        });
    }

    // =======================
    // Expenses Module
    // =======================
    // Ausgaben & Belege (Telegram-Fotos, Uploads, Paperless)
    const ex = { rows: [], years: [], categories: [], year: String(new Date().getFullYear()), category: '', q: '', paperlessReady: false, paperlessUrl: null, editing: null, file: null, scan: null, poll: null };
    const exMoney = n => formatCurrency(Number(n) || 0);
    const exNum = v => {
        const t = String(v == null ? '' : v).replace(/[€\s]/g, '');
        if (!t) return null;
        const n = parseFloat(/,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, ''));
        return Number.isFinite(n) ? n : null;
    };
    const exFmtNum = n => n == null || n === '' ? '' : Number(n).toFixed(2).replace('.', ',');

    async function loadExpenses() {
        const qs = new URLSearchParams();
        if (ex.year) qs.set('year', ex.year);
        if (ex.category) qs.set('category', ex.category);
        if (ex.q) qs.set('q', ex.q);
        const d = await apiJson('/api/expenses?' + qs).catch(() => null);
        if (!d || !d.success) { $('#expenses-list').innerHTML = '<tr class="ex-empty-row"><td colspan="6" class="ex-empty">Ausgaben konnten nicht geladen werden.</td></tr>'; return; }
        ex.rows = d.expenses; ex.years = d.years || []; ex.categories = d.categories || [];
        ex.paperlessReady = !!d.paperlessReady; ex.paperlessUrl = d.paperlessUrl;
        renderExpenseFilters();
        renderExpensesList();
        // Paperless-Status von gerade hochgeladenen Belegen nachladen
        clearTimeout(ex.poll);
        if (ex.rows.some(r => r.paperless_status === 'pending') && currentView === 'expenses') ex.poll = setTimeout(loadExpenses, 5000);
    }

    function renderExpenseFilters() {
        const yNow = String(new Date().getFullYear());
        const years = [...new Set([yNow, ...ex.years])].sort().reverse();
        $('#ex-year').innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('') + '<option value="">Alle Jahre</option>';
        $('#ex-year').value = ex.year;
        const cats = [...new Set([...ex.categories, ...ex.rows.map(r => r.category).filter(Boolean)])];
        $('#ex-category').innerHTML = '<option value="">Alle Kategorien</option>' + cats.map(c => `<option>${escapeHtml(c)}</option>`).join('');
        $('#ex-category').value = ex.category;
        $('#btn-sync-paperless').hidden = !ex.paperlessReady || !canDo('finance', 'edit');
        $('#btn-new-expense').hidden = !canDo('finance', 'edit');
    }

    function renderExpensesList() {
        const list = $('#expenses-list');
        const rows = ex.rows;
        const sum = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        const vat = rows.reduce((s, r) => s + (Number(r.vat_amount) || 0), 0);
        const withFile = rows.filter(r => r.hasReceipt).length;
        const byCat = {};
        rows.forEach(r => { const c = r.category || 'Ohne Kategorie'; byCat[c] = (byCat[c] || 0) + (Number(r.amount) || 0); });
        const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
        const tile = (label, value, sub) => `<div class="card stat-card"><div class="stat-label">${label}</div><div class="stat-value">${value}</div>${sub ? `<div class="review-sub">${sub}</div>` : ''}</div>`;
        $('#ex-kpis').innerHTML = [
            tile(ex.year ? `Ausgaben ${ex.year}` : 'Ausgaben gesamt', exMoney(sum), `${rows.length} Ausgabe${rows.length === 1 ? '' : 'n'}${ex.category || ex.q ? ' (gefiltert)' : ''}`),
            tile('Mit Beleg', `${withFile} / ${rows.length}`, rows.length && withFile < rows.length ? `${rows.length - withFile} ohne Foto/PDF` : 'alle belegt'),
            tile('Vorsteuer', exMoney(vat), 'soweit auf den Belegen erkannt'),
            tile('Größte Kategorie', top ? escapeHtml(top[0]) : '–', top ? exMoney(top[1]) : '').replace('class="stat-value"', 'class="stat-value ex-kpi-text"')
        ].join('');
        if (!rows.length) {
            list.innerHTML = `<tr class="ex-empty-row"><td colspan="6" class="ex-empty">${ex.q || ex.category ? 'Keine Ausgaben in dieser Auswahl.' : 'Noch keine Ausgaben in diesem Zeitraum. Schick ein Foto vom Kassenbon an den Telegram-Bot oder lege oben eine Ausgabe an.'}</td></tr>`;
            return;
        }
        const edit = canDo('finance', 'edit');
        const icoEdit = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/></svg>';
        const icoDel = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>';
        list.innerHTML = rows.map(r => {
            const who = r.vendor || r.description || 'Ausgabe';
            const sub = [r.vendor && r.description ? r.description : '', r.payment_method, r.invoice_number ? `Nr. ${r.invoice_number}` : '', r.sourceLabel].filter(Boolean).map(escapeHtml).join(' · ');
            const chips = [];
            if (r.receipt_mime || r.paperless_id) chips.push(`<a class="ex-chip file" href="/api/expenses/${r.id}/receipt" target="_blank" rel="noopener" title="${escapeHtml(r.receipt_name || 'Beleg ansehen')}">📎 ${r.receipt_mime && /pdf/.test(r.receipt_mime) ? 'PDF' : r.receipt_mime ? 'Foto' : 'Beleg'}</a>`);
            if (r.paperless_id) {
                chips.push(ex.paperlessUrl ? `<a class="ex-chip pl-done" href="${escapeHtml(ex.paperlessUrl)}/documents/${r.paperless_id}/details" target="_blank" rel="noopener" title="In Paperless öffnen">✓ Paperless</a>` : '<span class="ex-chip pl-done">✓ Paperless</span>');
            } else if (r.paperless_status === 'pending') {
                chips.push('<span class="ex-chip pl-pending">Paperless …</span>');
            } else if (r.paperless_status === 'error' && r.receipt_mime) {
                chips.push(`<button type="button" class="ex-chip pl-error" data-ex="pl" title="${escapeHtml(r.paperless_error || '')} – nochmal versuchen">⚠ Paperless</button>`);
            } else if (r.receipt_mime && ex.paperlessReady && edit) {
                chips.push(`<button type="button" class="ex-chip pl-send" data-ex="pl" title="Beleg an Paperless schicken">→ Paperless</button>`);
            }
            if (!chips.length) chips.push('<span class="ex-chip none">kein Beleg</span>');
            return `<tr data-id="${r.id}">
                <td class="ex-c-date">${fmtDEfull(r.date)}</td>
                <td class="ex-c-who"><div class="ex-who">${escapeHtml(who)}</div>${sub ? `<div class="ex-sub">${sub}</div>` : ''}</td>
                <td class="ex-c-cat"><span class="ex-cat">${escapeHtml(r.category || 'Ohne Kategorie')}</span></td>
                <td class="ex-c-rec"><div class="ex-receipt">${chips.join('')}</div></td>
                <td class="ex-c-amount text-right expense-amount">${exMoney(r.amount)}</td>
                <td class="ex-c-act">${edit ? `<div class="ex-actions"><button type="button" data-ex="edit" title="Bearbeiten">${icoEdit}</button><button type="button" class="del" data-ex="del" title="Löschen">${icoDel}</button></div>` : ''}</td>
            </tr>`;
        }).join('');
    }

    function exSetFile(file) {
        ex.file = file || null;
        const prev = $('#ex-preview');
        prev.style.backgroundImage = '';
        prev.textContent = '';
        if (!file) return;
        $('#ex-file-name').textContent = file.name || 'Beleg';
        if (/^image\//.test(file.type)) prev.style.backgroundImage = `url(${URL.createObjectURL(file)})`;
        else prev.textContent = '📄';
    }

    function exFill(d) {
        if (!d) return;
        if (d.vendor) $('#ex-vendor').value = d.vendor;
        if (d.date) $('#ex-date').value = d.date;
        if (d.amount != null) $('#ex-amount').value = exFmtNum(d.amount);
        if (d.category) $('#ex-cat').value = d.category;
        if (d.description) $('#ex-desc').value = d.description;
        if (d.vat_rate != null) $('#ex-vat-rate').value = String(d.vat_rate);
        if (d.vat_amount != null) $('#ex-vat').value = exFmtNum(d.vat_amount);
        if (d.payment_method) $('#ex-pay').value = d.payment_method;
        if (d.invoice_number) $('#ex-invno').value = d.invoice_number;
    }

    async function exScan(file) {
        exSetFile(file);
        const msg = $('#ex-scan-msg');
        msg.hidden = false; msg.className = 'nb-msg ex-scan-msg busy';
        msg.textContent = 'Beleg wird gelesen …';
        $('#ex-file-hint').textContent = file.size < 1048576 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1048576).toFixed(1).replace('.', ',')} MB`;
        const fd = new FormData();
        fd.append('receipt', file);
        const d = await apiJson('/api/expenses/scan', { method: 'POST', body: fd }).catch(() => null);
        if (ex.file !== file) return;
        if (!d || !d.success) { msg.className = 'nb-msg ex-scan-msg'; msg.textContent = (d && d.error) || 'Der Beleg konnte nicht gelesen werden. Bitte die Felder selbst ausfüllen.'; return; }
        ex.scan = d;
        exFill(d.result);
        const found = ['vendor', 'date', 'amount', 'category'].filter(k => d.result && d.result[k] != null).length;
        msg.className = 'nb-msg ex-scan-msg ' + (found >= 3 ? 'ok' : '');
        msg.textContent = `${d.engine === 'ki' ? 'KI' : 'Texterkennung'}: ${found} von 4 Angaben erkannt. Bitte kurz prüfen.` + (d.aiError ? ` (KI nicht erreichbar: ${d.aiError})` : '');
    }

    function openExpenseModal(row) {
        ex.editing = row || null; ex.file = null; ex.scan = null;
        $('#ex-form').reset();
        exSetFile(null);
        $('#ex-file-name').textContent = row && (row.receipt_mime || row.paperless_id) ? (row.receipt_name || 'Beleg vorhanden') : 'Beleg (Foto oder PDF)';
        $('#ex-file-hint').textContent = row ? (row.receipt_mime ? 'Neue Datei wählen, um den Beleg zu ersetzen.' : 'Foto oder PDF nachreichen.') : 'Wird automatisch ausgelesen. Ohne Beleg einfach die Felder ausfüllen.';
        $('#btn-ex-file').textContent = row && row.receipt_mime ? 'Ersetzen' : 'Datei wählen';
        $('#ex-scan-msg').hidden = true; $('#ex-msg').hidden = true;
        $('#ex-cat').innerHTML = ex.categories.map(c => `<option>${escapeHtml(c)}</option>`).join('');
        if (row && row.category && !ex.categories.includes(row.category)) $('#ex-cat').insertAdjacentHTML('afterbegin', `<option>${escapeHtml(row.category)}</option>`);
        $('#ex-title').textContent = row ? 'Ausgabe bearbeiten' : 'Neue Ausgabe';
        $('#ex-date').value = row ? row.date : berlinYmd();
        $('#ex-cat').value = row && row.category ? row.category : 'Sonstiges';
        if (row) exFill(row);
        $('#ex-pl-wrap').hidden = !ex.paperlessReady || (row && row.paperless_id);
        $('#ex-pl').checked = true;
        $('#modal-expense').style.display = 'flex';
        if (row && row.receipt_mime && /^image\//.test(row.receipt_mime)) $('#ex-preview').style.backgroundImage = `url(/api/expenses/${row.id}/receipt)`;
        else if (row && (row.receipt_mime || row.paperless_id)) $('#ex-preview').textContent = '📄';
    }
    const closeExpenseModal = () => { $('#modal-expense').style.display = 'none'; ex.file = null; };

    if ($('#modal-expense')) {
        $('#btn-new-expense').addEventListener('click', () => openExpenseModal(null));
        $('#btn-close-expense').addEventListener('click', closeExpenseModal);
        $('#btn-cancel-expense').addEventListener('click', closeExpenseModal);
        $('#modal-expense').addEventListener('click', e => { if (e.target.id === 'modal-expense') closeExpenseModal(); });
        $('#btn-ex-file').addEventListener('click', () => $('#ex-file').click());
        $('#ex-file').addEventListener('change', e => { const f = e.target.files[0]; if (f) exScan(f); e.target.value = ''; });
        $('#ex-vat-rate').addEventListener('change', () => {
            const a = exNum($('#ex-amount').value), r = parseFloat($('#ex-vat-rate').value);
            if (a != null && Number.isFinite(r)) $('#ex-vat').value = exFmtNum(Math.round((a - a / (1 + r / 100)) * 100) / 100);
        });
        // Datei auf das Formular oder die Hinweisfläche ziehen
        const dropOn = (el, onFile) => {
            ['dragenter', 'dragover'].forEach(t => el.addEventListener(t, e => { e.preventDefault(); el.classList.add('drag'); }));
            ['dragleave', 'drop'].forEach(t => el.addEventListener(t, e => { e.preventDefault(); el.classList.remove('drag'); }));
            el.addEventListener('drop', e => { const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) onFile(f); });
        };
        dropOn($('#ex-file-box'), f => exScan(f));
        dropOn($('#ex-drop'), f => { if (!canDo('finance', 'edit')) return; openExpenseModal(null); exScan(f); });
        $('#ex-drop').addEventListener('click', () => { if (canDo('finance', 'edit')) { openExpenseModal(null); $('#ex-file').click(); } });

        $('#ex-year').addEventListener('change', e => { ex.year = e.target.value; loadExpenses(); });
        $('#ex-category').addEventListener('change', e => { ex.category = e.target.value; loadExpenses(); });
        let exT = null;
        $('#ex-search').addEventListener('input', e => { clearTimeout(exT); exT = setTimeout(() => { ex.q = e.target.value.trim(); loadExpenses(); }, 250); });

        $('#ex-form').addEventListener('submit', async e => {
            e.preventDefault();
            const msg = $('#ex-msg');
            const amount = exNum($('#ex-amount').value);
            if (amount == null || amount < 0) { msg.hidden = false; msg.textContent = 'Bitte einen Betrag eingeben.'; return; }
            if (!$('#ex-date').value) { msg.hidden = false; msg.textContent = 'Bitte ein Datum eingeben.'; return; }
            const fd = new FormData();
            const fields = {
                date: $('#ex-date').value, amount: String(amount), vendor: $('#ex-vendor').value, category: $('#ex-cat').value,
                description: $('#ex-desc').value, vat_rate: $('#ex-vat-rate').value, vat_amount: exNum($('#ex-vat').value) ?? '',
                payment_method: $('#ex-pay').value, invoice_number: $('#ex-invno').value
            };
            Object.entries(fields).forEach(([k, v]) => fd.append(k, v == null ? '' : v));
            if (ex.file) fd.append('receipt', ex.file);
            if (ex.scan) { fd.append('engine', ex.scan.engine || ''); fd.append('ocr_text', ex.scan.text || ''); }
            if (!$('#ex-pl-wrap').hidden) fd.append('paperless', $('#ex-pl').checked ? 'true' : 'false');
            const btn = $('#btn-save-expense');
            btn.disabled = true;
            const editing = ex.editing;
            const d = await apiJson(editing ? `/api/expenses/${editing.id}` : '/api/expenses', { method: editing ? 'PUT' : 'POST', body: fd }).catch(() => null);
            btn.disabled = false;
            if (!d || !d.success) { msg.hidden = false; msg.textContent = (d && d.error) || 'Speichern fehlgeschlagen'; return; }
            closeExpenseModal();
            // Bearbeitet mit neuem Beleg: auf Wunsch gleich an Paperless
            if (editing && fd.get('receipt') && fd.get('paperless') === 'true') apiJson(`/api/expenses/${editing.id}/paperless`, { method: 'POST' }).then(() => loadExpenses()).catch(() => { });
            showToast(d.paperless === 'pending' ? 'Ausgabe gespeichert, Beleg geht an Paperless' : 'Ausgabe gespeichert', 'success');
            if (!editing && d.expense && ex.year && d.expense.date.slice(0, 4) !== ex.year) ex.year = d.expense.date.slice(0, 4);
            loadExpenses();
        });

        $('#expenses-list').addEventListener('click', async e => {
            const b = e.target.closest('[data-ex]');
            if (!b) return;
            const id = b.closest('tr').dataset.id;
            const row = ex.rows.find(r => String(r.id) === id);
            if (!row) return;
            if (b.dataset.ex === 'edit') return openExpenseModal(row);
            if (b.dataset.ex === 'del') {
                if (!confirm(`Ausgabe „${row.vendor || row.description || 'Ausgabe'}“ über ${exMoney(row.amount)} löschen?${row.receipt_mime ? ' Die Belegdatei wird mit gelöscht (in Paperless bleibt sie).' : ''}`)) return;
                const d = await apiJson(`/api/expenses/${row.id}`, { method: 'DELETE' }).catch(() => null);
                if (d && d.success) { showToast('Ausgabe gelöscht'); loadExpenses(); } else showToast((d && d.error) || 'Löschen fehlgeschlagen', 'error');
                return;
            }
            if (b.dataset.ex === 'pl') {
                b.disabled = true; b.textContent = 'Paperless …';
                const d = await apiJson(`/api/expenses/${row.id}/paperless`, { method: 'POST' }).catch(() => null);
                showToast(d && d.success ? d.message : (d && d.error) || 'Paperless nicht erreichbar', d && d.success ? 'success' : 'error', 6000);
                loadExpenses();
            }
        });
    }

    async function syncPaperlessExpenses() {
        const btn = $('#btn-sync-paperless');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span class="update-spinner" style="width:14px; height:14px; border-width:2px;"></span> Übernahme läuft …';
        try {
            const data = await apiJson('/api/expenses/sync', { method: 'POST' });
            if (data.success) { showToast(data.message, 'success', 6000); loadExpenses(); }
            else showToast(data.error || 'Übernahme fehlgeschlagen', 'error', 6000);
        } catch (e) {
            showToast('Server-Fehler bei der Übernahme', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = originalText;
        }
    }

    btnSyncPaperless.addEventListener('click', syncPaperlessExpenses);

    // Einstellungen → Belege & KI-Erkennung
    var receiptSettingsLoaded = false;
    async function loadReceiptSettings() {
        const d = await apiJson('/api/receipts/settings').catch(() => null);
        if (!d || !d.success) { $('#rc-msg').textContent = (d && d.error) || 'Einstellungen konnten nicht geladen werden.'; return; }
        const c = d.settings;
        $('#rc-ai-model').innerHTML = c.models.map(m => `<option value="${m.id}">${escapeHtml(m.label)}</option>`).join('');
        $('#rc-ai-enabled').checked = !!c.ai.enabled;
        $('#rc-ai-key').value = c.ai.apiKey || '';
        $('#rc-ai-model').value = c.ai.model;
        $('#rc-ask-bot').checked = !!c.askInBot;
        $('#rc-up-enabled').checked = !!c.upload.enabled;
        $('#rc-up-tags').value = c.upload.tags || '';
        $('#rc-up-doctype').value = c.upload.docType || '';
        $('#rc-up-field').value = c.upload.amountField || '';
        $('#rc-up-corr').checked = !!c.upload.correspondent;
        $('#rc-up-cattag').checked = !!c.upload.categoryTag;
        $('#rc-up-create').checked = !!c.upload.createMissing;
        $('#rc-im-tag').value = c.import.tag || '';
        $('#rc-im-field').value = c.import.amountField || '';
        $('#rc-im-auto').checked = !!c.import.auto;
        $('#rc-pl-state').textContent = c.paperlessReady ? 'Paperless ist verbunden (Zugang unter „Paperless NGX“).' : 'Paperless ist noch nicht eingerichtet: Adresse und Token unter „Paperless NGX“ eintragen.';
        $('#rc-msg').textContent = '';
        receiptSettingsLoaded = true;
    }
    const receiptSettingsBody = () => ({
        ai: { enabled: $('#rc-ai-enabled').checked, apiKey: $('#rc-ai-key').value.trim(), model: $('#rc-ai-model').value },
        askInBot: $('#rc-ask-bot').checked,
        upload: { enabled: $('#rc-up-enabled').checked, tags: $('#rc-up-tags').value, docType: $('#rc-up-doctype').value, amountField: $('#rc-up-field').value,
            correspondent: $('#rc-up-corr').checked, categoryTag: $('#rc-up-cattag').checked, createMissing: $('#rc-up-create').checked },
        import: { tag: $('#rc-im-tag').value, amountField: $('#rc-im-field').value, auto: $('#rc-im-auto').checked }
    });
    document.addEventListener('click', e => {
        const j = e.target.closest('.nav-jump');
        if (!j) return;
        e.preventDefault();
        const item = document.querySelector(`.nav-item[data-target="${j.dataset.jump}"]`);
        if (item) item.click();
    });
    if ($('#settings-receipts')) {
        $('#btn-rc-save').addEventListener('click', async () => {
            const d = await apiJson('/api/receipts/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(receiptSettingsBody()) }).catch(() => null);
            $('#rc-msg').textContent = d && d.success ? '✓ Gespeichert.' : (d && d.error) || 'Speichern fehlgeschlagen';
            if (d && d.success) showToast('Belege & KI gespeichert', 'success');
        });
        $('#btn-rc-test-ai').addEventListener('click', async () => {
            $('#rc-msg').textContent = 'Teste die KI …';
            const d = await apiJson('/api/receipts/test-ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: $('#rc-ai-key').value.trim(), model: $('#rc-ai-model').value }) }).catch(() => null);
            $('#rc-msg').textContent = d && d.success ? `✓ ${d.message}` : `✗ ${(d && d.error) || 'Test fehlgeschlagen'}`;
        });
        $('#btn-rc-test-pl').addEventListener('click', async () => {
            $('#rc-msg').textContent = 'Prüfe Paperless (gespeicherte Einstellungen) …';
            const d = await apiJson('/api/receipts/test-paperless', { method: 'POST' }).catch(() => null);
            $('#rc-msg').innerHTML = d && d.success ? '✓ Paperless erreichbar.<br>' + d.lines.map(escapeHtml).join('<br>') : `✗ ${escapeHtml((d && d.error) || 'Paperless nicht erreichbar')}`;
        });
    }



    // =======================
    // Anschriften prüfen (invoices/guests that probably carry another guest's address)
    // =======================
    const modalAddrCheck = $('#modal-addr-check');
    async function openAddressCheck() {
        if (!modalAddrCheck) return;
        modalAddrCheck.style.display = 'flex';
        const body = $('#addr-check-body');
        body.innerHTML = '<p class="ac-empty">Wird geprüft …</p>';
        let d = null;
        try { d = await apiJson('/api/invoices/address-check'); } catch (e) { d = null; }
        if (!d || !d.success) { body.innerHTML = `<p class="ac-empty">${escapeHtml((d && d.error) || 'Prüfung fehlgeschlagen')}</p>`; return; }
        const nl = t => escapeHtml(t || '').replace(/\n/g, '<br>');
        const stay = x => x.arrival && x.departure ? `${fmtDEfull(x.arrival)} – ${fmtDEfull(x.departure)}` : '';
        const inv = d.invoices.map(x => `
            <div class="ac-item" data-kind="inv" data-id="${x.invoiceId}" data-key="${escapeHtml(x.key)}">
                <div class="ac-head"><b>Rechnung ${escapeHtml(x.number)} · ${escapeHtml(x.name)}</b><small>${stay(x)}${x.guestInvoice ? ' · vom Gast selbst erstellt' : ''}</small></div>
                ${x.reasons.map(r => `<div class="ac-reason">⚠️ ${escapeHtml(r)}</div>`).join('')}
                <div class="ac-addr">
                    <div><label>Steht auf der Rechnung</label><div class="ac-old">${nl(x.address)}</div></div>
                    <div><label>${x.suggestion ? `Richtige Anschrift (Vorschlag: ${escapeHtml(x.suggestionSource)})` : 'Richtige Anschrift'}</label><textarea>${escapeHtml(x.suggestion || '')}</textarea></div>
                </div>
                <div class="ac-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-ac="save">Anschrift übernehmen</button>
                    <button type="button" class="btn btn-outline btn-sm" data-ac="open">Rechnung öffnen</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-ac="ok">Ist richtig</button>
                </div>
            </div>`).join('');
        const gst = d.guests.map(x => `
            <div class="ac-item" data-kind="guest" data-id="${x.guestId}" data-key="${escapeHtml(x.key)}">
                <div class="ac-head"><b>Gast ${escapeHtml(x.name)}</b></div>
                ${x.reasons.map(r => `<div class="ac-reason">⚠️ ${escapeHtml(r)}</div>`).join('')}
                <div class="ac-addr">
                    <div><label>Gespeicherte Anschrift</label><div class="ac-old">${nl(x.address)}</div></div>
                    <div><label>${x.suggestion ? `Richtige Anschrift (Vorschlag: ${escapeHtml(x.suggestionSource)})` : 'Richtige Anschrift (leer lassen, wenn unbekannt)'}</label><textarea>${escapeHtml(x.suggestion || '')}</textarea></div>
                </div>
                <div class="ac-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-ac="save">Anschrift speichern</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-ac="ok">Ist richtig</button>
                </div>
            </div>`).join('');
        if (!inv && !gst) { body.innerHTML = '<p class="ac-empty">✅ Keine auffälligen Anschriften gefunden.</p>'; return; }
        body.innerHTML =
            (inv ? `<h4 class="ac-section">Rechnungen (${d.invoices.length})</h4>${inv}<p class="ac-note">Wurde eine Rechnung schon verschickt: nach dem Korrigieren über „Rechnung öffnen“ das PDF neu erstellen und dem Gast schicken.</p>` : '') +
            (gst ? `<h4 class="ac-section">Gästeliste (${d.guests.length})</h4>${gst}<p class="ac-note">Eine leere Anschrift ist besser als eine falsche: sie wird beim nächsten Meldeschein oder der nächsten Anschrift per Telegram gefüllt.</p>` : '');
    }

    if (modalAddrCheck) {
        $('#btn-close-addr-check').addEventListener('click', () => { modalAddrCheck.style.display = 'none'; });
        modalAddrCheck.addEventListener('click', async e => {
            if (e.target === modalAddrCheck) { modalAddrCheck.style.display = 'none'; return; }
            const btn = e.target.closest('[data-ac]');
            if (!btn) return;
            const item = btn.closest('.ac-item');
            const { kind, id, key } = item.dataset;
            const act = btn.dataset.ac;
            const post = (url, payload) => apiJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            try {
                if (act === 'open') { modalAddrCheck.style.display = 'none'; return loadArchivedInvoiceById(id); }
                let r;
                if (act === 'ok') r = await post('/api/invoices/address-check/ack', { key });
                else {
                    const address = item.querySelector('textarea').value.trim();
                    if (kind === 'inv' && address.length < 5) { showToast('Bitte die richtige Anschrift eintragen', 'error'); return; }
                    r = await post(kind === 'inv' ? `/api/invoices/${id}/address` : `/api/guests/${id}/address`, { address });
                }
                if (!r || !r.success) { showToast((r && r.error) || 'Speichern fehlgeschlagen', 'error'); return; }
                showToast(act === 'ok' ? 'Als richtig markiert' : 'Anschrift gespeichert', 'success');
                item.remove();
                if (kind === 'inv' && act === 'save') fetchArchive();
                if (!$('#addr-check-body .ac-item')) openAddressCheck();
                loadOverview();
            } catch (err) { showToast('Speichern fehlgeschlagen', 'error'); }
        });
    }

    async function loadArchivedInvoiceById(dbId) {
        if (!dbId) return;
        if (cachedArchive.length === 0) await fetchArchive();
        const index = cachedArchive.findIndex(inv => String(inv._dbId) === String(dbId));
        if (index === -1) {
            showToast('Rechnung nicht im Archiv gefunden', 'error');
            return;
        }
        loadArchivedInvoice(index);
        // Close guests modal and switch to invoice form
        const modalGuests = $('#modal-guests');
        if (modalGuests) modalGuests.style.display = 'none';
        switchView('invoice');
    }

    function loadArchivedInvoice(index) {
        const archive = getArchive();
        if (index < 0 || index >= archive.length) return;
        const d = archive[index];

        // Restore vermieter (from snapshot)
        if (d.vName) $('#v-name').value = d.vName;
        if (d.vAdresse) $('#v-adresse').value = d.vAdresse;
        if (d.vTelefon) $('#v-telefon').value = d.vTelefon;
        if (d.vEmail) $('#v-email').value = d.vEmail;
        if (d.vSteuernr) $('#v-steuernr').value = d.vSteuernr;

        // Guest
        $('#g-name').value = d.gName || '';
        $('#g-adresse').value = d.gAdresse || '';
        $('#g-email').value = d.gEmail || '';
        invoiceLink = { bookingId: d.bookingId || null, guestId: d.guestId || null };
        invoiceRecordId = d._dbId || null;
        setNumberWarning(null);

        // Invoice details
        $('#r-nummer').value = d.rNummer || '';
        $('#r-datum').value = d.rDatum || '';
        $('#a-anreise').value = d.aAnreise || '';
        $('#a-abreise').value = d.aAbreise || '';
        $('#mwst-satz').value = d.mwstSatz || '7';
        $('#kleinunternehmer').checked = d.kleinunternehmer || false;
        $('#mwst-group').style.display = d.kleinunternehmer ? 'none' : 'block';

        // Payment
        $('#z-bezahlt').checked = d.zBezahlt !== undefined ? d.zBezahlt : true;
        $('#z-methode').value = d.zMethode || 'PayPal';
        $('#z-datum').value = d.zDatum || '';
        $('#z-show-bank').checked = d.zShowBank || false;
        $('#fieldset-bank').style.display = d.zShowBank ? 'block' : 'none';

        // Bank
        if (d.bInhaber) $('#b-inhaber').value = d.bInhaber;
        if (d.bIban) $('#b-iban').value = d.bIban;
        if (d.bBic) $('#b-bic').value = d.bBic;
        if (d.bBank) $('#b-bank').value = d.bBank;

        // Positions
        positions = [];
        positionIdCounter = 0;
        if (d.positions && d.positions.length > 0) {
            d.positions.forEach(p => {
                const id = ++positionIdCounter;
                positions.push({ id, desc: p.desc || '', qty: p.qty || 0, price: p.price || 0 });
            });
        }
        renderPositions();
        updateSummary();
        updateNights();

        // Restore Nuki PIN from archived data
        if (d.nukiPin) {
            $('#nuki-pin-result').style.display = 'block';
            $('#nuki-pin-code').textContent = d.nukiPin;
        } else {
            $('#nuki-pin-result').style.display = 'none';
        }

        updatePreview();
        saveDraft();

        showToast(`Rechnung ${d.rNummer} geladen`);
    }


    async function downloadArchivedPdf(dbId, rNummer) {
        if (!dbId) { showToast('Keine Rechnungs-ID', 'error'); return; }
        try {
            showToast('PDF wird generiert...', 'info');
            const res = await fetch(`/api/invoices/${dbId}/pdf`);
            if (!res.ok) {
                const err = await res.json().catch(() => ({ error: 'Unbekannter Fehler' }));
                showToast('PDF Fehler: ' + (err.error || res.statusText), 'error');
                return;
            }
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Rechnung-${rNummer || dbId}.pdf`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (e) {
            showToast('Download fehlgeschlagen: ' + e.message, 'error');
        }
    }

    // =======================
    // Settings Modal
    // =======================
    btnSettings.addEventListener('click', () => {
        modalSettings.style.display = 'flex';
        settingsDirty = false;
        if (canDo('settings')) {
            // Always show the stored values, not the ones from when the page was opened (another device,
            // Telegram or the bot may have changed them in the meantime)
            loadAllSettings();
            loadChangelog();
            loadTelegramRequests();
        } else {
            // Without the settings right only "Benutzer & Rechte" and the own push device are offered
            openSettingsPage(canDo('users') ? 'users' : 'push');
        }
    });
    const navUsers = $('#nav-users');
    if (navUsers) navUsers.addEventListener('click', () => {
        modalSettings.style.display = 'flex';
        openSettingsPage('users');
        if (window.innerWidth <= 768) appWrapper.classList.remove('sidebar-open');
    });

    const settingsModal = $('.settings-modal');

    btnCloseSettings.addEventListener('click', () => {
        modalSettings.style.display = 'none';
        settingsModal.classList.remove('designer-active');
    });

    modalSettings.addEventListener('click', (e) => {
        if (e.target === modalSettings) {
            modalSettings.style.display = 'none';
            settingsModal.classList.remove('designer-active');
        }
    });

    btnSaveSettings.addEventListener('click', async () => {
        await saveAllSettings();
        await saveBranding();
        modalSettings.style.display = 'none';
        settingsModal.classList.remove('designer-active');
    });

    // Settings Sidebar Navigation
    document.querySelectorAll('.settings-sidebar .nav-item').forEach(item => {
        item.addEventListener('click', async (e) => {
            e.preventDefault();
            const targetId = item.dataset.target;
            const targetPage = $('#' + targetId);
            const pageTitle = item.textContent;

            if (targetPage) {
                // Update Sidebar
                item.closest('.sidebar-nav').querySelectorAll('.nav-item').forEach(nav => nav.classList.remove('active'));
                item.classList.add('active');

                // Update Content
                document.querySelectorAll('.settings-page').forEach(page => page.classList.remove('active'));
                targetPage.classList.add('active');

                // Update Breadcrumbs
                const bcPage = $('#settings-current-page');
                if (bcPage) bcPage.textContent = pageTitle;

                if (targetId === 'settings-push') loadPushSettings();
                if (targetId === 'settings-users') loadUsers();
                if (targetId === 'settings-backup') loadBackup();
                // The backup page saves with its own button (separate API); the general save button would confuse there
                const cf = document.querySelector('#modal-settings .content-footer');
                if (cf) cf.style.display = targetId === 'settings-backup' ? 'none' : '';
                if (targetId === 'settings-tvbox') { loadTvbox(); loadTvGuest(); loadTvNotices(); }
                if (targetId === 'settings-printer') loadPrinter();
                if (targetId === 'settings-receipts') loadReceiptSettings();

                // Toggle larger modal for designer
                if (targetId === 'settings-invoice-designer') {
                    settingsModal.classList.add('designer-active');
                    await loadTemplateConfig();
                } else {
                    settingsModal.classList.remove('designer-active');
                }
            }
        });
    });

    // Helper to switch to a specific settings page
    function openSettingsPage(pageId) {
        const item = $(`.nav-item[data-target="settings-${pageId}"]`);
        if (item) item.click();
    }

    // =======================
    // Sidebar Toggle (Mobile)
    // =======================
    const sidebar = $('#sidebar');
    const btnHamburger = $('#btn-hamburger');

    if (btnHamburger) {
        btnHamburger.addEventListener('click', () => {
            sidebar.classList.toggle('open');
            // Create/toggle overlay
            let overlay = document.querySelector('.sidebar-overlay');
            if (!overlay) {
                overlay = document.createElement('div');
                overlay.className = 'sidebar-overlay';
                document.body.appendChild(overlay);
                overlay.addEventListener('click', () => {
                    sidebar.classList.remove('open');
                    overlay.classList.remove('active');
                });
            }
            overlay.classList.toggle('active');
        });
    }

    // Close sidebar when clicking a nav item on mobile
    document.querySelectorAll('.sidebar-item').forEach(item => {
        item.addEventListener('click', () => {
            if (window.innerWidth <= 768) {
                sidebar.classList.remove('open');
                const overlay = document.querySelector('.sidebar-overlay');
                if (overlay) overlay.classList.remove('active');
            }
        });
    });

    // =======================
    // Booking Toggle (collapsible)
    // =======================
    const bookingToggle = $('#booking-toggle');
    const bookingBody = $('#booking-body');

    if (bookingToggle && bookingBody) {
        bookingToggle.addEventListener('click', () => {
            const isOpen = bookingBody.style.display !== 'none';
            bookingBody.style.display = isOpen ? 'none' : 'block';
            bookingToggle.classList.toggle('open', !isOpen);
        });
    }

    // =======================
    // Preview Scale
    // =======================
    function updatePreviewScale() {
        const previewColumn = $('#preview-panel');
        if (!previewColumn) return;
        const availableWidth = previewColumn.clientWidth - 4; // 4px for border/padding
        if (availableWidth <= 0) return;
        const pageWidthMm = 210; // A4 width in mm
        const pageWidthPx = pageWidthMm * 3.7795; // mm to px (~793.7px)
        const scale = Math.max(availableWidth / pageWidthPx, 0.15); // no max cap, just a minimum
        document.documentElement.style.setProperty('--preview-scale', scale);
    }

    // Initial scaling on load (will be 0 if hidden, but we catch it in showApp)
    updatePreviewScale();
    window.addEventListener('resize', updatePreviewScale);

    async function createNukiPin() {
        const fromDate = $('#a-anreise').value;
        const toDate = $('#a-abreise').value;
        const guestName = $('#g-name').value || 'Gast';

        if (!fromDate || !toDate) {
            showToast('Bitte Anreise- und Abreisedatum wählen!', 'error');
            return;
        }

        btnNukiPin.disabled = true;
        btnNukiPin.textContent = 'Generiere PIN...';

        try {
            const response = await fetch('/api/nuki/create-pin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ arrival: fromDate, departure: toDate, guestName, fromTime: ($('#nuki-pin-time') && $('#nuki-pin-time').value) || '' })
            });

            const data = await response.json();

            if (data.success) {
                $('#nuki-pin-result').style.display = 'block';
                $('#nuki-pin-code').textContent = data.pin;
                showToast(data.updated ? 'Vorhandenen Türcode auf den Zeitraum angepasst 🔑' : 'Keypad-PIN erfolgreich generiert! 🔑', 'success');
                updatePreview();
                scheduleDraftSave();
            } else {
                showToast(`Nuki Fehler: ${data.details || data.error || 'Unbekannt'}`, 'error');
            }
        } catch (error) {
            console.error('Nuki API Error:', error);
            showToast('Verbindung zu Nuki fehlgeschlagen.', 'error');
        } finally {
            btnNukiPin.disabled = false;
            btnNukiPin.textContent = 'Keypad-PIN für Zeitraum generieren';
        }
    }

    btnNukiPin.addEventListener('click', createNukiPin);

    btnTestConnection.addEventListener('click', async () => {
        const url = $('#pl-url').value.replace(/\/+$/, '');
        const token = $('#pl-token').value;

        if (!url || !token) {
            showToast('Bitte URL und Token eingeben', 'error');
            return;
        }

        btnTestConnection.disabled = true;
        btnTestConnection.textContent = 'Teste…';

        try {
            // Use server-side proxy to test connection (supports custom certificates)
            const response = await fetch('/api/settings/paperless/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url, token })
            });

            const result = await response.json();

            if (result.success) {
                showToast('Paperless-Verbindung erfolgreich! ✓', 'success');
            } else {
                showToast(`Paperless-Fehler: ${result.error}`, 'error');
            }
        } catch (err) {
            showToast(`Verbindungsfehler: ${err.message}`, 'error');
        } finally {
            btnTestConnection.disabled = false;
            btnTestConnection.textContent = 'Paperless testen';
        }
    });

    // Certificate Upload
    $('#btn-upload-cert')?.addEventListener('click', async () => {
        const fileInput = $('#paperless-cert-file');
        if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
            showToast('Bitte wähle eine Zertifikatsdatei aus', 'error');
            return;
        }

        const formData = new FormData();
        formData.append('certificate', fileInput.files[0]);

        try {
            const res = await fetch('/api/settings/paperless/upload-cert', {
                method: 'POST',
                body: formData
            });
            const result = await res.json();
            if (result.success) {
                showToast('Zertifikat erfolgreich hochgeladen! 🔒', 'success');
                fileInput.value = '';
                loadCertStatus();
            } else {
                showToast(result.error || 'Upload fehlgeschlagen', 'error');
            }
        } catch (err) {
            showToast('Upload-Fehler: ' + err.message, 'error');
        }
    });

    // Delete Certificate
    $('#btn-delete-cert')?.addEventListener('click', async () => {
        if (!confirm('Möchtest du das Zertifikat wirklich löschen?')) return;

        try {
            const res = await fetch('/api/settings/paperless/cert', { method: 'DELETE' });
            const result = await res.json();
            if (result.success) {
                showToast('Zertifikat gelöscht', 'success');
                loadCertStatus();
            } else {
                showToast(result.error || 'Löschen fehlgeschlagen', 'error');
            }
        } catch (err) {
            showToast('Fehler beim Löschen: ' + err.message, 'error');
        }
    });

    // Load Certificate Status
    async function loadCertStatus() {
        try {
            const res = await fetch('/api/settings/paperless/cert-status');
            const result = await res.json();
            if (result.success && result.certificate.exists) {
                $('#cert-status-display').style.display = 'block';
                const date = new Date(result.certificate.uploadedAt);
                $('#cert-upload-date').textContent = date.toLocaleDateString('de-DE') + ' ' + date.toLocaleTimeString('de-DE');
            } else {
                $('#cert-status-display').style.display = 'none';
            }
        } catch (err) {
            console.error('Cert Status Error:', err);
        }
    }

    // Load cert status on settings open
    const settingsPaperlessTab = document.querySelector('.nav-item[data-target="settings-paperless"]');
    if (settingsPaperlessTab) {
        settingsPaperlessTab.addEventListener('click', loadCertStatus);
    }

    // =======================
    // SMTP: send a test mail with what is in the form
    // =======================
    const btnSmtpTest = $('#btn-smtp-test');
    if (btnSmtpTest) {
        const toInput = $('#smtp-test-to');
        const box = $('#smtp-test-result');
        const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        try { const last = localStorage.getItem('fw-smtp-test-to'); if (last) toInput.value = last; } catch (e) { /* ignore */ }
        const showResult = (ok, html) => {
            box.style.display = 'block';
            box.style.background = ok ? 'rgba(46,125,50,.1)' : 'rgba(198,40,40,.1)';
            box.style.border = `1px solid ${ok ? 'rgba(46,125,50,.4)' : 'rgba(198,40,40,.4)'}`;
            box.innerHTML = html;
        };
        btnSmtpTest.addEventListener('click', async () => {
            if (!toInput.value.trim()) {
                const u = ($('#smtp-user').value || '').trim();
                if (/@/.test(u)) toInput.value = u;
            }
            const to = toInput.value.trim();
            if (!to) { showToast('Bitte eine Empfänger-Adresse für die Test-Mail eintragen', 'error'); toInput.focus(); return; }
            btnSmtpTest.disabled = true;
            btnSmtpTest.textContent = 'Sende …';
            box.style.display = 'none';
            try {
                const response = await fetch('/api/settings/smtp/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        host: $('#smtp-host').value, port: $('#smtp-port').value, user: $('#smtp-user').value,
                        pass: $('#smtp-pass').value, from: $('#smtp-from').value, to
                    })
                });
                const d = await response.json().catch(() => ({}));
                try { localStorage.setItem('fw-smtp-test-to', to); } catch (e) { /* ignore */ }
                const steps = (d.steps || []).map(s => `✅ ${esc(s)}`).join('<br>');
                if (d.success) {
                    showResult(true, `${steps}<br><b>Bitte jetzt im Postfach von ${esc(to)} nachsehen</b> (auch im Spam-Ordner). Kommt nichts an, nimmt der Mailserver die Mail zwar an, stellt sie aber nicht zu – dann beim Anbieter nachsehen (z. B. SPF/DKIM der Absender-Domain).`);
                    showToast('Test-Mail versendet ✓', 'success');
                } else {
                    showResult(false, `${steps ? steps + '<br>' : ''}❌ ${esc(d.error || response.statusText || 'Unbekannter Fehler')}`);
                    showToast('Test-Mail fehlgeschlagen', 'error');
                }
            } catch (err) {
                showResult(false, `❌ Keine Verbindung zur App: ${esc(err.message)}`);
            } finally {
                btnSmtpTest.disabled = false;
                btnSmtpTest.textContent = '✉️ Test-Mail senden';
            }
        });
    }

    $('#btn-nuki-test').addEventListener('click', async () => {
        const token = $('#nuki-token').value;
        const lockId = $('#nuki-lock-id').value;

        if (!token || !lockId) {
            showToast('Bitte Token und Lock-ID eingeben', 'error');
            return;
        }

        const btnNukiTest = $('#btn-nuki-test');
        btnNukiTest.disabled = true;
        btnNukiTest.textContent = 'Teste…';

        try {
            // Updated: Use server-side proxy route instead of CORS proxy
            const response = await fetch('/api/nuki/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token, lockId })
            });

            if (response.ok) {
                const data = await response.json();
                showToast(`Nuki-Verbindung erfolgreich! Lock: ${data.name} ✓`, 'success');
            } else {
                const err = await response.json();
                showToast(`Nuki-Fehler: ${err.error || response.statusText}`, 'error');
            }
        } catch (err) {
            showToast(`Nuki-Verbindungsfehler: ${err.message}`, 'error');
        } finally {
            btnNukiTest.disabled = false;
            btnNukiTest.textContent = 'Verbindung testen';
        }
    });

    // =======================
    // Manual calendar sync (Booking.com + Airbnb)
    // =======================
    const btnIcalSync = $('#btn-ical-sync');
    if (btnIcalSync) {
        btnIcalSync.addEventListener('click', async () => {
            const status = $('#ical-sync-status');
            btnIcalSync.disabled = true;
            btnIcalSync.textContent = '🔄 Frage ab …';
            if (status) status.textContent = '';
            try {
                // Send the URLs along so a freshly pasted link is saved and used right away
                const bUrl = ($('#booking-ical-url')?.value || '').trim();
                const aUrl = ($('#airbnb-ical-url')?.value || '').trim();
                const response = await fetch('/api/ical/sync', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ booking_ical: bUrl, airbnb_ical: aUrl })
                });
                const data = await response.json();
                if (!response.ok || !data.success) {
                    showToast(data.error || 'Abfrage fehlgeschlagen', 'error');
                    if (status) status.textContent = '❌ ' + (data.error || 'Fehler');
                    return;
                }
                const parts = data.feeds.map(f => f.ok
                    ? `${f.source}: ${f.events} Einträge, ${f.newCount} neu${f.cancelled ? ', ' + f.cancelled + ' storniert' : ''}`
                    : `${f.source}: Fehler (${f.error})`);
                const anyError = data.feeds.some(f => !f.ok);
                if (status) status.textContent = (anyError ? '⚠️ ' : '✅ ') + parts.join(' · ');
                showToast(
                    data.newCount > 0 ? `${data.newCount} neue Buchung(en) erkannt – Tür-Code angelegt` : 'Abfrage abgeschlossen – keine neuen Buchungen',
                    anyError ? 'error' : 'success'
                );
            } catch (err) {
                showToast('Abfrage fehlgeschlagen: ' + err.message, 'error');
            } finally {
                btnIcalSync.disabled = false;
                btnIcalSync.textContent = '🔄 Kalender jetzt abfragen';
            }
        });
    }

    // =======================
    // Print
    // =======================
    btnPrint.addEventListener('click', async () => {
        if (!(await ensureFreeInvoiceNumber())) return;
        archiveInvoice();
        window.print();
    });

    if (btnSaveInvoice) {
        btnSaveInvoice.addEventListener('click', () => {
            archiveInvoice();
        });
    }

    // =======================
    // E-Mail Versand (Server Version)
    // =======================
    async function sendCheckInEmail() {
        if (!(await ensureFreeInvoiceNumber())) return;
        const nr = $('#r-nummer').value || 'Unbekannt';
        const name = $('#g-name').value || 'Gast';
        const email = $('#g-email').value;
        const von = formatDate($('#a-anreise').value);
        const bis = formatDate($('#a-abreise').value);
        const pin = $('#nuki-pin-code').textContent;
        const hasPin = $('#nuki-pin-result').style.display !== 'none' && pin !== '——-';

        if (!email) {
            showToast('Bitte E-Mail-Adresse des Gastes eingeben!', 'error');
            return;
        }

        // The server uses the SMTP access from the settings; an old browser-saved one is only a fallback
        const smtpRaw = localStorage.getItem(STORAGE_KEYS.smtp);
        const smtpConfig = smtpRaw ? JSON.parse(smtpRaw) : undefined;

        btnEmail.disabled = true;
        const originalText = btnEmail.textContent;
        btnEmail.textContent = 'Sende...';
        showToast('Generiere PDF & sende E-Mail...', 'info');

        try {
            // 1. Get HTML of current invoice page with styles
            const styles = Array.from(document.styleSheets)
                .map(sheet => {
                    try {
                        return Array.from(sheet.cssRules).map(r => r.cssText).join('\n');
                    } catch (e) { return ''; }
                }).join('\n');

            const invoiceHtml = `
                <html>
                <head>
                    <style>
                        ${styles}
                        body { background: white !important; padding: 0 !important; }
                        .invoice-page { box-shadow: none !important; margin: 0 !important; border-radius: 0 !important; }
                    </style>
                </head>
                <body>
                    ${$('#invoice-page').outerHTML}
                </body>
                </html>
            `;

            // 2. Generate PDF on Server
            const pdfRes = await fetch('/api/generate-pdf', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ html: invoiceHtml })
            });

            if (!pdfRes.ok) throw new Error('PDF-Generierung fehlgeschlagen');
            const pdfBlob = await pdfRes.blob();

            // Convert blob to base64 for email API
            const pdfBase64 = await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result.split(',')[1]);
                reader.readAsDataURL(pdfBlob);
            });

            // 3. Send Email via Server
            let bodyText = `Hallo ${name},\n\nvielen Dank für deine Buchung! Anbei findest du die Rechnung zu deinem Aufenthalt vom ${von} bis ${bis}.\n\n`;
            if (hasPin) {
                bodyText += `Dein Zugangscode für das Nuki Smart Lock lautet: ${pin}\n(Gültig während des gesamten Aufenthalts)\n\n`;
            }
            bodyText += `Wir wünschen dir eine gute Reise!\n\nMit freundlichen Grüßen,\n${$('#v-name').value}`;

            const emailRes = await fetch('/api/send-email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    to: email,
                    subject: `Ihre Buchung: Rechnung ${nr} & Check-in Details`,
                    body: bodyText,
                    pdfBuffer: pdfBase64,
                    fileName: `Rechnung_${nr}.pdf`,
                    smtpConfig: smtpConfig
                })
            });

            if (!emailRes.ok) {
                const err = await emailRes.text();
                throw new Error(err || 'E-Mail-Versand fehlgeschlagen');
            }

            showToast('E-Mail erfolgreich versendet! ✓', 'success');
            archiveInvoice(); // Auto-archive on success
        } catch (error) {
            console.error(error);
            showToast('Fehler: ' + error.message, 'error');
        } finally {
            btnEmail.disabled = false;
            btnEmail.textContent = originalText;
        }
    }

    btnEmail.addEventListener('click', sendCheckInEmail);

    // =======================
    // Paperless NGX Export
    // =======================
    btnPaperless.addEventListener('click', async () => {
        const settings = loadPaperlessSettings();

        if (!settings.url || !settings.token) {
            showToast('Bitte zuerst Paperless-Einstellungen konfigurieren', 'error');
            modalSettings.style.display = 'flex';
            return;
        }

        // Validate minimum fields
        if (!$('#r-nummer').value || !$('#g-name').value) {
            showToast('Rechnungsnummer und Gastname sind erforderlich', 'error');
            return;
        }
        if (!(await ensureFreeInvoiceNumber())) return;

        btnPaperless.disabled = true;
        const originalText = btnPaperless.innerHTML;
        btnPaperless.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" class="spin"><circle cx="9" cy="9" r="7" stroke="currentColor" stroke-width="2" stroke-dasharray="30 14" stroke-linecap="round"/></svg>
            PDF wird erstellt…
        `;

        try {
            // 1. Get HTML of current invoice page with styles
            const styles = Array.from(document.styleSheets)
                .map(sheet => {
                    try {
                        return Array.from(sheet.cssRules).map(r => r.cssText).join('\n');
                    } catch (e) { return ''; }
                }).join('\n');

            const invoiceHtml = `
                <html>
                <head>
                    <style>
                        ${styles}
                        body { background: white !important; padding: 0 !important; }
                        .invoice-page { box-shadow: none !important; margin: 0 !important; border-radius: 0 !important; }
                    </style>
                </head>
                <body>
                    ${$('#invoice-page').outerHTML}
                </body>
                </html>
            `;

            // 2. Generate PDF on Server
            const pdfRes = await fetch('/api/generate-pdf', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ html: invoiceHtml })
            });

            if (!pdfRes.ok) throw new Error('PDF-Generierung auf dem Server fehlgeschlagen');
            const pdfBlob = await pdfRes.blob();

            btnPaperless.innerHTML = `
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" class="spin"><circle cx="9" cy="9" r="7" stroke="currentColor" stroke-width="2" stroke-dasharray="30 14" stroke-linecap="round"/></svg>
                Sende an Paperless…
            `;

            // Prepare form data
            const formData = new FormData();
            const filename = `Rechnung_${$('#r-nummer').value}_${$('#g-name').value.replace(/\s+/g, '_')}.pdf`;
            formData.append('document', pdfBlob, filename);
            formData.append('title', `Rechnung ${$('#r-nummer').value} – ${$('#g-name').value}`);
            formData.append('created', $('#r-datum').value || new Date().toISOString().split('T')[0]);

            if (settings.correspondent) {
                formData.append('correspondent', settings.correspondent);
            }
            if (settings.doctype) {
                formData.append('document_type', settings.doctype);
            }
            if (settings.tags) {
                const tagIds = settings.tags.split(',').map(t => t.trim()).filter(t => t);
                tagIds.forEach(tagId => formData.append('tags', tagId));
            }

            // Upload to Paperless
            const response = await fetch(`${settings.url}/api/documents/post_document/`, {
                method: 'POST',
                headers: {
                    'Authorization': `Token ${settings.token}`
                },
                body: formData
            });

            if (response.ok) {
                const result = await response.text();
                archiveInvoice();
                showToast(`Erfolgreich an Paperless gesendet! 🎉`, 'success', 5000);
            } else {
                const errorText = await response.text();
                showToast(`Paperless-Fehler: HTTP ${response.status}`, 'error', 5000);
                console.error('Paperless error:', errorText);
            }
        } catch (err) {
            showToast(`Fehler: ${err.message}`, 'error', 5000);
            console.error('Export error:', err);
        } finally {
            btnPaperless.disabled = false;
            btnPaperless.innerHTML = originalText;
        }
    });

    // =======================
    // Reset
    // =======================
    btnReset.addEventListener('click', async () => {
        if (!confirm('Möchtest du wirklich alle Rechnungsdaten zurücksetzen?\n\n(Gespeicherte Vermieter- und Bankdaten bleiben erhalten.)')) {
            return;
        }

        // Delete Nuki PIN if one was generated
        const nukiPinResult = $('#nuki-pin-result');
        const nukiPinCode = $('#nuki-pin-code').textContent;
        if (nukiPinResult.style.display !== 'none' && nukiPinCode && nukiPinCode !== '——-') {
            try {
                const res = await fetch('/api/nuki/delete-pin-by-code', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pin: nukiPinCode })
                });
                const data = await res.json();
                if (data.success) {
                    console.log('Nuki PIN beim Reset gelöscht:', nukiPinCode);
                }
            } catch (e) {
                console.warn('Nuki PIN Löschung beim Reset fehlgeschlagen:', e.message);
            }
        }

        // Clear guest
        $('#g-name').value = '';
        $('#g-adresse').value = '';
        if ($('#g-email')) $('#g-email').value = '';
        invoiceLink = { bookingId: null, guestId: null };
        invoiceRecordId = null;
        setNumberWarning(null);

        // Clear dates
        $('#a-anreise').value = '';
        $('#a-abreise').value = '';
        $('#naechte-badge').style.display = 'none';

        // New invoice number (the server's next free number wins over the local counter)
        $('#r-nummer').value = getNextRechnungsnr();
        syncInvoiceNumberWithServer();
        $('#r-datum').value = new Date().toISOString().split('T')[0];

        // Reset payment
        $('#z-bezahlt').checked = true;
        $('#z-methode').value = 'PayPal';
        $('#z-datum').value = '';
        $('#z-show-bank').checked = false;
        $('#fieldset-bank').style.display = 'none';

        // Clear Nuki PIN display
        nukiPinResult.style.display = 'none';
        $('#nuki-pin-code').textContent = '——-';

        // Clear positions
        positions = [];
        renderPositions();
        if ($('#inv-voucher-info')) $('#inv-voucher-info').hidden = true;

        // Clear draft
        clearDraft();

        updateSummary();
        updatePreview();
        showToast('Rechnungsdaten zurückgesetzt');
    });

    // =======================
    // Booking.com Integration
    // =======================
    const btnBookingParse = $('#btn-booking-parse');
    const btnBookingCalendar = $('#btn-booking-calendar');
    const bookingPasteArea = $('#booking-smart-paste');
    const calendarView = $('#booking-calendar-view');
    const eventsList = $('#booking-events-list');

    // iCal Fetching
    if (btnBookingCalendar) {
        btnBookingCalendar.addEventListener('click', async () => {
            const url = localStorage.getItem(STORAGE_KEYS.booking_ical);
            if (!url) {
                showToast('Bitte iCal-Link in den Einstellungen hinterlegen', 'error');
                modalSettings.style.display = 'flex';
                return;
            }

            try {
                btnBookingCalendar.disabled = true;
                btnBookingCalendar.textContent = 'Lade...';

                const response = await fetch('/api/calendar/fetch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ url })
                });
                const data = await response.json();

                if (data.success && data.events.length > 0) {
                    calendarView.style.display = 'block';
                    eventsList.innerHTML = '';

                    data.events.slice(0, 10).forEach(ev => {
                        const dateRange = `${new Date(ev.start).toLocaleDateString('de-DE')} - ${new Date(ev.end).toLocaleDateString('de-DE')}`;
                        const div = document.createElement('div');
                        div.className = 'calendar-event';
                        div.style = 'padding: 8px; border-bottom: 1px solid var(--border); cursor: pointer; transition: background 0.2s;';
                        div.innerHTML = `
                            <strong>${escapeHtml(ev.summary)}</strong><br>
                            <small>${dateRange}</small>
                        `;
                        div.addEventListener('mouseover', () => div.style.background = 'var(--bg-secondary)');
                        div.addEventListener('mouseout', () => div.style.background = 'transparent');
                        div.addEventListener('click', () => {
                            $('#a-anreise').value = new Date(ev.start).toISOString().split('T')[0];
                            $('#a-abreise').value = new Date(ev.end).toISOString().split('T')[0];
                            updateNights();
                            showToast('Daten übernommen!');
                        });
                        eventsList.appendChild(div);
                    });
                } else {
                    showToast('Keine Buchungen gefunden', 'error');
                }
            } catch (err) {
                showToast('Fehler beim Kalender-Abruf', 'error');
            } finally {
                btnBookingCalendar.disabled = false;
                btnBookingCalendar.textContent = 'Kalender laden';
            }
        });
    }

    // Smart Parsing
    if (btnBookingParse) {
        btnBookingParse.addEventListener('click', () => {
            const text = bookingPasteArea.value.trim();
            if (!text) return;

            let name = '';
            const lines = text.split('\n').map(l => l.trim()).filter(l => l);
            for (let i = 0; i < lines.length; i++) {
                if (lines[i].includes('Name des Gasts')) {
                    name = lines[i + 1] || '';
                    break;
                }
            }

            const priceMatch = text.match(/Gesamtpreis\s*€\s*(\d+)/i);
            const nrMatch = text.match(/Buchungsnummer:\s*(\d+)/i);
            const addressMatch = text.match(/([^\n]*\d{5}\s+[^\n]*)/);

            if (name) $('#g-name').value = name;
            if (nrMatch) $('#r-hinweis').value = `Booking-Nr: ${nrMatch[1]}`;
            if (priceMatch) {
                positions = [{ id: ++positionIdCounter, desc: 'Übernachtung (Booking.com)', qty: 1, price: parseFloat(priceMatch[1]) }];
                renderPositions();
            }
            if (addressMatch) $('#g-adresse').value = addressMatch[0];

            if (name || priceMatch) {
                showToast('Daten extrahiert!', 'success');
                bookingPasteArea.value = '';
                updateSummary();
                updatePreview();
            }
        });
    }

    // =======================
    // Save Buttons
    // =======================
    if (btnSaveVermieter) btnSaveVermieter.addEventListener('click', saveVermieter);
    if (btnSaveBank) btnSaveBank.addEventListener('click', saveBank);

    // =======================
    // Init
    // =======================
    // =======================
    // Payment toggles
    // =======================
    $('#z-bezahlt').addEventListener('change', () => {
        updatePreview();
        scheduleDraftSave();
    });

    $('#kleinunternehmer').addEventListener('change', () => {
        const isKlein = $('#kleinunternehmer').checked;
        $('#mwst-group').style.display = isKlein ? 'none' : 'block';
        updatePreview();
        updateSummary();
        scheduleDraftSave();
    });

    $('#z-show-bank').addEventListener('change', () => {
        const showBank = $('#z-show-bank').checked;
        $('#fieldset-bank').style.display = showBank ? 'block' : 'none';
        updatePreview();
        scheduleDraftSave();
    });

    // When method changes to Überweisung, auto-enable bank
    $('#z-methode').addEventListener('change', () => {
        const methode = $('#z-methode').value;
        if (methode === 'Überweisung' && !$('#z-show-bank').checked) {
            $('#z-show-bank').checked = true;
            $('#fieldset-bank').style.display = 'block';
        }
        updatePreview();
        scheduleDraftSave();
    });

    // =======================

    // =======================
    // Logout
    // =======================
    btnLogout.addEventListener('click', async () => {
        if (!confirm('Möchtest du dich wirklich abmelden?')) return;
        try {
            await fetch('/api/logout', { method: 'POST' });
        } catch (e) { /* ignore */ }
        loginScreen.style.display = 'flex';
        appWrapper.style.display = 'none';
        showToast('Erfolgreich abgemeldet', 'info');
    });

    // =======================
    // Changelog
    // =======================
    async function loadChangelog() {
        const container = $('#changelog-container');
        const versionLabel = $('#current-version');
        if (!container) return;

        try {
            const res = await fetch('/api/changelog');
            const data = await res.json();
            if (!data.success) throw new Error();

            if (versionLabel) versionLabel.textContent = `Version: ${data.currentVersion}`;

            container.innerHTML = '';
            data.releases.forEach((release, i) => {
                const div = document.createElement('div');
                div.style.cssText = `margin-bottom: 1rem; padding-bottom: 1rem; ${i < data.releases.length - 1 ? 'border-bottom: 1px solid var(--border-color);' : ''}`;
                div.innerHTML = `
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
                        <strong style="color: var(--primary-color);">${release.version}</strong>
                        <small style="color: var(--text-muted);">${release.date}</small>
                    </div>
                    <div style="font-weight: 600; margin-bottom: 0.4rem;">${release.title}</div>
                    <ul style="margin: 0; padding-left: 1.2rem; color: var(--text-secondary);">
                        ${[...(release.features || []), ...(release.fixes || [])].map(f => `<li style="margin-bottom: 0.2rem;">${f}</li>`).join('')}
                    </ul>
                `;
                container.appendChild(div);
            });
        } catch (e) {
            container.innerHTML = '<p style="color: var(--text-muted);">Changelog konnte nicht geladen werden.</p>';
        }
    }

    // =======================
    // Self-Update
    // =======================
    // Re-check if missing (defensive) - DELEGATED EVENT LISTENER
    document.body.addEventListener('click', async (e) => {
        // Handle click on button or its children
        const btn = e.target.closest('#btn-update-check') || e.target.closest('#btn-update');

        if (btn) {
            const originalContent = btn.innerHTML;
            btn.disabled = true;

            // Show Overlay
            updateOverlay.style.display = 'flex';
            updateStatusText.textContent = 'Update wird geprüft...';

            // Erst prüfen, ob es überhaupt etwas Neues gibt
            let check;
            try {
                const checkRes = await fetch('/api/update/check');
                check = await checkRes.json();
            } catch (err) {
                check = { success: false, message: 'Server nicht erreichbar' };
            }
            if (!check.success) {
                updateStatusText.textContent = `Fehler: ${check.message || 'Prüfung fehlgeschlagen'}`;
                showToast(`Update-Prüfung fehlgeschlagen: ${check.message || ''}`, 'error', 10000);
                setTimeout(() => { updateOverlay.style.display = 'none'; btn.disabled = false; }, 4000);
                return;
            }
            if (!check.updateAvailable) {
                updateStatusText.textContent = `Keine Updates verfügbar (Version ${check.currentVersion}).`;
                showToast(`Du hast bereits die neueste Version ${check.currentVersion}.`, 'info');
                setTimeout(() => { updateOverlay.style.display = 'none'; btn.disabled = false; }, 2500);
                return;
            }
            updateOverlay.style.display = 'none';
            if (!confirm(`Update verfügbar: ${check.currentVersion} → ${check.remoteVersion}\n\nJetzt installieren? Der Server startet dabei kurz neu.`)) {
                btn.disabled = false;
                return;
            }
            updateOverlay.style.display = 'flex';
            updateStatusText.textContent = 'Update wird installiert...';

            const waitForServerAndReload = async () => {
                updateStatusText.textContent = 'Server startet neu, bitte warten...';
                let attempts = 0;
                const maxAttempts = 30; // 30 × 2s = 60s max
                const poll = setInterval(async () => {
                    attempts++;
                    try {
                        const ping = await fetch('/api/health', { cache: 'no-store' });
                        if (ping.ok) {
                            clearInterval(poll);
                            updateStatusText.textContent = 'Update abgeschlossen! Seite wird neu geladen...';
                            setTimeout(() => window.location.reload(), 800);
                        }
                    } catch (_) {
                        // Server not yet back
                        if (attempts >= maxAttempts) {
                            clearInterval(poll);
                            updateStatusText.textContent = 'Server antwortet nicht. Bitte manuell neu laden.';
                            btn.disabled = false;
                        }
                    }
                }, 2000);
            };

            try {
                let result;
                try {
                    const response = await fetch('/api/update', { method: 'POST' });
                    result = await response.json();
                } catch (networkErr) {
                    // fetch threw = server closed connection during restart (response sent but TCP closed)
                    // Treat as successful update in progress
                    updateStatusText.textContent = 'Update läuft, Server startet neu...';
                    showToast('Update gestartet. Warte auf Server...', 'success');
                    await waitForServerAndReload();
                    return;
                }

                if (result.success) {
                    if (result.status === 'no_updates') {
                        updateStatusText.textContent = 'Keine Updates verfügbar.';
                        showToast('Deine App ist bereits auf dem neuesten Stand.', 'info');
                        setTimeout(() => {
                            updateOverlay.style.display = 'none';
                            btn.disabled = false;
                        }, 2000);
                    } else {
                        updateStatusText.textContent = 'Update erfolgreich! Neustart läuft...';
                        showToast('Update abgeschlossen. App lädt neu.', 'success');
                        await waitForServerAndReload();
                    }
                } else {
                    throw new Error(result.message || 'Update fehlgeschlagen');
                }
            } catch (err) {
                console.error('Update Error:', err);
                updateStatusText.textContent = `Fehler: ${err.message}`;
                showToast(`Update Fehler: ${err.message}`, 'error', 10000);
                setTimeout(() => {
                    updateOverlay.style.display = 'none';
                    btn.disabled = false;
                    btn.innerHTML = originalContent;
                }, 4000);
            }
        }
    });

    // =======================
    // Telegram Requests
    // =======================
    async function loadTelegramRequests() {
        const container = $('#tg-requests-container');
        const group = $('#tg-requests-group');
        if (!container || !group) return;

        try {
            const [pendingRes, historyRes] = await Promise.all([
                fetch('/api/settings/telegram/requests'),
                fetch('/api/settings/telegram/history')
            ]);
            const pendingData = await pendingRes.json();
            const historyData = await historyRes.json();

            group.style.display = 'block';

            const pending = (pendingData.success && pendingData.requests) ? pendingData.requests : [];
            const history = (historyData.success && historyData.history) ? historyData.history : [];

            let html = '';

            if (pending.length > 0) {
                html += `<div style="font-weight:600; margin-bottom:6px; color:var(--primary-color);">Offene Anfragen</div>`;
                html += pending.map(req => `
                    <div class="tg-request-item" style="display:flex; justify-content:space-between; align-items:center; padding:8px; border-bottom:1px solid var(--border-color);">
                        <div>
                            <strong>${escapeHtml(req.name)}</strong>
                            ${req.username ? `<small class="text-muted"> (@${escapeHtml(req.username)})</small>` : ''}
                            <br><small class="text-muted">Chat-ID: ${escapeHtml(String(req.chat_id))} &bull; ${new Date(req.created_at).toLocaleDateString('de-DE')}</small>
                        </div>
                        <div class="btn-group">
                            <button type="button" class="btn btn-sm btn-success btn-approve-tg" data-id="${req.id}">Genehmigen</button>
                            <button type="button" class="btn btn-sm btn-danger btn-deny-tg" data-id="${req.id}">Ablehnen</button>
                        </div>
                    </div>
                `).join('');
            } else {
                html += `<div class="text-muted" style="padding:8px 0; font-style:italic;">Keine offenen Anfragen.</div>`;
            }

            if (history.length > 0) {
                html += `<div style="font-weight:600; margin-top:14px; margin-bottom:6px; color:var(--text-muted, #666);">Verlauf</div>`;
                html += history.map(req => {
                    const isApproved = req.status === 'approved';
                    const badge = isApproved
                        ? `<span style="background:var(--ok-soft);color:var(--ok);padding:2px 8px;border-radius:12px;font-size:11px;">Aktiv</span>`
                        : `<span style="background:var(--bad-soft);color:var(--bad);padding:2px 8px;border-radius:12px;font-size:11px;">Abgelehnt</span>`;
                    // Approved: show Revoke button. Denied: show Delete button (enables re-registration)
                    const actionBtn = isApproved
                        ? `<button type="button" class="btn btn-sm btn-danger btn-revoke-tg" data-chatid="${escapeHtml(String(req.chat_id))}" style="margin-left:8px; font-size:11px; padding:2px 8px;">Entziehen</button>`
                        : `<button type="button" class="btn btn-sm btn-ghost btn-delete-tg" data-id="${req.id}" style="margin-left:8px; font-size:11px; padding:2px 8px; opacity:0.7;">Löschen</button>`;
                    return `
                        <div style="display:flex; justify-content:space-between; align-items:center; padding:7px 8px; border-bottom:1px solid var(--border-color);">
                            <div>
                                <strong>${escapeHtml(req.name)}</strong>
                                ${req.username ? `<small class="text-muted"> (@${escapeHtml(req.username)})</small>` : ''}
                                <br><small class="text-muted">Chat-ID: ${escapeHtml(String(req.chat_id))} &bull; ${new Date(req.updated_at || req.created_at).toLocaleDateString('de-DE')}</small>
                            </div>
                            <div style="display:flex; align-items:center;">${badge}${actionBtn}</div>
                        </div>
                    `;
                }).join('');
            }

            container.innerHTML = html;

            container.querySelectorAll('.btn-approve-tg').forEach(btn => {
                btn.addEventListener('click', () => approveTelegramRequest(btn.dataset.id));
            });
            container.querySelectorAll('.btn-deny-tg').forEach(btn => {
                btn.addEventListener('click', () => denyTelegramRequest(btn.dataset.id));
            });
            container.querySelectorAll('.btn-revoke-tg').forEach(btn => {
                btn.addEventListener('click', () => revokeTelegramAccess(btn.dataset.chatid));
            });
            container.querySelectorAll('.btn-delete-tg').forEach(btn => {
                btn.addEventListener('click', () => deleteTgRequest(btn.dataset.id));
            });
        } catch (e) {
            console.error('Failed to load TG requests', e);
        }
    }

    async function approveTelegramRequest(id) {
        if (!confirm('Zugriff genehmigen?')) return;
        try {
            const res = await fetch('/api/settings/telegram/approve', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });
            const data = await res.json();
            if (data.success) {
                showToast(data.message, 'success');
                await loadTelegramRequests();
                await loadAllSettings(); // Refresh IDs list
            } else {
                showToast(data.error, 'error');
            }
        } catch (e) {
            showToast('Fehler bei Genehmigung', 'error');
        }
    }

    async function denyTelegramRequest(id) {
        if (!confirm('Anfrage ablehnen und löschen?')) return;
        try {
            const res = await fetch('/api/settings/telegram/deny', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });
            const data = await res.json();
            if (data.success) {
                showToast('Anfrage abgelehnt', 'success');
                await loadTelegramRequests();
            } else {
                showToast(data.error, 'error');
            }
        } catch (e) {
            showToast('Fehler beim Ablehnen', 'error');
        }
    }

    async function revokeTelegramAccess(chatId) {
        if (!confirm(`Zugriff für Chat-ID ${chatId} wirklich entziehen?`)) return;
        try {
            const res = await fetch('/api/settings/telegram/revoke', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chatId })
            });
            const data = await res.json();
            if (data.success) {
                showToast('Zugriff entzogen', 'success');
                await loadTelegramRequests();
                await loadAllSettings(); // Refresh tg_ids list
            } else {
                showToast(data.error || 'Fehler', 'error');
            }
        } catch (e) {
            showToast('Fehler beim Entziehen', 'error');
        }
    }

    async function deleteTgRequest(id) {
        if (!confirm('Eintrag vollständig löschen?\nDer User kann sich danach erneut registrieren.')) return;
        try {
            const res = await fetch('/api/settings/telegram/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });
            const data = await res.json();
            if (data.success) {
                showToast('Eintrag gelöscht', 'success');
                await loadTelegramRequests();
            } else {
                showToast(data.error || 'Fehler', 'error');
            }
        } catch (e) {
            showToast('Fehler beim Löschen', 'error');
        }
    }

    async function init() {
        // Load all settings from server
        await loadAllSettings();
        await loadTelegramRequests();

        await loadBranding();
        await loadTemplateConfig(); // Load template configuration

        // Try to restore draft first
        const draftLoaded = loadDraft();

        if (!draftLoaded) {
            $('#r-datum').value = new Date().toISOString().split('T')[0];
            $('#z-datum').value = new Date().toISOString().split('T')[0];
            $('#r-nummer').value = getNextRechnungsnr();
            addPosition('Übernachtung', 1, 0);
        }
        // A new invoice (or a restored draft) must not carry a number that is already used
        syncInvoiceNumberWithServer();

        // Initial render
        updateSummary();
        updatePreview();
        updateNights();

        // Pre-fetch archive
        fetchArchive();

        // Default to the calendar (Smoobu-style home); a tapped push notification opens /?view=bookings
        const startView = new URLSearchParams(location.search).get('view');
        const firstView = allowedStartView(['bookings', 'expenses', 'invoice', 'dashboard', 'occupancy', 'finance', 'chat'].includes(startView) ? startView : 'calendar');
        if (firstView) switchView(firstView);
        else if (canDo('users')) { $('#btn-settings').click(); openSettingsPage('users'); }
        if (startView) history.replaceState(null, '', '/');

        registerServiceWorker();
    }

    // =======================
    // Web app & push notifications
    // =======================
    const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
    const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

    async function registerServiceWorker() {
        if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
        try {
            return await navigator.serviceWorker.register('/sw.js');
        } catch (e) {
            console.warn('Service Worker:', e.message);
            return null;
        }
    }

    async function currentPushSubscription() {
        if (!pushSupported()) return null;
        const reg = await navigator.serviceWorker.getRegistration('/');
        return reg ? reg.pushManager.getSubscription() : null;
    }

    async function sha256Hex(text) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    function deviceLabel() {
        const ua = navigator.userAgent;
        const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) || (isIos() && !/iphone/i.test(ua)) ? 'iPad'
            : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'Gerät';
        const browser = /edg\//i.test(ua) ? 'Edge' : /firefox|fxios/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : '';
        return `${os}${browser ? ' · ' + browser : ''}${isStandalone() ? ' (App)' : ''}`;
    }

    // TV-Box: app versions (GitHub build, approved, installed on the box) and approval
    async function loadTvbox() {
        const fmtV = v => v && v.versionCode ? `${v.versionName || '?'} (Build ${v.versionCode})` : '–';
        const fmtT = t => t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '';
        const btn = $('#btn-tvbox-approve');
        const hint = $('#tvbox-hint');
        if (!btn) return;
        btn.disabled = true;
        hint.textContent = 'Lade …';
        const d = await apiJson('/api/settings/tvbox').catch(() => null);
        if (!d || !d.success) { hint.textContent = 'Konnte den Stand nicht laden.'; return; }
        $('#tvbox-device').textContent = d.device ? `${fmtV(d.device)}, zuletzt gemeldet ${fmtT(d.device.lastSeen)}` : 'noch nicht gemeldet';
        $('#tvbox-approved').textContent = d.approved ? `${fmtV(d.approved)}, am ${fmtT(d.approved.approvedAt)}` : 'noch keine';
        $('#tvbox-latest').textContent = d.latest ? `${fmtV(d.latest)}, gebaut ${fmtT(d.latest.published)}`
            : d.latestPending ? 'wird bei GitHub nachgesehen …' : '–';
        // GitHub answered too slowly: the rest is shown already, the build follows (live update or one retry)
        if (d.latestPending) setTimeout(() => { if (document.querySelector('#settings-tvbox.active')) loadTvbox(); }, 6000);
        const newer = d.latest && (!d.approved || d.latest.versionCode > d.approved.versionCode
            || (d.latest.versionCode === d.approved.versionCode && d.latest.sha256 !== d.approved.sha256));
        btn.disabled = !newer;
        if (d.error) hint.textContent = d.error;
        else if (d.latestPending && !d.latest) hint.textContent = 'Neueste Version wird bei GitHub nachgesehen …';
        else if (newer) hint.textContent = 'Eine neue Version ist da. Nach der Freigabe installiert die Box sie beim nächsten Nachfragen.';
        else if (d.device && d.approved && d.device.versionCode < d.approved.versionCode) hint.textContent = 'Freigegeben, die Box hat das Update aber noch nicht installiert.';
        else hint.textContent = 'Alles aktuell.';
        window.__tvboxLive = d.live || null;
        renderTvboxRemote(d);
        loadTvboxRc();
        loadTvApps();
        loadTvApk();
    }

    const TVBOX_CMD_LABELS = {
        show_welcome: 'Welcome-Screen zeigen', reload: 'Seite neu laden', update_check: 'Nach Update suchen',
        open_settings: 'Android-Einstellungen öffnen', reboot: 'Box neu starten'
    };
    function renderTvboxRemote(d) {
        const fmtT = t => t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '';
        const ago = t => {
            const m = Math.round((Date.now() - t) / 60000);
            return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} Min.` : m < 48 * 60 ? `vor ${Math.round(m / 60)} Std.` : fmtT(t);
        };
        const p = d.paired, live = d.live, cfg = d.config || {};
        $('#tvbox-paired').textContent = p ? `${p.model || 'TV-Box'}${p.ip ? ' · ' + p.ip : ''}, gekoppelt am ${fmtT(p.pairedAt)}` : 'noch keine';
        const show = (el, on) => { el.style.display = on ? '' : 'none'; };
        const pend = d.pending || [];
        show($('#tvbox-pending'), pend.length > 0);
        $('#tvbox-pending-text').textContent = pend.map(x => `${x.model || 'TV-Box'}${x.ip ? ' · ' + x.ip : ''} (App ${x.versionName || '?'}), zuletzt ${ago(x.lastSeen)}`).join('; ');
        $('#btn-tvbox-pair').textContent = p ? 'Andere Box koppeln (ersetzt die jetzige)' : 'Box koppeln';
        $('#tvbox-pair-label').textContent = p ? 'Neue Box? Kopplungs-Code vom Fernseher' : 'Kopplungs-Code vom Fernseher';
        show($('#btn-tvbox-unpair'), !!p);
        show($('#tvbox-remote'), !!p);
        if (!p) return;

        const online = live && Date.now() - live.lastSeen < 3 * 60 * 1000;
        $('#tvbox-live-online').textContent = !live ? 'noch keine Meldung seit dem Server-Start'
            : online ? `online (${ago(live.lastSeen)})` : `offline, zuletzt ${ago(live.lastSeen)}`;
        $('#tvbox-live-kiosk').textContent = !live ? '–' : live.kioskActive ? 'aktiv (gesperrt)'
            : live.deviceOwner ? 'aus' : 'aus (App ist kein Geräte-Eigentümer, .bat erneut ausführen)';
        $('#tvbox-live-screen').textContent = !live ? '–' : !live.screenOn ? 'Fernseher aus / Standby'
            : live.onWelcome ? 'Welcome-Screen' : 'eine andere App (z.B. Waipu)';
        $('#tvbox-live-idle').textContent = !live ? '–' : (live.idleMinutes < 1 ? 'gerade eben' : live.idleMinutes < 120 ? `vor ${live.idleMinutes} Min.` : `vor ${Math.round(live.idleMinutes / 60)} Std.`)
            + (live.keyWatch ? '' : ' (Ruhe-Erkennung nicht aktiv, .bat erneut ausführen)');
        $('#tvbox-live-device').textContent = !live ? '–' : `${live.model || '?'}, Android ${live.android || '?'}, App ${live.versionName || '?'}${live.ip ? ', IP ' + live.ip : ''}`;

        const form = $('#tvbox-cfg-kiosk');
        if (document.activeElement !== form) form.value = cfg.kiosk === false ? '0' : '1';
        const idle = $('#tvbox-cfg-idle');
        if (document.activeElement !== idle) idle.value = cfg.idleHours != null ? cfg.idleHours : 4;
        const applied = live && cfg.version && live.configVersion >= cfg.version;
        $('#tvbox-cfg-state').textContent = (cfg.adminPin ? 'Eine PIN ist hinterlegt. ' : 'Noch keine PIN über den Admin gesetzt (es gilt die PIN aus der Einrichtung). ')
            + (!cfg.version ? '' : applied ? 'Die Box hat die Einstellungen übernommen.' : 'Die Box hat die letzten Einstellungen noch nicht abgeholt.');

        const c = d.command;
        $('#tvbox-cmd-state').textContent = !c ? '' : `Zuletzt: „${TVBOX_CMD_LABELS[c.type] || c.type}“ am ${fmtT(c.createdAt)}, `
            + (live && live.ackSeq >= c.seq ? 'ausgeführt.' : 'wartet auf die Box.');
    }

    async function tvboxPost(url, body, method = 'POST') {
        const d = await apiJson(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).catch(() => null);
        if (!d || !d.success) showToast((d && d.error) || 'Hat nicht geklappt', 'error');
        return d && d.success ? d : null;
    }
    if ($('#btn-tvbox-pair')) $('#btn-tvbox-pair').addEventListener('click', async () => {
        const code = $('#tvbox-pair-code').value.replace(/\D/g, '');
        if (code.length !== 6) { showToast('Bitte den 6-stelligen Code vom Fernseher eingeben', 'error'); return; }
        if (await tvboxPost('/api/settings/tvbox/pair', { code })) {
            $('#tvbox-pair-code').value = '';
            showToast('Box gekoppelt, sie zeigt gleich den Welcome-Screen', 'success');
            loadTvbox();
        }
    });
    if ($('#btn-tvbox-preview')) $('#btn-tvbox-preview').addEventListener('click', () => window.open('/welcome.html', '_blank', 'noopener'));
    if ($('#btn-tvbox-unpair')) $('#btn-tvbox-unpair').addEventListener('click', async () => {
        if (!confirm('Kopplung aufheben? Die Box behält ihre Einstellungen, bekommt aber keine neuen mehr.')) return;
        if (await tvboxPost('/api/settings/tvbox/unpair')) loadTvbox();
    });
    if ($('#btn-tvbox-cfg-save')) $('#btn-tvbox-cfg-save').addEventListener('click', async () => {
        const body = { kiosk: $('#tvbox-cfg-kiosk').value === '1', idleHours: Number($('#tvbox-cfg-idle').value) };
        const pin = $('#tvbox-cfg-pin').value.trim();
        if (pin) body.adminPin = pin;
        if (await tvboxPost('/api/settings/tvbox/config', body, 'PUT')) {
            $('#tvbox-cfg-pin').value = '';
            showToast('Gespeichert, die Box übernimmt es in etwa einer Minute', 'success');
            loadTvbox();
        }
    });
    document.querySelectorAll('[data-tvbox-cmd]').forEach(b => b.addEventListener('click', async () => {
        const type = b.dataset.tvboxCmd;
        if (type === 'reboot' && !confirm('Die TV-Box jetzt neu starten?')) return;
        if (await tvboxPost('/api/settings/tvbox/command', { type })) {
            showToast(`„${TVBOX_CMD_LABELS[type]}“ gesendet, die Box führt es in etwa einer Minute aus`, 'success');
            loadTvbox();
        }
    }));
    if ($('#btn-tvbox-refresh')) $('#btn-tvbox-refresh').addEventListener('click', loadTvbox);

    // TV-Box: APK hochladen, die Box installiert sie selbst (tv-apk.js)
    const TVAPK_STATES = {
        waiting: ['Wartet auf die Box', 'busy'], downloading: ['Box lädt herunter', 'busy'], installing: ['Wird installiert', 'busy'],
        installed: ['Installiert', 'ok'], failed: ['Fehlgeschlagen', 'bad']
    };
    let tvApkTimer = null;
    function renderTvApk(d) {
        const box = $('#tvbox-apk-jobs');
        if (!box || !d || !d.success) return;
        const mb = n => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
        const fmtT = t => t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '';
        box.innerHTML = d.jobs.map(j => {
            const [label, cls] = TVAPK_STATES[j.state] || [j.state, ''];
            const sub = [mb(j.size), j.pkg, `hochgeladen ${fmtT(j.createdAt)}`,
                j.state === 'installed' ? (j.onDashboard ? 'auf dem Welcome-Screen' : j.addTile && j.tile === false ? 'keine Kachel (schon 6 Kacheln)' : '') : '',
                j.error].filter(Boolean).join(' · ');
            return `<div class="tvapk-job" data-id="${escapeHtml(j.id)}"><div class="tvapk-main"><div class="tvapk-name">${escapeHtml(j.name)}</div>
                <div class="tvapk-sub">${escapeHtml(sub)}</div></div><span class="tvapk-state ${cls}">${escapeHtml(label)}</span>
                ${j.state === 'failed' ? '<button type="button" class="btn btn-outline btn-sm" data-apk="retry">Nochmal versuchen</button>' : ''}
                ${j.state === 'installed' && j.pkg && !j.onDashboard ? '<button type="button" class="btn btn-primary btn-sm" data-apk="tile">Aufs Dashboard</button>' : ''}
                <button type="button" class="btn btn-ghost btn-sm${j.state === 'installed' ? '' : ' btn-danger'}" data-apk="delete">${j.state === 'installed' ? 'Aus der Liste' : 'Löschen'}</button></div>`;
        }).join('');
        // While the box is working on a job: refresh every 10 s, as long as the page is open
        clearTimeout(tvApkTimer);
        const sec = $('#settings-tvbox');
        if (d.jobs.some(j => ['waiting', 'downloading', 'installing'].includes(j.state)) && sec && sec.classList.contains('active')) {
            tvApkTimer = setTimeout(loadTvApk, 10000);
        }
    }
    async function loadTvApk() {
        if (!$('#tvbox-apk-card')) return;
        const d = await apiJson('/api/settings/tvbox/apk').catch(() => null);
        renderTvApk(d);
        if (d && d.success && d.jobs.some(j => j.state === 'installed' && Date.now() - (j.finishedAt || 0) < 3 * 60 * 1000)) loadTvApps();
    }
    function tvApkProgress(pct, text) {
        $('#tvbox-apk-progress').hidden = pct == null;
        $('#tvbox-apk-bar').style.width = `${Math.max(0, Math.min(100, pct || 0))}%`;
        $('#tvbox-apk-progress-text').textContent = text || '';
    }
    async function uploadTvApk(file) {
        const json = (url, body) => apiJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
        if (!/\.apk$/i.test(file.name)) { showToast('Bitte eine .apk-Datei wählen', 'error'); return; }
        const start = await json('/api/settings/tvbox/apk/start', { name: file.name, size: file.size, addTile: $('#tvbox-apk-tile').checked });
        if (!start || !start.success) { showToast((start && start.error) || 'Upload fehlgeschlagen', 'error'); return; }
        const btn = $('#btn-tvbox-apk-pick');
        btn.disabled = true;
        const mb = n => `${(n / 1048576).toFixed(1)} MB`;
        const size = start.chunkSize || 8388608;
        let offset = 0;
        tvApkProgress(0, `Hochladen … 0 von ${mb(file.size)}`);
        try {
            while (offset < file.size) {
                const part = file.slice(offset, offset + size);
                let res = null;
                for (let attempt = 0; attempt < 4; attempt++) {
                    try {
                        res = await fetch(`/api/settings/tvbox/apk/chunk/${start.id}?offset=${offset}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: part });
                        if (res.ok || res.status === 409 || res.status === 404 || res.status === 400) break;
                    } catch (e) { res = null; }
                    await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
                }
                const d = res ? await res.json().catch(() => null) : null;
                if (res && res.status === 409 && d && typeof d.size === 'number') { offset = d.size; continue; }
                if (!d || !d.success) throw new Error((d && d.error) || 'Verbindung unterbrochen');
                offset = d.size;
                tvApkProgress(offset / file.size * 100, `Hochladen … ${mb(offset)} von ${mb(file.size)}`);
            }
            const fin = await json(`/api/settings/tvbox/apk/finish/${start.id}`, {});
            if (!fin || !fin.success) throw new Error((fin && fin.error) || 'Upload fehlgeschlagen');
            renderTvApk(fin);
            showToast('Hochgeladen, die Box installiert die App in etwa einer Minute', 'success');
        } catch (e) {
            showToast(`APK-Upload: ${e.message}`, 'error', 8000);
        } finally {
            btn.disabled = false;
            tvApkProgress(null);
        }
    }
    if ($('#tvbox-apk-card')) {
        $('#btn-tvbox-apk-pick').addEventListener('click', () => $('#tvbox-apk-input').click());
        $('#tvbox-apk-input').addEventListener('change', e => {
            const file = e.target.files && e.target.files[0];
            e.target.value = '';
            if (file) uploadTvApk(file);
        });
        $('#tvbox-apk-jobs').addEventListener('click', async e => {
            const b = e.target.closest('[data-apk]');
            const row = e.target.closest('[data-id]');
            if (!b || !row) return;
            const id = row.dataset.id;
            if (b.dataset.apk === 'delete') {
                if (!row.querySelector('.tvapk-state.ok') && !confirm('Auftrag löschen? Die Box installiert die App dann nicht.')) return;
                renderTvApk(await tvboxPost(`/api/settings/tvbox/apk/${id}`, {}, 'DELETE'));
            } else if (b.dataset.apk === 'tile') {
                const d = await tvboxPost(`/api/settings/tvbox/apk/${id}/tile`);
                if (d) { renderTvApk(d); loadTvApps(); showToast('Kachel hinzugefügt, der Fernseher zeigt sie spätestens nach 10 Minuten', 'success'); }
            } else {
                renderTvApk(await tvboxPost(`/api/settings/tvbox/apk/${id}/retry`));
            }
        });
    }

    // TV-Box: eigene App-Kacheln auf dem Welcome-Screen (tv-apps.js). Die Box meldet ihre Apps selbst.
    let tvApps = { apps: [], tiles: [], max: 6 };
    let tvTiles = [];
    async function loadTvApps() {
        if (!$('#tvbox-apps-card')) return;
        const d = await apiJson('/api/settings/tvbox/apps').catch(() => null);
        if (!d || !d.success) { $('#tvbox-apps-state').textContent = 'Konnte die App-Liste nicht laden.'; return; }
        tvApps = d;
        tvTiles = d.tiles.map(t => ({ pkg: t.pkg, label: t.label || '' }));
        renderTvApps();
    }
    function tvAppIcon(a) {
        return a && a.icon ? `<img class="tvapps-ico" alt="" src="${escapeHtml(a.icon)}" loading="lazy">` : '<span class="tvapps-ico blank"></span>';
    }
    function renderTvApps() {
        const byPkg = new Map(tvApps.apps.map(a => [a.pkg, a]));
        $('#tvbox-apps-max').textContent = tvApps.max;
        $('#tvbox-apps-chosen').innerHTML = tvTiles.map((t, i) => {
            const a = byPkg.get(t.pkg);
            return `<div class="tvapps-row${a ? '' : ' missing'}" data-i="${i}">${tvAppIcon(a)}
                <input type="text" maxlength="30" value="${escapeHtml(t.label)}" placeholder="${escapeHtml(a ? a.label : t.pkg)}" aria-label="Name auf dem Fernseher" title="${a ? 'Name auf dem Fernseher (leer = Name der App)' : 'Nicht mehr auf der Box installiert, wird nicht angezeigt'}">
                <button type="button" class="btn btn-ghost btn-sm" data-move="-1" ${i === 0 ? 'disabled' : ''} title="Nach links">↑</button>
                <button type="button" class="btn btn-ghost btn-sm" data-move="1" ${i === tvTiles.length - 1 ? 'disabled' : ''} title="Nach rechts">↓</button>
                <button type="button" class="btn btn-ghost btn-danger btn-sm" data-remove="1">Entfernen</button></div>`;
        }).join('');
        renderTvAppList();
        const when = tvApps.updatedAt ? new Date(tvApps.updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '';
        $('#tvbox-apps-state').textContent = !tvApps.apps.length
            ? 'Die Box hat noch keine Apps gemeldet. Das passiert automatisch innerhalb einer Minute, sobald sie die TV-App 1.13 hat (oben „Update freigeben“).'
            : `${tvApps.apps.length} Apps auf der Box, Stand ${when}. Neue Apps auf der Box erscheinen hier nach etwa einer Minute.`;
    }
    function renderTvAppList() {
        const q = $('#tvbox-apps-search').value.trim().toLowerCase();
        const chosen = new Set(tvTiles.map(t => t.pkg));
        const full = tvTiles.length >= tvApps.max;
        // TV apps (with a TV launcher entry) first, then the rest
        const list = tvApps.apps.filter(a => !q || a.label.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q))
            .sort((x, y) => (y.tv - x.tv) || x.label.localeCompare(y.label, 'de'));
        $('#tvbox-apps-list').innerHTML = list.map(a => {
            const on = chosen.has(a.pkg);
            return `<button type="button" class="tvapps-app${on ? ' on' : ''}" data-pkg="${escapeHtml(a.pkg)}" ${on || full ? 'disabled' : ''} title="${escapeHtml(a.pkg)}">${tvAppIcon(a)}<span>${escapeHtml(a.label)}</span></button>`;
        }).join('');
    }
    if ($('#tvbox-apps-card')) {
        $('#tvbox-apps-search').addEventListener('input', renderTvAppList);
        $('#tvbox-apps-list').addEventListener('click', e => {
            const b = e.target.closest('[data-pkg]');
            if (!b || b.disabled || tvTiles.length >= tvApps.max) return;
            tvTiles.push({ pkg: b.dataset.pkg, label: '' });
            renderTvApps();
        });
        $('#tvbox-apps-chosen').addEventListener('input', e => {
            const row = e.target.closest('[data-i]');
            if (row && e.target.tagName === 'INPUT') tvTiles[+row.dataset.i].label = e.target.value;
        });
        $('#tvbox-apps-chosen').addEventListener('click', e => {
            const row = e.target.closest('[data-i]');
            const b = e.target.closest('button');
            if (!row || !b) return;
            const i = +row.dataset.i;
            if (b.dataset.remove) tvTiles.splice(i, 1);
            else if (b.dataset.move) {
                const j = i + Number(b.dataset.move);
                if (j < 0 || j >= tvTiles.length) return;
                [tvTiles[i], tvTiles[j]] = [tvTiles[j], tvTiles[i]];
            }
            renderTvApps();
        });
        $('#btn-tvbox-apps-save').addEventListener('click', async () => {
            const d = await tvboxPost('/api/settings/tvbox/apps', { tiles: tvTiles.map(t => ({ pkg: t.pkg, label: t.label.trim() })) }, 'PUT');
            if (d) {
                tvApps = d;
                tvTiles = d.tiles.map(t => ({ pkg: t.pkg, label: t.label || '' }));
                renderTvApps();
                showToast('Gespeichert, der Fernseher zeigt die Kacheln spätestens nach 10 Minuten', 'success');
                loadTvApk();
            }
        });
    }

    // TV-Box Fernwartung (ws-scrcpy über den ADB-Tunnel der Box, tv-remote.js)
    function renderTvboxRc(d) {
        if (!d || !d.success) return;
        const live = window.__tvboxLive || null;
        $('#tvbox-rc-enabled').checked = !!d.enabled;
        $('#tvbox-rc-scrcpy').textContent = d.scrcpy ? 'läuft' : 'nicht eingerichtet (Skript unten, Schritt 1)';
        $('#tvbox-rc-tunnel').textContent = !d.enabled ? 'aus' : d.tunnel
            ? `verbunden seit ${new Date(d.tunnel.since).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
            : 'wartet auf die Box (bis zu 1 Minute, braucht TV-App 1.12)';
        const local = d.tunnel && d.tunnel.adbLocal != null ? d.tunnel.adbLocal : live ? live.adbLocal : null;
        $('#tvbox-rc-adblocal').textContent = local == null ? '–' : local ? 'an (Port 5555)' : 'aus → TV-Box-Fernwartung.bat am PC ausführen';
        const st = d.adb && d.adb.state;
        $('#tvbox-rc-adb').textContent = !d.tunnel ? '–' : st === 'device' ? 'erteilt, bereit'
            : st === 'unauthorized' ? 'wartet: am Fernseher „USB-Debugging zulassen?“ mit „Immer“ bestätigen'
            : st === 'kein adb' ? 'adb fehlt auf dem Server (Skript unten, Schritt 1)'
            : st === 'offline' || st === 'host' ? 'Box antwortet nicht, „Neu verbinden“ versuchen'
            : (st || '–') + (d.adb && d.adb.error ? ` (${d.adb.error})` : '');
        let hint = '';
        if (!d.scrcpy) hint = 'ws-scrcpy läuft auf dem Server noch nicht. Einmal das Skript im Container ausführen (siehe „Einmalig einrichten“).';
        else if (d.enabled && d.tunnel && st === 'device') hint = 'Alles bereit. „Fernwartung öffnen“ und beim Gerät auf „H264 Converter“ klicken.';
        else if (d.enabled && d.tunnel && local === false) hint = 'Die Box ist verbunden, aber ADB über Netzwerk ist aus (z. B. nach einem Neustart). Am PC TV-Box-Fernwartung.bat ausführen.';
        $('#tvbox-rc-hint').textContent = hint;
        $('#btn-tvbox-rc-open').disabled = !d.scrcpy;
        $('#btn-tvbox-rc-reconnect').style.display = d.tunnel ? '' : 'none';
    }
    async function loadTvboxRc() {
        if (!$('#tvbox-rc-card')) return;
        renderTvboxRc(await apiJson('/api/settings/tvbox/remote').catch(() => null));
    }
    if ($('#tvbox-rc-enabled')) $('#tvbox-rc-enabled').addEventListener('change', async (e) => {
        const d = await tvboxPost('/api/settings/tvbox/remote', { enabled: e.target.checked }, 'PUT');
        if (d) { renderTvboxRc(d); showToast(e.target.checked ? 'Fernwartung erlaubt, die Box verbindet sich innerhalb einer Minute' : 'Fernwartung ausgeschaltet', 'success'); }
    });
    if ($('#btn-tvbox-rc-open')) $('#btn-tvbox-rc-open').addEventListener('click', () => window.open('/tv-fernwartung/', '_blank', 'noopener'));
    if ($('#btn-tvbox-rc-refresh')) $('#btn-tvbox-rc-refresh').addEventListener('click', loadTvboxRc);
    if ($('#btn-tvbox-rc-reconnect')) $('#btn-tvbox-rc-reconnect').addEventListener('click', async () => {
        const d = await tvboxPost('/api/settings/tvbox/remote/reconnect');
        if (d) renderTvboxRc(d);
    });

    // TV: notices for the guest (tv-notices.js, also Telegram /tv)
    function renderTvNotices(d) {
        if (!d || !d.success) return;
        const fmt = ts => new Date(ts).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const list = d.notices || [];
        $('#tvnotice-list').innerHTML = list.length ? list.map(n => {
            const state = n.active ? `aktiv bis ${fmt(n.until)} Uhr` : n.removed ? 'entfernt' : 'abgelaufen';
            const meta = [state, n.guest ? `für ${n.guest}` : '', n.readAt ? `gelesen ${fmt(n.readAt)} Uhr` : (n.active ? 'noch nicht gelesen' : ''),
                n.translated.length ? `übersetzt (${n.translated.join(', ').toUpperCase()})` : '', n.by ? `von ${n.by}` : ''].filter(Boolean).join(' · ');
            return `<li style="margin-bottom:.4rem${n.active ? '; color: var(--text)' : ''}">„${escapeHtml(n.text)}“<br><small>${escapeHtml(meta)}</small>
                ${n.active ? ` <button type="button" class="btn btn-ghost btn-danger btn-sm" data-tvnotice-del="${escapeHtml(n.id)}">Entfernen</button>` : ''}</li>`;
        }).join('') : '<li style="list-style:none; margin-left:-1.1rem">Noch keine Hinweise.</li>';
        $('#btn-tvnotice-send').disabled = list.filter(n => n.active).length >= (d.max || 3);
        $('#btn-tvnotice-send').title = $('#btn-tvnotice-send').disabled ? `Höchstens ${d.max || 3} Hinweise gleichzeitig` : '';
    }
    async function loadTvNotices() {
        if (!$('#tvnotice-card')) return;
        renderTvNotices(await apiJson('/api/settings/tv-notices').catch(() => null));
    }
    if ($('#btn-tvnotice-send')) $('#btn-tvnotice-send').addEventListener('click', async () => {
        const text = $('#tvnotice-text').value.trim();
        if (!text) { showToast('Bitte einen Text eingeben', 'error'); return; }
        const d = await tvboxPost('/api/settings/tv-notices', { text, days: Number($('#tvnotice-days').value) });
        if (d) { $('#tvnotice-text').value = ''; renderTvNotices(d); showToast('Kommt innerhalb einer Minute aufs TV', 'success'); }
    });
    if ($('#tvnotice-list')) $('#tvnotice-list').addEventListener('click', async (e) => {
        const b = e.target.closest('[data-tvnotice-del]');
        if (!b) return;
        const d = await tvboxPost(`/api/settings/tv-notices/${encodeURIComponent(b.dataset.tvnoticeDel)}`, null, 'DELETE');
        if (d) { renderTvNotices(d); showToast('Hinweis vom TV genommen', 'success'); }
    });

    // TV: farewell on departure day + towel button (tv-guest.js)
    let tvGuestDefaults = [];
    async function loadTvGuest() {
        const d = await apiJson('/api/settings/tv-guest').catch(() => null);
        if (!d || !d.success) return;
        tvGuestDefaults = d.defaults || [];
        $('#tvguest-farewell').checked = d.config.farewell !== false;
        $('#tvguest-towels').checked = d.config.towels !== false;
        $('#tvguest-hints').value = (d.config.hints || []).join('\n');
        $('#tvguest-message').value = d.config.message || '';
        const fmt = ts => new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const list = $('#tvguest-requests');
        list.innerHTML = (d.requests || []).length
            ? d.requests.map(r => `<li>${escapeHtml(fmt(r.at))} Uhr: ${escapeHtml(r.name || 'Gast')}${r.stay ? ' (' + escapeHtml(r.stay) + ')' : ''}${r.source === 'wlan' ? ' · über die WLAN-Seite' : ''}${r.preview ? ' · Test aus der Vorschau' : ''}${r.sent ? '' : ' · Nachricht nicht zugestellt'}</li>`).join('')
            : '<li style="list-style:none; margin-left:-1.1rem">Noch keine Anfragen.</li>';
    }
    if ($('#btn-tvguest-defaults')) $('#btn-tvguest-defaults').addEventListener('click', () => { $('#tvguest-hints').value = tvGuestDefaults.join('\n'); });
    if ($('#btn-tvguest-save')) $('#btn-tvguest-save').addEventListener('click', async () => {
        const body = {
            farewell: $('#tvguest-farewell').checked,
            towels: $('#tvguest-towels').checked,
            hints: $('#tvguest-hints').value,
            message: $('#tvguest-message').value
        };
        if (await tvboxPost('/api/settings/tv-guest', body, 'PUT')) { showToast('Gespeichert, der Fernseher zeigt es spätestens nach 10 Minuten', 'success'); loadTvGuest(); }
    });

    // Drucker: new bookings are printed by the TV box in the apartment's network (print-jobs.js)
    const PRINT_STATUS = { waiting: 'wartet auf Name/Screenshot per Telegram', pending: 'wartet auf die Box', sent: 'wird gedruckt …', printed: 'gedruckt ✓', failed: 'fehlgeschlagen' };
    async function loadPrinter() {
        const d = await apiJson('/api/settings/printer').catch(() => null);
        if (!d || !d.success) { $('#printer-box-state').textContent = 'Konnte die Einstellungen nicht laden.'; return; }
        const c = d.config || {};
        $('#printer-enabled').checked = !!c.enabled;
        $('#printer-host').value = c.host || '';
        $('#printer-mode').value = c.mode || 'auto';
        $('#printer-port').value = c.port || '';
        $('#printer-path').value = c.path || '';
        $('#printer-copies').value = c.copies || 1;
        $('#printer-manual').checked = c.manual !== false;

        const box = d.box;
        const online = box && Date.now() - box.lastSeen < 3 * 60 * 1000;
        $('#printer-box-state').textContent = !box ? 'Die TV-Box hat sich seit dem Server-Start noch nicht gemeldet (oder ist nicht gekoppelt, siehe TV-Box).'
            : (online ? 'TV-Box ist online.' : 'TV-Box ist gerade offline, Aufträge warten, bis sie wieder da ist.')
              + (box.error ? ` Letzter Druckfehler: ${box.error}` : '');
        const found = $('#printer-found');
        const printers = (box && box.printers) || [];
        found.style.display = printers.length ? '' : 'none';
        found.innerHTML = printers.length ? '<span>Im WLAN gefunden:</span> ' + printers.map((p, i) =>
            `<button type="button" class="btn btn-ghost btn-sm" data-printer-pick="${i}">${escapeHtml(p.name || p.host)} · ${escapeHtml(p.host)}</button>`).join(' ') : '';
        found.querySelectorAll('[data-printer-pick]').forEach(b => b.addEventListener('click', () => {
            const p = printers[Number(b.dataset.printerPick)];
            $('#printer-host').value = p.host;
            $('#printer-port').value = p.port || 631;
            if (p.path) $('#printer-path').value = p.path;
            $('#printer-mode').value = 'auto';
            showToast('Übernommen, bitte noch speichern', 'success');
        }));

        const jobs = d.jobs || [];
        const fmtT = t => new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
        $('#printer-jobs').innerHTML = !jobs.length ? 'Noch nichts gedruckt.' : jobs.map(j => `
            <div class="info-row" style="align-items:center">
                <span>${escapeHtml(j.title || 'Druck')} <small class="text-muted">(${fmtT(j.created_at)})</small></span>
                <strong>${PRINT_STATUS[j.status] || escapeHtml(j.status)}${j.error && j.status !== 'printed' ? ` <small class="text-muted">(Versuch ${j.attempts})</small>` : ''}${j.error && j.status !== 'printed' ? ` <small class="text-muted">${escapeHtml(j.error)}</small>` : ''}
                ${['failed', 'printed', 'waiting'].includes(j.status) ? ` <button type="button" class="btn btn-ghost btn-sm" data-printer-retry="${j.id}">${j.status === 'failed' ? 'Erneut versuchen' : j.status === 'waiting' ? 'Jetzt drucken' : 'Nochmal drucken'}</button>` : ''}</strong>
            </div>`).join('');
        $('#printer-jobs').querySelectorAll('[data-printer-retry]').forEach(b => b.addEventListener('click', async () => {
            const r = await apiJson(`/api/settings/printer/jobs/${b.dataset.printerRetry}/retry`, { method: 'POST' }).catch(() => null);
            if (r && r.success) { showToast('Wird erneut gedruckt', 'success'); loadPrinter(); }
            else showToast('Hat nicht geklappt', 'error');
        }));
    }
    async function savePrinter() {
        const body = {
            enabled: $('#printer-enabled').checked, host: $('#printer-host').value.trim(), mode: $('#printer-mode').value,
            port: $('#printer-port').value, path: $('#printer-path').value.trim(), copies: $('#printer-copies').value,
            manual: $('#printer-manual').checked
        };
        const d = await tvboxPost('/api/settings/printer', body, 'PUT');
        if (d) showToast('Drucker gespeichert', 'success');
        return !!d;
    }
    if ($('#btn-printer-save')) $('#btn-printer-save').addEventListener('click', async () => { if (await savePrinter()) loadPrinter(); });
    if ($('#btn-printer-test')) $('#btn-printer-test').addEventListener('click', async () => {
        if (!(await savePrinter())) return;
        if (await tvboxPost('/api/settings/printer/test')) {
            showToast('Testseite geschickt, die TV-Box druckt sie in etwa einer Minute', 'success');
            loadPrinter();
            setTimeout(loadPrinter, 75000);
        }
    });
    if ($('#btn-printer-preview')) $('#btn-printer-preview').addEventListener('click', () => window.open('/api/settings/printer/preview', '_blank', 'noopener'));
    if ($('#btn-tvbox-approve')) $('#btn-tvbox-approve').addEventListener('click', async () => {
        const btn = $('#btn-tvbox-approve');
        btn.disabled = true;
        const d = await apiJson('/api/settings/tvbox/approve', { method: 'POST' }).catch(() => null);
        if (d && d.success) showToast('Update für die TV-Box freigegeben', 'success');
        else showToast((d && d.error) || 'Freigabe fehlgeschlagen', 'error');
        loadTvbox();
    });

    async function loadPushSettings() {
        const status = $('#push-status');
        const btnOn = $('#btn-push-enable');
        const btnOff = $('#btn-push-disable');
        const modeSel = $('#push-mode');
        if (!status) return;

        let mySub = null;
        if (!window.isSecureContext) {
            status.textContent = '⚠️ Die Seite ist nicht über https:// geöffnet. Browser erlauben Push-Meldungen nur über eine sichere Verbindung.';
            btnOn.disabled = true;
        } else if (isIos() && !isStandalone()) {
            status.textContent = '📱 Auf dem iPhone/iPad funktionieren Benachrichtigungen nur in der installierten App: Teilen → „Zum Home-Bildschirm“, dann die App von dort öffnen.';
            btnOn.disabled = true;
        } else if (!pushSupported()) {
            status.textContent = '⚠️ Dieser Browser unterstützt keine Push-Benachrichtigungen.';
            btnOn.disabled = true;
        } else if (Notification.permission === 'denied') {
            status.textContent = '🔕 Benachrichtigungen sind für diese Seite blockiert. Bitte in den Browser-/Systemeinstellungen erlauben.';
            btnOn.disabled = true;
        } else {
            btnOn.disabled = false;
            mySub = await currentPushSubscription();
            status.textContent = mySub ? '✅ Dieses Gerät erhält Benachrichtigungen.' : 'Dieses Gerät erhält noch keine Benachrichtigungen.';
        }
        btnOn.style.display = mySub ? 'none' : '';
        btnOff.style.display = mySub ? '' : 'none';

        let devices = [];
        try {
            const d = await apiJson('/api/push/devices');
            devices = d.success ? d.devices : [];
        } catch (e) { /* list stays empty */ }
        const myHash = mySub ? (await sha256Hex(mySub.endpoint)).slice(0, 16) : null;
        const mine = devices.find(d => d.endpointHash === myHash);
        if (mine) modeSel.value = mine.mode;
        // Subscribed in the browser but unknown to the server (e.g. removed in the list) -> offer to activate again
        if (mySub && !mine) {
            status.textContent = 'Dieses Gerät ist am Server nicht mehr registriert.';
            btnOn.style.display = '';
            btnOff.style.display = 'none';
        }

        const list = $('#push-devices');
        list.innerHTML = devices.length ? devices.map(d => `
            <div class="info-row" style="flex-wrap: wrap; gap: 0.5rem; align-items: center;">
                <span style="flex: 1 1 12rem;">
                    <strong>${escapeHtml(d.label || 'Gerät')}</strong>${d.endpointHash === myHash ? ' <span class="badge">dieses Gerät</span>' : ''}<br>
                    <small class="text-muted">${escapeHtml(d.username || '')} · seit ${escapeHtml(fmtDEfull(String(d.createdAt || '').slice(0, 10)))} · ${d.mode === 'all' ? 'alle Meldungen' : 'nur Wichtiges'}</small>
                </span>
                <button type="button" class="btn btn-ghost btn-sm" data-push-test="${d.id}">Test senden</button>
                <button type="button" class="btn btn-ghost btn-sm" data-push-remove="${d.id}">Entfernen</button>
            </div>`).join('') : '<p class="text-muted">Noch kein Gerät.</p>';
        modeSel.dataset.deviceId = mine ? mine.id : '';
    }

    function urlBase64ToUint8Array(base64) {
        const raw = atob(base64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - base64.length % 4) % 4));
        return Uint8Array.from(raw, c => c.charCodeAt(0));
    }

    async function enablePush() {
        try {
            // iOS only allows the permission prompt directly inside the tap handler
            const permission = await Notification.requestPermission();
            if (permission !== 'granted') {
                showToast('Benachrichtigungen wurden nicht erlaubt', 'error');
                return loadPushSettings();
            }
            const reg = (await navigator.serviceWorker.getRegistration('/')) || await registerServiceWorker();
            if (!reg) throw new Error('Service Worker nicht verfügbar');
            await navigator.serviceWorker.ready;
            const { publicKey } = await apiJson('/api/push/key');
            let sub = await reg.pushManager.getSubscription();
            if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
            const d = await apiJson('/api/push/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ subscription: sub.toJSON(), label: deviceLabel(), mode: $('#push-mode').value })
            });
            if (!d.success) throw new Error(d.error || 'Server hat das Gerät abgelehnt');
            showToast('Benachrichtigungen aktiviert 🔔', 'success');
            await apiJson('/api/push/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: d.id }) });
        } catch (e) {
            showToast('Aktivieren fehlgeschlagen: ' + e.message, 'error');
        }
        loadPushSettings();
    }

    async function disablePush() {
        try {
            const sub = await currentPushSubscription();
            if (sub) {
                await apiJson('/api/push/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
                await sub.unsubscribe();
            }
            showToast('Benachrichtigungen auf diesem Gerät aus', 'success');
        } catch (e) {
            showToast('Fehler: ' + e.message, 'error');
        }
        loadPushSettings();
    }

    $('#btn-push-enable')?.addEventListener('click', enablePush);
    $('#btn-push-disable')?.addEventListener('click', disablePush);
    $('#push-mode')?.addEventListener('change', async e => {
        const id = e.target.dataset.deviceId;
        if (!id) return; // not registered yet: the choice is sent on activation
        const d = await apiJson(`/api/push/devices/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: e.target.value }) });
        showToast(d.success ? 'Gespeichert' : 'Speichern fehlgeschlagen', d.success ? 'success' : 'error');
        loadPushSettings();
    });
    $('#push-devices')?.addEventListener('click', async e => {
        const testId = e.target.dataset.pushTest;
        const removeId = e.target.dataset.pushRemove;
        if (testId) {
            const d = await apiJson('/api/push/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: testId }) });
            showToast(d.success ? 'Test gesendet' : (d.error || 'Test fehlgeschlagen'), d.success ? 'success' : 'error');
        } else if (removeId) {
            await apiJson(`/api/push/devices/${removeId}`, { method: 'DELETE' });
            loadPushSettings();
        }
    });

    // =======================
    // Guest Autocomplete
    // =======================
    const gNameInput = $('#g-name');
    const acDropdown = $('#guest-autocomplete');
    let acTimer = null;

    if (gNameInput && acDropdown) {
        gNameInput.addEventListener('input', e => {
            // Name typed by hand: no longer tied to the picked guest (the booking link stays)
            clearTimeout(acTimer);
            if (!e.isTrusted) { acDropdown.style.display = 'none'; return; } // filled by the app, not typed
            invoiceLink.guestId = null;
            const q = gNameInput.value.trim();
            if (q.length < 2) { acDropdown.style.display = 'none'; return; }
            acTimer = setTimeout(async () => {
                try {
                    const res = await fetch(`/api/guests?search=${encodeURIComponent(q)}`);
                    const data = await res.json();
                    if (data.success && data.guests.length > 0) {
                        acDropdown.innerHTML = data.guests.map(g => `
                            <div class="guest-autocomplete-item" data-id="${g.id}" data-name="${escapeHtml(g.name)}" data-email="${escapeHtml(g.email || '')}" data-address="${escapeHtml(g.address || '')}">
                                <div class="guest-ac-name">${escapeHtml(g.name)}</div>
                                <div class="guest-ac-meta">${escapeHtml(g.email || '')} ${g.phone ? '• ' + escapeHtml(g.phone) : ''}</div>
                            </div>
                        `).join('');
                        acDropdown.style.display = 'block';
                    } else {
                        acDropdown.style.display = 'none';
                    }
                } catch (e) { acDropdown.style.display = 'none'; }
            }, 250);
        });

        acDropdown.addEventListener('click', (e) => {
            const item = e.target.closest('.guest-autocomplete-item');
            if (item) {
                gNameInput.value = item.dataset.name;
                $('#g-email').value = item.dataset.email || '';
                $('#g-adresse').value = item.dataset.address || '';
                invoiceLink.guestId = Number(item.dataset.id) || null;
                acDropdown.style.display = 'none';
                updatePreview();
                scheduleDraftSave();
            }
        });

        document.addEventListener('click', (e) => {
            if (!e.target.closest('#g-name') && !e.target.closest('#guest-autocomplete')) {
                acDropdown.style.display = 'none';
            }
        });
    }

    // =======================
    // Guests Modal
    // =======================
    const modalGuests = $('#modal-guests');
    let currentGuestId = null;

    if (navGuests && modalGuests) {
        navGuests.addEventListener('click', () => {
            modalGuests.style.display = 'flex';
            loadGuestsList();
        });

        $('#btn-close-guests').addEventListener('click', () => {
            modalGuests.style.display = 'none';
        });

        modalGuests.addEventListener('click', (e) => {
            if (e.target === modalGuests) modalGuests.style.display = 'none';
        });

        $('#guests-search-input').addEventListener('input', (e) => {
            loadGuestsList(e.target.value);
        });

        $('#btn-add-guest').addEventListener('click', () => {
            currentGuestId = null;
            $('#guest-edit-name').value = '';
            $('#guest-edit-email').value = '';
            $('#guest-edit-phone').value = '';
            $('#guest-edit-address').value = '';
            $('#guest-edit-notes').value = '';
            $('#guests-list').style.display = 'none';
            $('#guest-detail').style.display = 'block';
            $('#guest-invoices-list').innerHTML = '<p class="text-muted">Keine Rechnungen vorhanden</p>';
        });

        $('#btn-back-to-list').addEventListener('click', () => {
            $('#guest-detail').style.display = 'none';
            $('#guests-list').style.display = 'grid';
            loadGuestsList();
        });

        $('#btn-save-guest-edit').addEventListener('click', async () => {
            const name = $('#guest-edit-name').value.trim();
            if (!name) { showToast('Name ist erforderlich', 'error'); return; }

            try {
                const res = await fetch('/api/guests', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: currentGuestId,
                        name,
                        email: $('#guest-edit-email').value,
                        phone: $('#guest-edit-phone').value,
                        address: $('#guest-edit-address').value,
                        notes: $('#guest-edit-notes').value
                    })
                });
                const data = await res.json();
                if (data.success) {
                    showToast(data.message, 'success');
                    if (!currentGuestId && data.guest) currentGuestId = data.guest.id;
                }
            } catch (e) {
                showToast('Fehler beim Speichern', 'error');
            }
        });

        $('#btn-delete-guest').addEventListener('click', async () => {
            if (!currentGuestId) return;
            if (!confirm('Diesen Gast wirklich löschen?')) return;

            try {
                const res = await fetch(`/api/guests/${currentGuestId}`, { method: 'DELETE' });
                const data = await res.json();
                if (data.success) {
                    showToast('Gast gelöscht', 'success');
                    currentGuestId = null;
                    $('#guest-detail').style.display = 'none';
                    loadDashboard(); // Refresh stats
                    $('#guests-list').style.display = 'grid';
                    loadGuestsList();
                }
            } catch (e) {
                showToast('Fehler beim Löschen', 'error');
            }
        });
    }

    // =======================
    // Live updates (Server-Sent Events, see live-events.js on the server)
    // =======================
    // Every change in the database (here, on another device, by the Telegram/WhatsApp bot, the calendar sync, guests
    // on the website, the TV box …) arrives as a list of topics. The open view and an open settings page reload
    // right away. Forms with unsaved input are left alone. The 20-second polling stays as a fallback.
    let settingsDirty = false;
    if (modalSettings) {
        ['input', 'change'].forEach(ev => modalSettings.addEventListener(ev, (e) => {
            if (e.isTrusted && e.target && e.target.matches && e.target.matches('input, select, textarea')) settingsDirty = true;
        }));
    }

    const LIVE_DATA_TOPICS = new Set(['bookings', 'guests', 'invoices', 'expenses', 'estate_expenses', 'estate_invoices',
        'estate_mileage', 'vouchers', 'booking_requests', 'guest_chat_messages', 'guest_chat_contacts', 'guest_registrations',
        'calendar_blocks', 'telegram_requests', 'door_emergency_log', 'print_jobs', 'settings:site', 'settings:ical_last_sync',
        'settings:nuki_delete_requests']);
    // Settings pages and the topics they show (prefix match, "settings:" = any stored setting)
    const LIVE_SETTINGS_PAGES = {
        'settings-tvbox': ['tvbox_live', 'tvbox_pending', 'tvbox_latest', 'settings:tvbox_', 'settings:tv_guest', 'settings:tv_notices', 'settings:towel_requests'],
        'settings-users': ['users'],
        'settings-push': ['push_subscriptions'],
        'settings-printer': ['settings:printer', 'print_jobs'],
        'settings-receipts': ['settings:receipts', 'settings:paperless_'],
        'settings-backup': ['settings:backup'],
        'settings-chat': ['settings:guest_chat'],
        'settings-telegram': ['telegram_requests', 'settings:tg_'],
        'settings-branding': ['branding']
    };
    // Pages filled by loadAllSettings() (one form, saved with "Einstellungen speichern")
    const LIVE_GENERAL_PAGES = new Set(['settings-v-data', 'settings-pricing', 'settings-nuki', 'settings-smtp', 'settings-paperless',
        'settings-booking', 'settings-telegram', 'settings-whatsapp', 'settings-system']);
    const GENERAL_SETTING_KEYS = ['vermieter', 'bank', 'paperless', 'smtp', 'pricing', 'booking_ical', 'airbnb_ical', 'nuki',
        'tg_token', 'tg_ids', 'wa_phones', 'reminder_days', 'notifications_enabled', 'twofactor_enabled'];

    const liveHit = (topics, list) => topics.some(t => list.some(p => t === p || (p.endsWith('_') || p.endsWith(':') ? t.startsWith(p) : false)));
    let liveNoticeShown = 0;

    function liveRefreshView(topics) {
        if (!topics.some(t => LIVE_DATA_TOPICS.has(t))) return;
        const v = currentView;
        if (viewRefresh) viewRefresh();
        else if (v === 'occupancy') loadReview(reviewYear);
        else if (v === 'finance') loadFinance();
        else if (v === 'vouchers') loadVouchers();
        else if (v === 'estate') loadEstateData();
        else if (v === 'invoice') fetchArchive();
        if (topics.includes('booking_requests')) refreshSiteBadge();
        if (topics.some(t => t.startsWith('guest_chat'))) refreshChatBadge();
        // Guest list (not an open guest card: it may hold unsaved input)
        if (modalGuests && modalGuests.style.display !== 'none' && (topics.includes('guests') || topics.includes('bookings'))) {
            const list = $('#guests-list');
            if (list && list.style.display !== 'none') loadGuestsList(($('#guests-search-input') || {}).value || '');
        }
    }

    function liveRefreshSettings(topics) {
        if (!modalSettings || modalSettings.style.display === 'none') return;
        const active = document.querySelector('#modal-settings .nav-item.active[data-target]');
        const page = active ? active.dataset.target : '';
        const own = LIVE_SETTINGS_PAGES[page];
        const general = LIVE_GENERAL_PAGES.has(page) && topics.some(t => GENERAL_SETTING_KEYS.includes(t.replace(/^settings:/, '')));
        if (!(own && liveHit(topics, own)) && !general) return;
        if (settingsDirty) {
            // Unsaved input on this page: do not overwrite it, say once that there is something newer
            if (Date.now() - liveNoticeShown > 60000) {
                liveNoticeShown = Date.now();
                showToast('Diese Einstellungen wurden woanders geändert. Nach dem Speichern oder Schließen siehst du den neuen Stand.', 'info', 7000);
            }
            return;
        }
        if (general) loadAllSettings();
        // Same as opening the page again (every module's loader for this page runs)
        if (own && liveHit(topics, own)) active.click();
    }

    let liveSource = null;
    let liveRetry = 0;
    function startLiveUpdates() {
        if (liveSource || typeof EventSource === 'undefined') return;
        const es = new EventSource('/api/events');
        liveSource = es;
        es.addEventListener('hello', () => { liveRetry = 0; });
        es.addEventListener('change', (ev) => {
            let d = null;
            try { d = JSON.parse(ev.data); } catch (e) { return; }
            const topics = (d && d.topics) || [];
            if (!topics.length || !appWrapper.classList.contains('authenticated')) return;
            try { liveRefreshView(topics); } catch (e) { console.error('Live view refresh:', e); }
            try { liveRefreshSettings(topics); } catch (e) { console.error('Live settings refresh:', e); }
        });
        es.onerror = () => {
            // The browser reconnects by itself; after a closed stream (e.g. logged out, 401) try again with a pause
            if (es.readyState === EventSource.CLOSED) {
                liveSource = null;
                liveRetry = Math.min(liveRetry + 1, 6);
                setTimeout(() => { if (appWrapper.classList.contains('authenticated')) startLiveUpdates(); }, 2000 * liveRetry);
            }
        };
    }

    // Live polling for guests modal
    let guestsPollInterval = null;
    if (modalGuests) {
        const guestsObserver = new MutationObserver(() => {
            if (modalGuests.style.display !== 'none') {
                clearInterval(guestsPollInterval);
                guestsPollInterval = setInterval(() => {
                    const guestsList = $('#guests-list');
                    const guestDetail = $('#guest-detail');
                    if (guestsList && guestsList.style.display !== 'none') {
                        const searchInput = $('#guests-search-input');
                        loadGuestsList(searchInput ? searchInput.value : '');
                    } else if (guestDetail && guestDetail.style.display !== 'none' && currentGuestId) {
                        showGuestDetail(currentGuestId);
                    }
                }, 15000);
            } else {
                clearInterval(guestsPollInterval);
                guestsPollInterval = null;
            }
        });
        guestsObserver.observe(modalGuests, { attributes: true, attributeFilter: ['style'] });
    }

    async function loadGuestsList(search = '') {
        try {
            const res = await fetch(`/api/guests?search=${encodeURIComponent(search)}`);
            const data = await res.json();
            const listEl = $('#guests-list');

            if (!data.success || data.guests.length === 0) {
                listEl.innerHTML = `
                    <div class="archive-empty">
                        <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
                            <circle cx="20" cy="18" r="7" stroke="currentColor" stroke-width="2"/>
                            <path d="M6 42c0-7.7 6.3-14 14-14s14 6.3 14 14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                        </svg>
                        <p>${search ? 'Keine Treffer gefunden' : 'Noch keine Gäste vorhanden'}</p>
                        <small>${search ? 'Versuche einen anderen Suchbegriff' : 'Klicke "+ Neuer Gast" um einen Gast anzulegen'}</small>
                    </div>
                `;
                return;
            }

            listEl.innerHTML = data.guests.map(g => `
                <div class="guest-card" data-id="${g.id}">
                    <div class="guest-card-name">${escapeHtml(g.name)}</div>
                    ${g.email ? `<div class="guest-card-email">${escapeHtml(g.email)}</div>` : ''}
                    <div class="guest-card-meta">
                        ${g.phone ? escapeHtml(g.phone) : ''}
                        <span class="guest-card-badge">${g.invoice_count || 0} Rechnungen</span>
                    </div>
                </div>
            `).join('');

            listEl.querySelectorAll('.guest-card').forEach(card => {
                card.addEventListener('click', () => showGuestDetail(parseInt(card.dataset.id)));
            });
        } catch (e) {
            console.error('Load guests error:', e);
        }
    }

    async function showGuestDetail(guestId) {
        try {
            const res = await fetch(`/api/guests/${guestId}`);
            const data = await res.json();
            if (!data.success) return;

            currentGuestId = guestId;
            const g = data.guest;
            $('#guest-edit-name').value = g.name || '';
            $('#guest-edit-email').value = g.email || '';
            $('#guest-edit-phone').value = g.phone || '';
            $('#guest-edit-address').value = g.address || '';
            $('#guest-edit-notes').value = g.notes || '';

            // Invoice history
            const invList = $('#guest-invoices-list');
            if (data.invoices && data.invoices.length > 0) {
                invList.innerHTML = data.invoices.map(inv => {
                    const d = typeof inv.data === 'string' ? JSON.parse(inv.data) : (inv.data || {});
                    const amount = inv.total_amount || d.totalAmount || 0;
                    const paid = inv.paid || d.zBezahlt;
                    const paidBadge = paid
                        ? `<span style="background:var(--ok-soft);color:var(--ok);padding:1px 6px;border-radius:10px;font-size:10px;">Bezahlt</span>`
                        : `<span style="background:var(--warn-soft);color:var(--warn);padding:1px 6px;border-radius:10px;font-size:10px;">Offen</span>`;
                    return `
                        <div class="guest-invoice-item" style="display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-bottom:1px solid var(--border); gap:6px; flex-wrap:wrap;">
                            <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                                <span class="guest-invoice-nr" style="font-weight:600;">${escapeHtml(inv.invoice_number || d.rNummer || '—')}</span>
                                <span style="color:var(--text-muted); font-size:0.82rem;">${formatDate(inv.invoice_date || d.rDatum)}</span>
                                ${paidBadge}
                            </div>
                            <div style="display:flex;align-items:center;gap:4px;">
                                <span style="font-weight:600;">${formatCurrency(amount)}</span>
                                ${inv.id ? `<button type="button" class="btn btn-sm btn-outline btn-load-inv" data-id="${inv.id}" data-nr="${escapeHtml(inv.invoice_number || '')}" title="In Formular laden" style="padding:2px 7px; font-size:11px;">Laden</button>` : ''}
                                ${inv.id ? `<button type="button" class="btn btn-sm btn-ghost btn-download-inv-pdf" data-id="${inv.id}" data-nr="${escapeHtml(inv.invoice_number || '')}" title="PDF herunterladen" style="padding:2px 6px; font-size:11px;">PDF</button>` : ''}
                                ${inv.id ? `<button type="button" class="btn btn-sm btn-danger btn-delete-inv" data-id="${inv.id}" data-nr="${escapeHtml(inv.invoice_number || '')}" title="Rechnung löschen" style="padding:2px 7px; font-size:11px;">Löschen</button>` : ''}
                            </div>
                        </div>
                    `;
                }).join('');
                invList.querySelectorAll('.btn-download-inv-pdf').forEach(btn => {
                    btn.addEventListener('click', () => downloadArchivedPdf(btn.dataset.id, btn.dataset.nr));
                });
                invList.querySelectorAll('.btn-load-inv').forEach(btn => {
                    btn.addEventListener('click', () => loadArchivedInvoiceById(btn.dataset.id));
                });
                invList.querySelectorAll('.btn-delete-inv').forEach(btn => {
                    btn.addEventListener('click', () => deleteGuestInvoice(btn.dataset.id, btn.dataset.nr, guestId));
                });
            } else {
                invList.innerHTML = '<p class="text-muted">Keine Rechnungen vorhanden</p>';
            }

            // Nuki PINs
            const nukiList = $('#guest-nuki-list');
            if (nukiList) {
                const activePins = (data.bookings || []).filter(b => b.nuki_pin || b.nuki_auth_id);
                if (activePins.length > 0) {
                    const now = new Date().toISOString().split('T')[0];
                    nukiList.innerHTML = activePins.map(b => {
                        const expired = b.checkout && b.checkout < now;
                        const statusBadge = expired
                            ? `<span style="background:var(--bad-soft);color:var(--bad);padding:1px 7px;border-radius:12px;font-size:11px;">Abgelaufen</span>`
                            : `<span style="background:var(--ok-soft);color:var(--ok);padding:1px 7px;border-radius:12px;font-size:11px;">Aktiv</span>`;
                        const extendBtn = `<button type="button" class="btn btn-sm btn-outline btn-extend-nuki-pin" data-booking-id="${b.id}" data-checkin="${b.checkin || ''}" data-checkout="${b.checkout || ''}" style="font-size:11px;padding:2px 8px;">Verlängern</button>`;
                        const deleteBtn = `<button type="button" class="btn btn-sm btn-danger btn-delete-nuki-pin" data-booking-id="${b.id}" style="font-size:11px;padding:2px 8px;">Löschen</button>`;
                        return `
                            <div style="display:flex; justify-content:space-between; align-items:center; padding:7px 0; border-bottom:1px solid var(--border); gap:8px;">
                                <div>
                                    <strong style="font-family:monospace; font-size:1.1em;">${escapeHtml(b.nuki_pin || '—')}</strong>
                                    <br><small class="text-muted">${b.checkin ? formatDate(b.checkin) : '—'} – ${b.checkout ? formatDate(b.checkout) : '—'}</small>
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">${statusBadge}${extendBtn}${deleteBtn}</div>
                            </div>`;
                    }).join('');
                    nukiList.querySelectorAll('.btn-delete-nuki-pin').forEach(btn => {
                        btn.addEventListener('click', () => deleteGuestNukiPin(btn.dataset.bookingId, guestId));
                    });
                    nukiList.querySelectorAll('.btn-extend-nuki-pin').forEach(btn => {
                        btn.addEventListener('click', () => extendGuestNukiPin(btn.dataset.bookingId, btn.dataset.checkin, btn.dataset.checkout, guestId));
                    });
                } else {
                    nukiList.innerHTML = '<p class="text-muted" style="font-size:0.85rem;">Keine aktiven Nuki-PINs</p>';
                }
            }

            // Wire up the "Neuer PIN" form for this guest
            const btnToggleNewPin = $('#btn-toggle-new-pin-form');
            const newPinForm = $('#guest-new-pin-form');
            if (btnToggleNewPin && newPinForm) {
                // Clone to remove old listeners
                const freshToggle = btnToggleNewPin.cloneNode(true);
                btnToggleNewPin.replaceWith(freshToggle);
                freshToggle.addEventListener('click', () => {
                    newPinForm.style.display = newPinForm.style.display === 'none' ? 'block' : 'none';
                });

                const btnCancel = $('#btn-cancel-new-pin');
                const freshCancel = btnCancel ? btnCancel.cloneNode(true) : null;
                if (btnCancel && freshCancel) {
                    btnCancel.replaceWith(freshCancel);
                    freshCancel.addEventListener('click', () => { newPinForm.style.display = 'none'; });
                }

                const btnCreate = $('#btn-create-guest-pin');
                const freshCreate = btnCreate ? btnCreate.cloneNode(true) : null;
                if (btnCreate && freshCreate) {
                    btnCreate.replaceWith(freshCreate);
                    freshCreate.addEventListener('click', () => createGuestNukiPin(guestId));
                }
            }

            $('#guests-list').style.display = 'none';
            $('#guest-detail').style.display = 'block';
        } catch (e) {
            console.error('Show guest detail error:', e);
        }
    }

    async function deleteGuestNukiPin(bookingId, guestId) {
        if (!confirm('Diesen Nuki-PIN wirklich löschen? Der Tür-Code wird sofort deaktiviert.')) return;
        try {
            const res = await fetch(`/api/nuki/pin/${bookingId}`, { method: 'DELETE' });
            const data = await res.json();
            if (data.success) {
                showToast('Nuki-PIN gelöscht', 'success');
                showGuestDetail(guestId);
            } else {
                showToast(data.error || 'Fehler beim Löschen', 'error');
            }
        } catch (e) {
            showToast('Fehler: ' + e.message, 'error');
        }
    }

    async function deleteGuestInvoice(invoiceId, invoiceNr, guestId) {
        if (!confirm(`Rechnung ${invoiceNr} wirklich löschen? Diese Aktion kann nicht rückgängig gemacht werden.`)) return;
        try {
            const res = await fetch(`/api/invoices/${invoiceId}`, { method: 'DELETE' });
            const data = await res.json();
            if (data.success) {
                showToast('Rechnung gelöscht', 'success');
                showGuestDetail(guestId);
                loadDashboard(); // Refresh stats
            } else {
                showToast(data.error || 'Fehler beim Löschen', 'error');
            }
        } catch (e) {
            showToast('Fehler: ' + e.message, 'error');
        }
    }

    async function createGuestNukiPin(guestId) {
        const arrival = $('#new-pin-arrival').value;
        const departure = $('#new-pin-departure').value;
        if (!arrival || !departure) {
            showToast('Bitte Anreise und Abreise angeben', 'error');
            return;
        }
        if (departure <= arrival) {
            showToast('Abreise muss nach der Anreise liegen', 'error');
            return;
        }
        const btn = $('#btn-create-guest-pin');
        if (btn) btn.disabled = true;
        try {
            const res = await fetch('/api/nuki/pin/create-for-guest', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ guestId, arrival, departure })
            });
            const data = await res.json();
            if (data.success) {
                showToast(`Nuki-PIN erstellt: ${data.pin}`, 'success');
                const form = $('#guest-new-pin-form');
                if (form) form.style.display = 'none';
                showGuestDetail(guestId);
            } else {
                showToast(data.error || 'Fehler beim Erstellen', 'error');
            }
        } catch (e) {
            showToast('Fehler: ' + e.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function extendGuestNukiPin(bookingId, currentCheckin, currentCheckout, guestId) {
        const newArrival = prompt('Neues Anreisedatum (YYYY-MM-DD):', currentCheckin || '');
        if (!newArrival) return;
        const newDeparture = prompt('Neues Abreisedatum (YYYY-MM-DD):', currentCheckout || '');
        if (!newDeparture) return;
        if (newDeparture <= newArrival) {
            showToast('Abreise muss nach der Anreise liegen', 'error');
            return;
        }
        try {
            const res = await fetch(`/api/nuki/pin/${bookingId}/extend`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ arrival: newArrival, departure: newDeparture })
            });
            const data = await res.json();
            if (data.success) {
                showToast('Nuki-PIN verlängert', 'success');
                showGuestDetail(guestId);
            } else {
                showToast(data.error || 'Fehler beim Verlängern', 'error');
            }
        } catch (e) {
            showToast('Fehler: ' + e.message, 'error');
        }
    }

    // =======================
    // Branding / Logo
    // =======================
    let currentLogoBase64 = null;

    const logoPreview = $('#logo-preview');
    const logoFileInput = $('#logo-file-input');
    const btnUploadLogo = $('#btn-upload-logo');
    const btnRemoveLogo = $('#btn-remove-logo');

    if (btnUploadLogo && logoFileInput) {
        btnUploadLogo.addEventListener('click', () => logoFileInput.click());

        logoFileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            if (file.size > 2 * 1024 * 1024) {
                showToast('Logo ist zu groß (max 2MB)', 'error');
                return;
            }

            const reader = new FileReader();
            reader.onload = (ev) => {
                currentLogoBase64 = ev.target.result;
                logoPreview.src = currentLogoBase64;
                logoPreview.style.display = 'block';
                btnRemoveLogo.style.display = 'inline-flex';
            };
            reader.readAsDataURL(file);
        });

        btnRemoveLogo.addEventListener('click', () => {
            currentLogoBase64 = null;
            logoPreview.src = '';
            logoPreview.style.display = 'none';
            btnRemoveLogo.style.display = 'none';
            logoFileInput.value = '';
        });
    }

    async function saveBranding() {
        try {
            await fetch('/api/branding', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ logo_base64: currentLogoBase64 })
            });
        } catch (e) {
            console.error('Save branding error:', e);
        }
    }

    async function loadBranding() {
        try {
            const res = await fetch('/api/branding');
            const data = await res.json();
            if (data.success && data.branding) {
                // Load logo
                if (data.branding.logo_base64) {
                    currentLogoBase64 = data.branding.logo_base64;
                    logoPreview.src = currentLogoBase64;
                    logoPreview.style.display = 'block';
                    btnRemoveLogo.style.display = 'inline-flex';
                }
                // Load template config
                if (data.branding.template_config) {
                    currentTemplateConfig = { ...defaultTemplateConfig, ...data.branding.template_config };
                    applyTemplateStyles();
                }
            }
        } catch (e) {
            console.error('Load branding error:', e);
        }
    }

    // =======================
    // Data Migration (localStorage → DB)
    // =======================
    const btnMigrate = $('#btn-migrate-data');
    if (btnMigrate) {
        btnMigrate.addEventListener('click', async () => {
            if (!confirm('Bestehende Browser-Daten (Einstellungen, Archiv) in die Datenbank importieren?\n\nDies überschreibt vorhandene Server-Daten nicht, sondern ergänzt sie.')) return;

            const migrationData = {};
            for (const [key, storageKey] of Object.entries(STORAGE_KEYS)) {
                const raw = localStorage.getItem(storageKey);
                if (raw) migrationData[key] = raw;
            }

            if (Object.keys(migrationData).length === 0) {
                showToast('Keine Browser-Daten zum Importieren gefunden', 'info');
                return;
            }

            try {
                const res = await fetch('/api/migrate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(migrationData)
                });
                const data = await res.json();
                if (data.success) {
                    showToast(data.message, 'success');
                    await loadAllSettings();
                    await fetchArchive();
                } else {
                    showToast('Migration fehlgeschlagen', 'error');
                }
            } catch (e) {
                showToast('Server-Fehler bei der Migration', 'error');
            }
        });
    }

    // Add spin animation for loading
    const style = document.createElement('style');
    style.textContent = `
    @keyframes spin {
        to { transform: rotate(360deg); }
    }
    .spin {
        animation: spin 1s linear infinite;
    }
`;
    document.head.appendChild(style);

    // =======================
    // INVOICE TEMPLATE DESIGNER
    // =======================
    let currentTemplateConfig = {};
    let templateStyleElement = null;
    let previewZoom = 0.75; // Default 75%

    // Template Presets
    const templatePresets = {
        modern: {
            logoText: 'Ferienwohnung Beckhome',
            logoImage: null,
            greeting: 'SEHR GEEHRTE/R',
            introText: 'Ich bedanke mich herzlich für die Zusammenarbeit und Ihr entgegengebrachtes Vertrauen. Anbei die Rechnung für das gemeinsame Projekt:',
            footerText: '',
            colorPrimary: '#0f172a',
            colorTableBg: '#f5f1e8',
            colorTableHeader: '#e8e1d0',
            colorText: '#2d2721',
            fontLogo: 'Georgia, serif',
            fontBody: "'Inter', sans-serif",
            showLogo: true,
            showTax: true,
            showDateHeader: true,
            showFoldMarks: false
        },
        classic: {
            logoText: 'Ferienwohnung',
            logoImage: null,
            greeting: 'SEHR GEEHRTE/R',
            introText: 'Vielen Dank für Ihre Buchung. Nachfolgend erhalten Sie die Rechnung für Ihren Aufenthalt:',
            footerText: 'Wir freuen uns auf Ihren Besuch!',
            colorPrimary: '#1e293b',
            colorTableBg: '#ffffff',
            colorTableHeader: '#f1f5f9',
            colorText: '#1e293b',
            fontLogo: "'Times New Roman', serif",
            fontBody: "'Arial', sans-serif",
            showLogo: true,
            showTax: true,
            showDateHeader: true,
            showFoldMarks: true
        },
        minimal: {
            logoText: 'Beckhome',
            logoImage: null,
            greeting: 'HALLO',
            introText: '',
            footerText: '',
            colorPrimary: '#000000',
            colorTableBg: '#f9fafb',
            colorTableHeader: '#e5e7eb',
            colorText: '#374151',
            fontLogo: "'Inter', sans-serif",
            fontBody: "'Inter', sans-serif",
            showLogo: true,
            showTax: false,
            showDateHeader: false,
            showFoldMarks: false
        }
    };

    // Beckhome logo on the invoice (same size as BRAND_LOGO_SIZE in invoice-template.js)
    const BRAND_LOGO_URL = '/icons/logo.svg';
    const BRAND_LOGO_CSS = 'width: 58mm; height: 17mm; background-position: left center;';

    // Default template config
    const defaultTemplateConfig = {
        name: 'Mein Template',
        logoText: 'Ferienwohnung Beckhome',
        logoImage: null, // Base64 image
        useBrandLogo: true, // Beckhome-Logo statt Logo-Text, solange kein eigenes Bild hochgeladen ist
        greeting: 'SEHR GEEHRTE/R',
        introText: 'Ich bedanke mich herzlich für die Zusammenarbeit und Ihr entgegengebrachtes Vertrauen. Anbei die Rechnung für das gemeinsame Projekt:',
        footerText: '',
        colorPrimary: '#0f172a',
        colorTableBg: '#f5f1e8',
        colorTableHeader: '#e8e1d0',
        colorText: '#2d2721',
        fontLogo: 'Georgia, serif',
        fontBody: "'Inter', sans-serif",
        showLogo: true,
        showTax: true,
        showDateHeader: true,
        showFoldMarks: false
    };

    async function loadTemplateConfig() {
        try {
            const res = await fetch('/api/branding');
            const data = await res.json();

            let loadedConfig = { ...defaultTemplateConfig };
            if (data.success && data.branding && data.branding.template_config) {
                if (Object.keys(data.branding.template_config).length > 0) {
                    loadedConfig = { ...defaultTemplateConfig, ...data.branding.template_config };
                }
            }

            // Restore from unsaved local session if available
            const localBackup = localStorage.getItem('invoice_template_backup');
            if (localBackup) {
                try {
                    const parsed = JSON.parse(localBackup);
                    if (confirm('Es gibt ungespeicherte Template-Änderungen aus deiner letzten Sitzung. Möchtest du diese wiederherstellen?')) {
                        loadedConfig = { ...defaultTemplateConfig, ...parsed };
                        setTimeout(() => triggerTemplateAutoSave(), 1000);
                    } else {
                        localStorage.removeItem('invoice_template_backup');
                    }
                } catch (e) {
                    localStorage.removeItem('invoice_template_backup');
                }
            }

            currentTemplateConfig = loadedConfig;

            applyTemplateStyles();
            populateTemplateForm();
            updateTemplatePreview();
        } catch (e) {
            console.error('Template config load error:', e);
            currentTemplateConfig = { ...defaultTemplateConfig };
        }
    }

    function applyTemplateStyles() {
        // Remove old style element if exists
        if (templateStyleElement) {
            templateStyleElement.remove();
        }

        // Create new style element with template config
        templateStyleElement = document.createElement('style');
        templateStyleElement.id = 'template-custom-styles';
        templateStyleElement.textContent = `
            /* Template Custom Styles */
            .invoice-page {
                font-family: ${currentTemplateConfig.fontBody || "'Inter', sans-serif"} !important;
                color: ${currentTemplateConfig.colorText || '#2d2721'} !important;
            }

            .inv-sender::before {
                ${currentTemplateConfig.logoImage
                ? `content: ''; background-image: url(${currentTemplateConfig.logoImage}); background-size: contain; background-repeat: no-repeat; width: 150px; height: 60px;`
                : currentTemplateConfig.useBrandLogo !== false
                    ? `content: ''; background-image: url(${BRAND_LOGO_URL}); background-size: contain; background-repeat: no-repeat; ${BRAND_LOGO_CSS}`
                    : `content: '${(currentTemplateConfig.logoText || 'Ferienwohnung Beckhome').replace(/'/g, "\\'")}'; font-family: ${currentTemplateConfig.fontLogo || 'Georgia, serif'};`
            }
                display: ${currentTemplateConfig.showLogo ? 'block' : 'none'} !important;
            }

            .inv-location-date #inv-location {
                display: ${currentTemplateConfig.showDateHeader ? 'block' : 'none'} !important;
            }

            .inv-location-date #inv-r-datum-header {
                display: ${currentTemplateConfig.showDateHeader ? 'block' : 'none'} !important;
            }

            .inv-tax {
                display: ${currentTemplateConfig.showTax ? 'block' : 'none'} !important;
            }

            .inv-title {
                color: ${currentTemplateConfig.colorPrimary || '#0f172a'} !important;
            }

            .inv-table {
                background: ${currentTemplateConfig.colorTableBg || '#f5f1e8'} !important;
            }

            .inv-table thead {
                background: ${currentTemplateConfig.colorTableHeader || '#e8e1d0'} !important;
            }

            .inv-table td {
                background: ${currentTemplateConfig.colorTableBg || '#f5f1e8'} !important;
                color: ${currentTemplateConfig.colorText || '#2d2721'} !important;
            }

            .inv-table th {
                color: ${currentTemplateConfig.colorText || '#2d2721'} !important;
            }

            .inv-payment {
                background: ${currentTemplateConfig.colorTableBg || '#f5f1e8'} !important;
                border-top-color: ${currentTemplateConfig.colorTableHeader || '#e8e1d0'} !important;
            }

            .inv-summary-total {
                color: ${currentTemplateConfig.colorPrimary || '#0f172a'} !important;
            }

            .inv-markers {
                display: ${currentTemplateConfig.showFoldMarks ? 'block' : 'none'} !important;
            }
        `;

        document.head.appendChild(templateStyleElement);
    }

    function populateTemplateForm() {
        $('#tpl-name').value = currentTemplateConfig.name || 'Mein Template';
        $('#tpl-logo-text').value = currentTemplateConfig.logoText || '';
        $('#tpl-greeting').value = currentTemplateConfig.greeting || '';
        $('#tpl-intro').value = currentTemplateConfig.introText || '';
        $('#tpl-footer-text').value = currentTemplateConfig.footerText || '';
        $('#tpl-color-primary').value = currentTemplateConfig.colorPrimary || '#0f172a';
        $('#tpl-color-table-bg').value = currentTemplateConfig.colorTableBg || '#f5f1e8';
        $('#tpl-color-table-header').value = currentTemplateConfig.colorTableHeader || '#e8e1d0';
        $('#tpl-color-text').value = currentTemplateConfig.colorText || '#2d2721';
        $('#tpl-font-logo').value = currentTemplateConfig.fontLogo || 'Georgia, serif';
        $('#tpl-font-body').value = currentTemplateConfig.fontBody || "'Inter', sans-serif";
        $('#tpl-show-logo').checked = currentTemplateConfig.showLogo !== false;
        $('#tpl-brand-logo').checked = currentTemplateConfig.useBrandLogo !== false;
        $('#tpl-show-tax').checked = currentTemplateConfig.showTax !== false;
        $('#tpl-show-date-header').checked = currentTemplateConfig.showDateHeader !== false;
        $('#tpl-show-fold-marks').checked = currentTemplateConfig.showFoldMarks === true;

        // Logo image preview
        const logoPreview = $('#tpl-logo-preview');
        const btnRemoveLogo = $('#btn-tpl-remove-logo');
        if (currentTemplateConfig.logoImage) {
            logoPreview.src = currentTemplateConfig.logoImage;
            logoPreview.style.display = 'block';
            btnRemoveLogo.style.display = 'inline-block';
        } else {
            logoPreview.style.display = 'none';
            btnRemoveLogo.style.display = 'none';
        }
    }

    function updateTemplatePreview() {
        const previewContainer = $('#template-preview-invoice');
        if (!previewContainer) return;

        // Build sample invoice with current template config
        const sampleData = {
            logoText: currentTemplateConfig.logoText || 'Ferienwohnung Beckhome',
            landlordName: $('#v-name')?.value || 'Max Mustermann',
            landlordAddress: $('#v-adresse')?.value || 'Musterstraße 1\n12345 Musterstadt',
            landlordPhone: $('#v-telefon')?.value || '+49 123 456789',
            landlordEmail: $('#v-email')?.value || 'max@example.com',
            landlordTax: $('#v-steuernr')?.value || '12/345/67890',
            invoiceNumber: 'RE-2024-001',
            invoiceDate: '20.02.2026',
            guestName: 'Frau Müller',
            greeting: (currentTemplateConfig.greeting || 'SEHR GEEHRTE/R') + ' MÜLLER,',
            introText: currentTemplateConfig.introText || '',
            items: [
                { description: 'Übernachtung (7 Nächte)', quantity: 7, price: 80.00, total: 560.00 },
                { description: 'Endreinigung', quantity: 1, price: 50.00, total: 50.00 }
            ],
            totalAmount: 610.00,
            footerText: currentTemplateConfig.footerText || ''
        };

        previewContainer.innerHTML = `
            <style>
                .preview-invoice {
                    font-family: ${currentTemplateConfig.fontBody || "'Inter', sans-serif"};
                    color: ${currentTemplateConfig.colorText || '#2d2721'};
                    padding: 15mm 20mm;
                    background: white;
                }
                .preview-header {
                    display: grid;
                    grid-template-columns: 1fr auto;
                    gap: 2rem;
                    margin-bottom: 20mm;
                }
                .preview-logo {
                    ${currentTemplateConfig.logoImage
                ? `background-image: url(${currentTemplateConfig.logoImage}); background-size: contain; background-repeat: no-repeat; width: 150px; height: 60px;`
                : currentTemplateConfig.useBrandLogo !== false
                ? `background-image: url(${BRAND_LOGO_URL}); background-size: contain; background-repeat: no-repeat; ${BRAND_LOGO_CSS}`
                : `font-family: ${currentTemplateConfig.fontLogo || 'Georgia, serif'}; font-size: 18pt; font-style: italic; color: ${currentTemplateConfig.colorPrimary || '#0f172a'};`
            }
                    margin-bottom: 4mm;
                    display: ${currentTemplateConfig.showLogo ? 'block' : 'none'};
                }
                .preview-landlord {
                    font-size: 8pt;
                    color: #64748b;
                    line-height: 1.7;
                }
                .preview-date {
                    text-align: right;
                    font-size: 9pt;
                    display: ${currentTemplateConfig.showDateHeader ? 'block' : 'none'};
                }
                .preview-greeting {
                    font-size: 9pt;
                    font-weight: 600;
                    letter-spacing: 0.05em;
                    margin-bottom: 4mm;
                }
                .preview-intro {
                    font-size: 9pt;
                    line-height: 1.6;
                    margin-bottom: 6mm;
                }
                .preview-title {
                    font-size: 20pt;
                    font-weight: 300;
                    letter-spacing: 2px;
                    text-align: center;
                    margin-bottom: 10mm;
                    color: ${currentTemplateConfig.colorPrimary || '#0f172a'};
                }
                .preview-table {
                    width: 100%;
                    border-collapse: collapse;
                    font-size: 9pt;
                    margin-bottom: 8mm;
                    background: ${currentTemplateConfig.colorTableBg || '#f5f1e8'};
                }
                .preview-table th {
                    background: ${currentTemplateConfig.colorTableHeader || '#e8e1d0'};
                    padding: 3mm 2.5mm;
                    text-align: left;
                    font-size: 8pt;
                    font-weight: 600;
                }
                .preview-table td {
                    padding: 2.5mm;
                }
                .preview-total {
                    text-align: right;
                    font-weight: 700;
                    font-size: 12pt;
                    margin-top: 5mm;
                }
                .preview-footer {
                    margin-top: 10mm;
                    text-align: center;
                    padding: 4mm;
                    background: ${currentTemplateConfig.colorTableBg || '#f5f1e8'};
                    border-top: 1px solid ${currentTemplateConfig.colorTableHeader || '#e8e1d0'};
                    font-size: 8pt;
                }
                .preview-tax {
                    display: ${currentTemplateConfig.showTax ? 'block' : 'none'};
                    font-size: 7pt;
                    margin-top: 1mm;
                    color: #64748b;
                }
            </style>
            <div class="preview-invoice">
                <div class="preview-header">
                    <div>
                        <div class="preview-logo">${currentTemplateConfig.logoImage || currentTemplateConfig.useBrandLogo !== false ? '' : sampleData.logoText}</div>
                        <div class="preview-landlord">
                            <strong>${sampleData.landlordName}</strong><br>
                            ${sampleData.landlordAddress.replace(/\n/g, '<br>')}<br>
                            ${sampleData.landlordPhone}<br>
                            ${sampleData.landlordEmail}
                            <div class="preview-tax">${sampleData.landlordTax}</div>
                        </div>
                    </div>
                    <div class="preview-date">
                        ${sampleData.invoiceDate}
                    </div>
                </div>

                <div class="preview-greeting">${sampleData.greeting}</div>
                ${sampleData.introText ? `<div class="preview-intro">${sampleData.introText}</div>` : ''}

                <div class="preview-title">RECHNUNG</div>

                <table class="preview-table">
                    <thead>
                        <tr>
                            <th>Beschreibung</th>
                            <th style="text-align: center;">Anzahl</th>
                            <th style="text-align: right;">Preis</th>
                            <th style="text-align: right;">Gesamt</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${sampleData.items.map(item => `
                            <tr>
                                <td>${item.description}</td>
                                <td style="text-align: center;">${item.quantity}</td>
                                <td style="text-align: right;">${item.price.toFixed(2)} €</td>
                                <td style="text-align: right;">${item.total.toFixed(2)} €</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>

                <div class="preview-total">
                    Gesamtbetrag: ${sampleData.totalAmount.toFixed(2)} €
                </div>

                ${sampleData.footerText ? `<div class="preview-footer">${sampleData.footerText}</div>` : ''}
            </div>
        `;
    }

    // Auto-Save Logic for Template
    let templateSaveTimeout = null;
    function triggerTemplateAutoSave() {
        // Save locally immediately to prevent data loss on reload
        localStorage.setItem('invoice_template_backup', JSON.stringify(currentTemplateConfig));

        // Debounce server save (auto-save to DB after 2 seconds of inactivity)
        if (templateSaveTimeout) clearTimeout(templateSaveTimeout);
        templateSaveTimeout = setTimeout(async () => {
            try {
                const btn = $('#btn-save-template');
                if (btn) btn.textContent = 'Speichert...';

                const res = await fetch('/api/branding/template', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ template_config: currentTemplateConfig })
                });
                const data = await res.json();

                if (data.success) {
                    localStorage.removeItem('invoice_template_backup');
                }
            } catch (e) {
                console.error('Auto-save error:', e);
            } finally {
                const btn = $('#btn-save-template');
                if (btn) btn.textContent = 'Template speichern';
            }
        }, 2000);
    }

    // Live preview update on input
    const templateInputs = [
        '#tpl-name', '#tpl-logo-text', '#tpl-greeting', '#tpl-intro', '#tpl-footer-text',
        '#tpl-color-primary', '#tpl-color-table-bg', '#tpl-color-table-header', '#tpl-color-text',
        '#tpl-font-logo', '#tpl-font-body',
        '#tpl-show-logo', '#tpl-brand-logo', '#tpl-show-tax', '#tpl-show-date-header', '#tpl-show-fold-marks'
    ];

    templateInputs.forEach(selector => {
        const el = $(selector);
        if (el) {
            el.addEventListener('input', () => {
                // Update config from form
                currentTemplateConfig.name = $('#tpl-name').value;
                currentTemplateConfig.logoText = $('#tpl-logo-text').value;
                currentTemplateConfig.greeting = $('#tpl-greeting').value;
                currentTemplateConfig.introText = $('#tpl-intro').value;
                currentTemplateConfig.footerText = $('#tpl-footer-text').value;
                currentTemplateConfig.colorPrimary = $('#tpl-color-primary').value;
                currentTemplateConfig.colorTableBg = $('#tpl-color-table-bg').value;
                currentTemplateConfig.colorTableHeader = $('#tpl-color-table-header').value;
                currentTemplateConfig.colorText = $('#tpl-color-text').value;
                currentTemplateConfig.fontLogo = $('#tpl-font-logo').value;
                currentTemplateConfig.fontBody = $('#tpl-font-body').value;
                currentTemplateConfig.showLogo = $('#tpl-show-logo').checked;
                currentTemplateConfig.useBrandLogo = $('#tpl-brand-logo').checked;
                currentTemplateConfig.showTax = $('#tpl-show-tax').checked;
                currentTemplateConfig.showDateHeader = $('#tpl-show-date-header').checked;
                currentTemplateConfig.showFoldMarks = $('#tpl-show-fold-marks').checked;
                // Note: logoImage is handled separately in file upload handler

                applyTemplateStyles();
                updateTemplatePreview();
                triggerTemplateAutoSave();
            });
        }
    });

    // Save template
    const btnSaveTemplate = $('#btn-save-template');
    if (btnSaveTemplate) {
        btnSaveTemplate.addEventListener('click', async () => {
            try {
                btnSaveTemplate.disabled = true;
                btnSaveTemplate.textContent = 'Speichern...';

                const res = await fetch('/api/branding/template', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ template_config: currentTemplateConfig })
                });
                const data = await res.json();
                if (data.success) {
                    localStorage.removeItem('invoice_template_backup');
                    showToast('Template gespeichert! ✓', 'success');
                    // Apply to main invoice preview as well
                    applyTemplateStyles();
                    if (typeof updatePreview === 'function') {
                        updatePreview();
                    }
                } else {
                    showToast('Fehler beim Speichern', 'error');
                }
            } catch (e) {
                console.error('Template save error:', e);
                showToast('Fehler beim Speichern', 'error');
            } finally {
                btnSaveTemplate.disabled = false;
                btnSaveTemplate.textContent = 'Template speichern';
            }
        });
    }

    // Reset template
    const btnResetTemplate = $('#btn-reset-template');
    if (btnResetTemplate) {
        btnResetTemplate.addEventListener('click', () => {
            if (confirm('Template auf Standardwerte zurücksetzen?')) {
                currentTemplateConfig = { ...defaultTemplateConfig };
                populateTemplateForm();
                applyTemplateStyles();
                updateTemplatePreview();
                triggerTemplateAutoSave();
            }
        });
    }

    // Template Preset Selector
    const tplPresetSelect = $('#tpl-preset-select');
    if (tplPresetSelect) {
        tplPresetSelect.addEventListener('change', (e) => {
            const presetName = e.target.value;
            if (presetName === 'custom') return;

            if (templatePresets[presetName]) {
                if (confirm(`Template "${presetName}" laden? Aktuelle Änderungen gehen verloren.`)) {
                    currentTemplateConfig = { ...templatePresets[presetName] };
                    populateTemplateForm();
                    applyTemplateStyles();
                    updateTemplatePreview();
                    triggerTemplateAutoSave();
                    tplPresetSelect.value = 'custom'; // Switch back to custom after loading
                }
            }
        });
    }

    // Zoom Controls
    const btnZoomIn = $('#btn-zoom-in');
    const btnZoomOut = $('#btn-zoom-out');
    const zoomLevelDisplay = $('#zoom-level');
    const previewInvoice = $('#template-preview-invoice');

    function updateZoom() {
        if (previewInvoice) {
            previewInvoice.style.transform = `scale(${previewZoom})`;
        }
        if (zoomLevelDisplay) {
            zoomLevelDisplay.textContent = `${Math.round(previewZoom * 100)}%`;
        }
    }

    if (btnZoomIn) {
        btnZoomIn.addEventListener('click', () => {
            if (previewZoom < 1.5) {
                previewZoom += 0.1;
                updateZoom();
            }
        });
    }

    if (btnZoomOut) {
        btnZoomOut.addEventListener('click', () => {
            if (previewZoom > 0.3) {
                previewZoom -= 0.1;
                updateZoom();
            }
        });
    }

    // Logo upload handlers
    const btnTplUploadLogo = $('#btn-tpl-upload-logo');
    const tplLogoFileInput = $('#tpl-logo-file-input');
    const btnTplRemoveLogo = $('#btn-tpl-remove-logo');
    const tplLogoPreview = $('#tpl-logo-preview');

    if (btnTplUploadLogo && tplLogoFileInput) {
        btnTplUploadLogo.addEventListener('click', () => {
            tplLogoFileInput.click();
        });

        tplLogoFileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            // Validate file type
            if (!file.type.startsWith('image/')) {
                showToast('Bitte wähle eine Bilddatei', 'error');
                return;
            }

            // Validate file size (max 2MB)
            if (file.size > 2 * 1024 * 1024) {
                showToast('Bild ist zu groß (max 2MB)', 'error');
                return;
            }

            const reader = new FileReader();
            reader.onload = (event) => {
                const base64 = event.target.result;
                currentTemplateConfig.logoImage = base64;

                // Update preview
                tplLogoPreview.src = base64;
                tplLogoPreview.style.display = 'block';
                btnTplRemoveLogo.style.display = 'inline-block';

                applyTemplateStyles();
                updateTemplatePreview();
                triggerTemplateAutoSave();
            };
            reader.readAsDataURL(file);
        });
    }

    if (btnTplRemoveLogo) {
        btnTplRemoveLogo.addEventListener('click', () => {
            currentTemplateConfig.logoImage = null;
            tplLogoPreview.style.display = 'none';
            btnTplRemoveLogo.style.display = 'none';
            tplLogoFileInput.value = '';

            applyTemplateStyles();
            updateTemplatePreview();
            triggerTemplateAutoSave();
        });
    }

    // =======================
    // WELCOME SCREEN (Google TV Kiosk)
    // =======================
    const viewWelcome = $('#view-welcome');
    
    function showWelcomeScreen(guestName) {
        console.log('showWelcomeScreen called with:', guestName);

        // Get fresh reference to welcome view (in case DOM wasn't ready before)
        const welcomeView = document.querySelector('#view-welcome');

        // Hide all other views
        const viewDash = document.querySelector('#view-dashboard');
        const viewInv = document.querySelector('#view-invoice-form');
        const viewExp = document.querySelector('#view-expenses');
        const wrapper = document.querySelector('#app-wrapper');
        const login = document.querySelector('#login-screen');

        if (viewDash) viewDash.style.display = 'none';
        if (viewInv) viewInv.style.display = 'none';
        if (viewExp) viewExp.style.display = 'none';
        if (wrapper) wrapper.style.display = 'none';
        if (login) login.style.display = 'none';

        // Show welcome screen
        if (welcomeView) {
            console.log('Welcome view found, showing it');
            welcomeView.style.display = 'block';

            // Debug: Check computed styles
            setTimeout(() => {
                const computedStyle = window.getComputedStyle(welcomeView);
                console.log('Welcome view display:', computedStyle.display);
                console.log('Welcome view visibility:', computedStyle.visibility);
                console.log('Welcome view z-index:', computedStyle.zIndex);
                console.log('Welcome view position:', computedStyle.position);
            }, 100);

            // Set guest name
            const guestNameEl = document.querySelector('#welcome-guest-name');
            if (guestNameEl && guestName) {
                guestNameEl.textContent = guestName;
                console.log('Guest name set to:', guestName);
            }

            // Update time and date
            updateWelcomeTime();
            setInterval(updateWelcomeTime, 1000);

            // Load settings for WLAN, phone, etc.
            loadWelcomeSettings();
        } else {
            console.error('Welcome view not found! Element #view-welcome does not exist.');
        }
    }
    
    function updateWelcomeTime() {
        const now = new Date();
        const timeEl = $('#welcome-time');
        const dateEl = $('#welcome-date');
        
        if (timeEl) {
            timeEl.textContent = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
        }
        
        if (dateEl) {
            const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
            dateEl.textContent = now.toLocaleDateString('de-DE', options);
        }
    }
    
    async function loadWelcomeSettings() {
        try {
            // Check URL parameters first (from Android app)
            const urlParams = new URLSearchParams(window.location.search);

            // WLAN Info
            const wifiName = urlParams.get('wifi');
            const wifiPass = urlParams.get('wifi_pass');
            if (wifiName && wifiName.trim()) {
                const wifiNameEl = $('#welcome-wifi-name');
                if (wifiNameEl) wifiNameEl.textContent = decodeURIComponent(wifiName);
            }
            if (wifiPass && wifiPass.trim()) {
                const wifiPassEl = $('#welcome-wifi-pass');
                if (wifiPassEl) wifiPassEl.textContent = 'Passwort: ' + decodeURIComponent(wifiPass);
            }

            // Check-In/Out Times
            const checkinTime = urlParams.get('checkin');
            const checkoutTime = urlParams.get('checkout');
            if (checkinTime && checkinTime.trim()) {
                const checkinEl = $('#welcome-checkin');
                if (checkinEl) checkinEl.textContent = decodeURIComponent(checkinTime);
            }
            if (checkoutTime && checkoutTime.trim()) {
                const checkoutEl = $('#welcome-checkout');
                if (checkoutEl) checkoutEl.textContent = decodeURIComponent(checkoutTime);
            }

            // Phone
            const phone = urlParams.get('phone');
            if (phone && phone.trim()) {
                const phoneEl = $('#welcome-phone');
                if (phoneEl) phoneEl.textContent = decodeURIComponent(phone);
            }

            // If no URL params, load from server (fallback)
            if (!phone || !wifiName) {
                // Load vermieter data for phone and logo
                const res = await fetch('/api/settings');
                const data = await res.json();

                if (data.success && data.settings) {
                    const vermieter = data.settings.vermieter || {};

                    // Set phone (only if not in URL)
                    if (!phone) {
                        const phoneEl = $('#welcome-phone');
                        if (phoneEl && vermieter.telefon) {
                            phoneEl.textContent = vermieter.telefon;
                        }
                    }

                    // Set logo text
                    const logoEl = $('#welcome-logo');
                    if (logoEl && vermieter.name) {
                        logoEl.textContent = vermieter.name;
                    }
                }
            }

            // Load branding for logo
            const brandingRes = await fetch('/api/branding');
            const brandingData = await brandingRes.json();

            if (brandingData.success && brandingData.branding) {
                const logoEl = $('#welcome-logo');
                if (logoEl && brandingData.branding.template_config?.logoText) {
                    logoEl.textContent = brandingData.branding.template_config.logoText;
                }
            }
        } catch (e) {
            console.error('Load welcome settings error:', e);
        }
    }
    
    // App launch buttons
    const btnLaunchWaipu = $('#btn-launch-waipu');
    const btnLaunchNetflix = $('#btn-launch-netflix');
    const btnLaunchYoutube = $('#btn-launch-youtube');
    const btnLaunchPrime = $('#btn-launch-prime');
    
    if (btnLaunchWaipu) {
        btnLaunchWaipu.addEventListener('click', () => {
            // On Android TV, this will try to launch the app
            window.location.href = 'intent://de.exaring.waiputv#Intent;scheme=app;package=de.exaring.waiputv;end';
        });
    }
    
    if (btnLaunchNetflix) {
        btnLaunchNetflix.addEventListener('click', () => {
            window.location.href = 'intent://com.netflix.mediaclient#Intent;scheme=app;package=com.netflix.mediaclient;end';
        });
    }
    
    if (btnLaunchYoutube) {
        btnLaunchYoutube.addEventListener('click', () => {
            window.location.href = 'intent://com.google.android.youtube.tv#Intent;scheme=app;package=com.google.android.youtube.tv;end';
        });
    }
    
    if (btnLaunchPrime) {
        btnLaunchPrime.addEventListener('click', () => {
            window.location.href = 'intent://com.amazon.avod.thirdpartyclient#Intent;scheme=app;package=com.amazon.avod.thirdpartyclient;end';
        });
    }
    
    // Check URL for welcome screen parameter
    const urlParams = new URLSearchParams(window.location.search);
    const welcomeGuest = urlParams.get('welcome');

    if (welcomeGuest) {
        // Show welcome screen with guest name
        showWelcomeScreen(decodeURIComponent(welcomeGuest));
    }

    // =======================
    // ESTATE MANAGEMENT FUNCTIONS
    // =======================

    // Estate Tabs
    $$('.estate-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            const tabName = tab.dataset.tab;
            $$('.estate-tab').forEach(t => t.classList.remove('active'));
            $$('.estate-tab-content').forEach(c => c.style.display = 'none');
            tab.classList.add('active');
            $(`#estate-tab-${tabName}`).style.display = 'block';
        });
    });

    // Mileage Form
    $('#form-mileage')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target;
        const editId = form.dataset.editId;

        const data = {
            date: $('#mileage-date').value,
            from_location: $('#mileage-from').value,
            to_location: $('#mileage-to').value,
            purpose: $('#mileage-purpose').value,
            distance_km: parseFloat($('#mileage-distance').value),
            rate_per_km: parseFloat($('#mileage-rate').value) || 0.30,
            notes: $('#mileage-notes').value
        };

        try {
            const url = editId ? `/api/estate/mileage/${editId}` : '/api/estate/mileage';
            const method = editId ? 'PUT' : 'POST';

            const res = await fetch(url, {
                method: method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            const result = await res.json();
            if (result.success) {
                showToast(editId ? 'Fahrtkosten aktualisiert' : 'Fahrtkosten gespeichert', 'success');
                form.reset();
                delete form.dataset.editId;
                const submitBtn = form.querySelector('button[type="submit"]');
                submitBtn.innerHTML = `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg> Fahrtkosten speichern`;
                loadEstateMileage();
                loadEstateStats();
            } else {
                showToast(result.error || 'Fehler beim Speichern', 'error');
            }
        } catch (err) {
            showToast('Server-Fehler', 'error');
        }
    });

    // Estate Expense Form
    $('#form-estate-expense')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target;
        const editId = form.dataset.editId;

        // Handle file upload if present
        const fileInput = $('#expense-file');
        let filePath = null;
        if (fileInput && fileInput.files.length > 0) {
            filePath = await uploadEstateFile(fileInput);
        }

        const data = {
            date: $('#expense-date').value,
            category: $('#expense-category').value,
            description: $('#expense-description').value,
            amount: parseFloat($('#expense-amount').value),
            notes: $('#expense-notes').value,
            receipt_file: filePath
        };
        try {
            const url = editId ? `/api/estate/expenses/${editId}` : '/api/estate/expenses';
            const method = editId ? 'PUT' : 'POST';

            const res = await fetch(url, {
                method: method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            const result = await res.json();
            if (result.success) {
                showToast(editId ? 'Aufwendung aktualisiert' : 'Aufwendung gespeichert', 'success');
                form.reset();
                delete form.dataset.editId;
                const submitBtn = form.querySelector('button[type="submit"]');
                submitBtn.innerHTML = `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg> Aufwendung speichern`;
                loadEstateExpenses();
                loadEstateStats();
            } else {
                showToast(result.error || 'Fehler beim Speichern', 'error');
            }
        } catch (err) {
            showToast('Server-Fehler', 'error');
        }
    });

    // Estate Invoice Form
    $('#form-estate-invoice')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target;
        const editId = form.dataset.editId;

        // Handle file upload if present
        const fileInput = $('#invoice-file');
        let filePath = null;
        if (fileInput && fileInput.files.length > 0) {
            filePath = await uploadEstateFile(fileInput);
        }

        const data = {
            date: $('#invoice-date').value,
            vendor: $('#invoice-vendor').value,
            invoice_number: $('#invoice-number').value,
            description: $('#invoice-description').value,
            amount: parseFloat($('#invoice-amount').value),
            notes: $('#invoice-notes').value,
            file_path: filePath
        };
        try {
            const url = editId ? `/api/estate/invoices/${editId}` : '/api/estate/invoices';
            const method = editId ? 'PUT' : 'POST';

            const res = await fetch(url, {
                method: method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            const result = await res.json();
            if (result.success) {
                showToast(editId ? 'Rechnung aktualisiert' : 'Rechnung gespeichert', 'success');
                form.reset();
                delete form.dataset.editId;
                const submitBtn = form.querySelector('button[type="submit"]');
                submitBtn.innerHTML = `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg> Rechnung speichern`;
                loadEstateInvoices();
                loadEstateStats();
            } else {
                showToast(result.error || 'Fehler beim Speichern', 'error');
            }
        } catch (err) {
            showToast('Server-Fehler', 'error');
        }
    });

    // PDF Report Generation
    $('#btn-estate-report')?.addEventListener('click', async () => {
        try {
            const res = await fetch('/api/estate/generate-report', { method: 'POST' });
            if (!res.ok) throw new Error('PDF-Generierung fehlgeschlagen');
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Erbverwaltung-Abrechnung-${new Date().toISOString().split('T')[0]}.pdf`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);
            showToast('PDF-Abrechnung erfolgreich erstellt', 'success');
        } catch (err) {
            showToast('Fehler bei PDF-Generierung: ' + err.message, 'error');
        }
    });

    // Load Functions
    async function loadEstateData() {
        await Promise.all([
            loadEstateMileage(),
            loadEstateExpenses(),
            loadEstateInvoices(),
            loadEstateStats()
        ]);
    }

    async function loadEstateMileage() {
        try {
            const res = await fetch('/api/estate/mileage');
            const data = await res.json();
            if (data.success) {
                renderEstateMileage(data.mileage);
            }
        } catch (err) {
            console.error('Load mileage error:', err);
        }
    }

    function renderEstateMileage(mileage) {
        const list = $('#mileage-list');
        list.innerHTML = '';
        if (mileage.length === 0) {
            list.innerHTML = '<tr><td colspan="6" class="text-center text-muted">Keine Fahrtkostenabrechnung vorhanden</td></tr>';
            return;
        }
        mileage.forEach(m => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${formatDate(m.date)}</td>
                <td>${escapeHtml(m.from_location)} → ${escapeHtml(m.to_location)}</td>
                <td>${escapeHtml(m.purpose)}</td>
                <td class="text-right">${m.distance_km.toFixed(1)} km</td>
                <td class="text-right">${formatCurrency(m.total_amount)}</td>
                <td class="text-right">
                    <button class="btn btn-ghost btn-icon btn-edit-mileage" data-id="${m.id}" title="Bearbeiten">
                        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                    </button>
                    <button class="btn btn-ghost btn-icon btn-danger btn-delete-mileage" data-id="${m.id}" title="Löschen">
                        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                    </button>
                </td>
            `;
            list.appendChild(tr);
        });

        $$('.btn-edit-mileage').forEach(btn => {
            btn.addEventListener('click', () => {
                const m = mileage.find(item => item.id === parseInt(btn.dataset.id));
                if (m) editEstateMileage(m);
            });
        });

        $$('.btn-delete-mileage').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!confirm('Fahrtkosten wirklich löschen?')) return;
                try {
                    const res = await fetch(`/api/estate/mileage/${btn.dataset.id}`, { method: 'DELETE' });
                    const result = await res.json();
                    if (result.success) {
                        showToast('Fahrtkosten gelöscht', 'success');
                        loadEstateMileage();
                        loadEstateStats();
                    }
                } catch (err) {
                    showToast('Fehler beim Löschen', 'error');
                }
            });
        });
    }

    function editEstateMileage(m) {
        $('#mileage-date').value = m.date;
        $('#mileage-from').value = m.from_location;
        $('#mileage-to').value = m.to_location;
        $('#mileage-purpose').value = m.purpose;
        $('#mileage-distance').value = m.distance_km;
        $('#mileage-rate').value = m.rate_per_km;
        $('#mileage-notes').value = m.notes || '';

        const form = $('#form-mileage');
        form.dataset.editId = m.id;

        const submitBtn = form.querySelector('button[type="submit"]');
        submitBtn.innerHTML = `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg> Aktualisieren`;

        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function loadEstateExpenses() {
        try {
            const res = await fetch('/api/estate/expenses');
            const data = await res.json();
            if (data.success) {
                renderEstateExpenses(data.expenses);
            }
        } catch (err) {
            console.error('Load estate expenses error:', err);
        }
    }

    function renderEstateExpenses(expenses) {
        const list = $('#estate-expenses-list');
        list.innerHTML = '';
        if (expenses.length === 0) {
            list.innerHTML = '<tr><td colspan="5" class="text-center text-muted">Keine Aufwendungen vorhanden</td></tr>';
            return;
        }
        expenses.forEach(e => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${formatDate(e.date)}</td>
                <td><span class="category-badge">${escapeHtml(e.category)}</span></td>
                <td>${escapeHtml(e.description)}</td>
                <td class="text-right">${formatCurrency(e.amount)}</td>
                <td class="text-right">
                    <button class="btn btn-ghost btn-icon btn-edit-estate-expense" data-id="${e.id}" title="Bearbeiten">
                        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                    </button>
                    <button class="btn btn-ghost btn-icon btn-danger btn-delete-estate-expense" data-id="${e.id}" title="Löschen">
                        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                    </button>
                </td>
            `;
            list.appendChild(tr);
        });

        $$('.btn-edit-estate-expense').forEach(btn => {
            btn.addEventListener('click', () => {
                const expense = expenses.find(item => item.id === parseInt(btn.dataset.id));
                if (expense) editEstateExpense(expense);
            });
        });

        $$('.btn-delete-estate-expense').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!confirm('Aufwendung wirklich löschen?')) return;
                try {
                    const res = await fetch(`/api/estate/expenses/${btn.dataset.id}`, { method: 'DELETE' });
                    const result = await res.json();
                    if (result.success) {
                        showToast('Aufwendung gelöscht', 'success');
                        loadEstateExpenses();
                        loadEstateStats();
                    }
                } catch (err) {
                    showToast('Fehler beim Löschen', 'error');
                }
            });
        });
    }

    function editEstateExpense(e) {
        $('#expense-date').value = e.date;
        $('#expense-category').value = e.category;
        $('#expense-description').value = e.description;
        $('#expense-amount').value = e.amount;
        $('#expense-notes').value = e.notes || '';

        const form = $('#form-estate-expense');
        form.dataset.editId = e.id;

        const submitBtn = form.querySelector('button[type="submit"]');
        submitBtn.innerHTML = `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg> Aktualisieren`;

        // Switch to expenses tab
        $$('.estate-tab').forEach(t => t.classList.remove('active'));
        $$('.estate-tab-content').forEach(c => c.style.display = 'none');
        document.querySelector('.estate-tab[data-tab="expenses"]').classList.add('active');
        $('#estate-tab-expenses').style.display = 'block';

        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function loadEstateInvoices() {
        try {
            const res = await fetch('/api/estate/invoices');
            const data = await res.json();
            if (data.success) {
                renderEstateInvoices(data.invoices);
            }
        } catch (err) {
            console.error('Load estate invoices error:', err);
        }
    }

    function renderEstateInvoices(invoices) {
        const list = $('#estate-invoices-list');
        list.innerHTML = '';
        if (invoices.length === 0) {
            list.innerHTML = '<tr><td colspan="6" class="text-center text-muted">Keine Rechnungen vorhanden</td></tr>';
            return;
        }
        invoices.forEach(inv => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${formatDate(inv.date)}</td>
                <td>${escapeHtml(inv.vendor)}</td>
                <td>${escapeHtml(inv.invoice_number || '—')}</td>
                <td>${escapeHtml(inv.description)}</td>
                <td class="text-right">${formatCurrency(inv.amount)}</td>
                <td class="text-right">
                    <button class="btn btn-ghost btn-icon btn-edit-estate-invoice" data-id="${inv.id}" title="Bearbeiten">
                        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                    </button>
                    <button class="btn btn-ghost btn-icon btn-danger btn-delete-estate-invoice" data-id="${inv.id}" title="Löschen">
                        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                    </button>
                </td>
            `;
            list.appendChild(tr);
        });

        $$('.btn-edit-estate-invoice').forEach(btn => {
            btn.addEventListener('click', () => {
                const invoice = invoices.find(item => item.id === parseInt(btn.dataset.id));
                if (invoice) editEstateInvoice(invoice);
            });
        });

        $$('.btn-delete-estate-invoice').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!confirm('Rechnung wirklich löschen?')) return;
                try {
                    const res = await fetch(`/api/estate/invoices/${btn.dataset.id}`, { method: 'DELETE' });
                    const result = await res.json();
                    if (result.success) {
                        showToast('Rechnung gelöscht', 'success');
                        loadEstateInvoices();
                        loadEstateStats();
                    }
                } catch (err) {
                    showToast('Fehler beim Löschen', 'error');
                }
            });
        });
    }

    function editEstateInvoice(inv) {
        $('#invoice-date').value = inv.date;
        $('#invoice-vendor').value = inv.vendor;
        $('#invoice-number').value = inv.invoice_number || '';
        $('#invoice-description').value = inv.description;
        $('#invoice-amount').value = inv.amount;
        $('#invoice-notes').value = inv.notes || '';

        const form = $('#form-estate-invoice');
        form.dataset.editId = inv.id;

        const submitBtn = form.querySelector('button[type="submit"]');
        submitBtn.innerHTML = `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg> Aktualisieren`;

        // Switch to invoices tab
        $$('.estate-tab').forEach(t => t.classList.remove('active'));
        $$('.estate-tab-content').forEach(c => c.style.display = 'none');
        document.querySelector('.estate-tab[data-tab="invoices"]').classList.add('active');
        $('#estate-tab-invoices').style.display = 'block';

        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function loadEstateStats() {
        try {
            const res = await fetch('/api/estate/stats');
            const data = await res.json();
            if (data.success) {
                $('#stat-mileage').textContent = formatCurrency(data.stats.totals.mileage);
                $('#stat-expenses').textContent = formatCurrency(data.stats.totals.expenses);
                $('#stat-invoices').textContent = formatCurrency(data.stats.totals.invoices);
                $('#stat-total').textContent = formatCurrency(data.stats.totals.grand_total);
            }
        } catch (err) {
            console.error('Load estate stats error:', err);
        }
    }

    // File Upload Handler
    async function uploadEstateFile(fileInput) {
        const file = fileInput.files[0];
        if (!file) return null;

        const formData = new FormData();
        formData.append('file', file);

        try {
            const res = await fetch('/api/estate/upload', {
                method: 'POST',
                body: formData
            });
            const result = await res.json();
            if (result.success) {
                showToast('Datei hochgeladen: ' + result.filename, 'success');
                return result.filePath;
            } else {
                showToast('Upload fehlgeschlagen', 'error');
                return null;
            }
        } catch (err) {
            showToast('Upload-Fehler', 'error');
            return null;
        }
    }

    // Paperless Sync Handler (the button had an inline onclick, which the Content-Security-Policy blocks)
    if ($('#btn-paperless-sync')) $('#btn-paperless-sync').addEventListener('click', () => syncPaperlessEstateInvoices());
    async function syncPaperlessEstateInvoices() {
        try {
            showToast('Synchronisierung gestartet...', 'info');
            const res = await fetch('/api/estate/paperless-sync', { method: 'POST' });
            const result = await res.json();
            if (result.success) {
                showToast(result.message, 'success');
                loadEstateInvoices();
                loadEstateStats();
            } else {
                showToast(result.error || 'Sync fehlgeschlagen', 'error');
            }
        } catch (err) {
            showToast('Sync-Fehler: ' + err.message, 'error');
        }
    }
    // =======================
    // Nachrichten: WhatsApp & SMS mit Gästen (guest-chat.js)
    // =======================
    const chat = { convs: [], current: null, thread: null, query: '', status: null, sending: false };
    const viewChat = $('#view-chat');
    const navChat = $('#nav-chat');
    const chatTime = s => s ? new Date(String(s).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z')) : null;
    const chatPhone = p => p ? '+' + p : '';
    const chatChannel = c => c === 'sms' ? 'SMS' : c === 'mail' ? 'E-Mail' : 'WhatsApp';
    const chatWho = c => c.name || chatPhone(c.phone) || c.email || 'Unbekannt';

    function chatWhen(s, long) {
        const d = chatTime(s);
        if (!d || isNaN(d)) return '';
        const now = new Date();
        const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
        if (d.toDateString() === now.toDateString()) return time;
        const y = new Date(now); y.setDate(now.getDate() - 1);
        if (d.toDateString() === y.toDateString()) return long ? `Gestern ${time}` : 'Gestern';
        const date = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', ...(d.getFullYear() !== now.getFullYear() ? { year: '2-digit' } : {}) });
        return long ? `${date} ${time}` : date;
    }

    function chatBookingLabel(b) {
        if (!b) return '';
        return `${fmtDE(b.checkin)}–${fmtDE(b.checkout)}${b.source ? ` · ${b.source}` : ''}`;
    }

    async function refreshChatBadge() {
        try {
            const d = await apiJson('/api/chat/unread');
            const badge = $('#chat-badge');
            if (!badge || !d.success) return;
            badge.textContent = d.unread;
            badge.hidden = !d.unread;
        } catch (e) { /* badge stays */ }
    }
    setInterval(() => { if (!document.hidden && appWrapper.classList.contains('authenticated') && currentView !== 'chat') refreshChatBadge(); }, 30000);

    const loadChatQuiet = () => loadChat(true);
    async function loadChat(quiet) {
        try {
            const [d, st] = await Promise.all([apiJson('/api/chat/conversations'), apiJson('/api/chat/status')]);
            if (!d.success) return;
            chat.convs = d.conversations;
            chat.status = st.success ? st : null;
            const badge = $('#chat-badge');
            if (badge) { badge.textContent = d.unread; badge.hidden = !d.unread; }
            renderChatStatus();
            renderChatList();
            if (chat.current) loadChatThread(chat.current, true);
        } catch (e) { if (!quiet) showToast('Nachrichten konnten nicht geladen werden', 'error'); }
    }

    function renderChatStatus() {
        const el = $('#chat-status');
        if (!el) return;
        const st = chat.status;
        if (!st) { el.innerHTML = ''; return; }
        el.innerHTML = `<span class="chat-dot ${st.whatsapp ? 'on' : 'off'}"></span>WhatsApp ${st.whatsapp ? 'verbunden' : 'getrennt'}`
            + `<span class="chat-dot ${st.sms ? 'on' : 'off'}"></span>SMS ${st.sms ? 'bereit' : 'aus'}`
            + (st.mail ? `<span class="chat-dot ${st.mail.out ? (st.mail.error ? 'warn' : 'on') : 'off'}" title="${escapeHtml(st.mail.error || '')}"></span>E-Mail ${st.mail.out ? (st.mail.in ? (st.mail.error ? 'Postfach-Fehler' : 'bereit') : 'nur senden') : 'aus'}` : '');
    }

    function renderChatList() {
        const el = $('#chat-convs');
        if (!el) return;
        const q = chat.query.toLowerCase();
        const list = chat.convs.filter(c => !q || [c.name, c.phone, c.email, c.lastBody, c.booking && c.booking.code].some(v => v && String(v).toLowerCase().includes(q)));
        if (!list.length) {
            el.innerHTML = `<p class="chat-none">${chat.convs.length ? 'Nichts gefunden.' : 'Noch keine Nachrichten. Sobald ein Gast schreibt, erscheint die Unterhaltung hier.'}</p>`;
            return;
        }
        el.innerHTML = list.map(c => `
            <button type="button" class="chat-conv${c.conv === chat.current ? ' active' : ''}${c.unread ? ' unread' : ''}" data-conv="${escapeHtml(c.conv)}">
                <span class="chat-avatar">${escapeHtml((c.name || '#').trim().charAt(0).toUpperCase())}</span>
                <span class="chat-conv-main">
                    <span class="chat-conv-top"><strong>${escapeHtml(chatWho(c))}</strong><time>${chatWhen(c.lastAt)}</time></span>
                    <span class="chat-conv-sub">${c.booking ? `<span class="chat-tag">${escapeHtml(chatBookingLabel(c.booking))}</span>` : ''}${c.lastChannel === 'sms' ? '<span class="chat-tag sms">SMS</span>' : c.lastChannel === 'mail' || (!c.phone && c.email) ? '<span class="chat-tag mail">E-Mail</span>' : ''}</span>
                    <span class="chat-conv-last">${c.lastDir === 'out' ? 'Du: ' : ''}${escapeHtml(String(c.lastBody || '').slice(0, 90))}</span>
                </span>
                ${c.unread ? `<i class="chat-unread">${c.unread}</i>` : ''}
            </button>`).join('');
    }

    async function loadChatThread(conv, quiet) {
        try {
            const d = await apiJson(`/api/chat/thread/${encodeURIComponent(conv)}`);
            if (chat.current !== conv) return; // another conversation was opened meanwhile
            if (!d.success) { if (!quiet) showToast(d.error || 'Unterhaltung nicht gefunden', 'error'); return; }
            const same = chat.thread && chat.thread.conv === conv;
            const changed = !same || chat.thread.messages.length !== d.thread.messages.length ||
                JSON.stringify(chat.thread.booking) !== JSON.stringify(d.thread.booking) ||
                chat.thread.messages.some((m, i) => m.status !== d.thread.messages[i].status);
            chat.current = conv;
            if (same && chat.thread.whatsapp && d.thread.whatsapp === 'unknown') d.thread.whatsapp = chat.thread.whatsapp;
            chat.thread = d.thread;
            if (changed) renderChatThread(!same);
            if (!same && d.thread.whatsapp !== 'yes' && d.thread.whatsapp !== 'none') checkChatWhatsApp(conv);
            const c = chat.convs.find(x => x.conv === conv);
            if (c && c.unread) { c.unread = 0; renderChatList(); refreshChatBadge(); }
        } catch (e) { if (!quiet) showToast('Unterhaltung konnte nicht geladen werden', 'error'); }
    }

    // Before writing by WhatsApp: does this number exist on WhatsApp? Without it the message goes by SMS.
    async function checkChatWhatsApp(conv, force) {
        if (chat.thread && chat.thread.conv === conv) { chat.thread.whatsapp = 'checking'; renderChatWaHint(); }
        const d = await apiJson(`/api/chat/thread/${encodeURIComponent(conv)}/whatsapp${force ? '?force=1' : ''}`).catch(() => null);
        if (!chat.thread || chat.thread.conv !== conv) return;
        chat.thread.whatsapp = d && d.success ? d.whatsapp : 'unknown';
        chat.thread.waConnected = d ? d.connected : false;
        const sel = $('#chat-channel');
        if (sel && chat.thread.whatsapp === 'no' && sel.value === 'wa' && chat.status && chat.status.sms) sel.value = 'sms';
        renderChatWaHint();
    }

    function renderChatWaHint() {
        const el = $('#chat-wa-hint');
        const t = chat.thread;
        if (!el || !t) return;
        const sel = $('#chat-channel');
        const waOpt = sel && sel.querySelector('option[value="wa"]');
        const st = chat.status || {};
        if (waOpt) waOpt.disabled = t.whatsapp === 'no' || t.whatsapp === 'none';
        if (sel && t.whatsapp === 'no' && sel.value === 'wa' && st.sms) sel.value = 'sms';
        if (sel && t.whatsapp === 'none' && sel.value !== 'mail') sel.value = 'mail';
        if (sel && sel.value === 'mail') {
            const m = st.mail || {};
            const txt = !t.email ? 'Keine E-Mail-Adresse hinterlegt. <button type="button" class="linkish" data-chat="email">Adresse eintragen</button>'
                : !m.out ? 'E-Mail-Versand ist nicht eingerichtet (Einstellungen → E-Mail (SMTP)).'
                    : `Geht per E-Mail an ${escapeHtml(t.email)}.${/booking\.com$/i.test(t.email) ? ' Booking.com leitet sie an den Gast weiter, wenn sie von der dort hinterlegten Adresse kommt.' : ''}${m.in ? '' : ' Antworten landen im E-Mail-Postfach (Abruf in den Einstellungen einschalten, damit sie hier erscheinen).'}`;
            el.innerHTML = txt;
            el.hidden = false;
            return;
        }
        const msg = {
            yes: '<span class="ok">✓ Diese Nummer hat WhatsApp.</span>',
            no: `<span class="bad">✕ Diese Nummer gibt es nicht bei WhatsApp.</span> ${st.sms ? 'Die Nachricht geht per SMS.' : 'Bitte SMS einrichten (Einstellungen → Gäste-Chat &amp; SMS) oder den Gast anrufen.'} <button type="button" class="linkish" data-chat="recheck">Erneut prüfen</button>`,
            checking: 'Prüfe, ob die Nummer WhatsApp hat …',
            unknown: (t.waConnected === false || st.whatsapp === false) ? 'WhatsApp ist nicht verbunden, deshalb kann nicht geprüft werden, ob die Nummer WhatsApp hat.' : 'Konnte nicht prüfen, ob die Nummer WhatsApp hat. <button type="button" class="linkish" data-chat="recheck">Erneut prüfen</button>'
        }[t.whatsapp] || '';
        el.innerHTML = msg;
        el.hidden = !msg || (t.whatsapp === 'yes' && t.messages.some(m => m.channel === 'wa'));
    }

    function renderChatThread(fresh) {
        const el = $('#chat-thread');
        const t = chat.thread;
        if (!el || !t) return;
        $('#chat-layout').classList.add('has-thread');
        const draft = !fresh && $('#chat-text') ? $('#chat-text').value : '';
        const channel = !fresh && $('#chat-channel') ? $('#chat-channel').value : (t.whatsapp === 'none' ? 'mail' : t.whatsapp === 'no' && t.lastChannel !== 'mail' ? 'sms' : (t.lastChannel || 'wa'));
        const st = chat.status || {};
        let lastDay = '';
        const msgs = t.messages.map(m => {
            const d = chatTime(m.at);
            const day = d ? d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
            const sep = day !== lastDay ? `<div class="chat-day">${day}</div>` : '';
            lastDay = day;
            let media = '';
            if (m.media) {
                media = /^image\//.test(m.mediaType || '') ? `<a href="${m.media}" target="_blank" rel="noopener"><img class="chat-img" src="${m.media}" alt="Bild vom Gast" loading="lazy"></a>`
                    : /^audio\//.test(m.mediaType || '') ? `<audio controls preload="none" src="${m.media}"></audio>`
                        : /^video\//.test(m.mediaType || '') ? `<video controls preload="none" src="${m.media}"></video>`
                            : `<a class="chat-file" href="${m.media}" target="_blank" rel="noopener">📎 Anhang öffnen</a>`;
            }
            const meta = [d ? d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '', chatChannel(m.channel), m.direction === 'out' && m.author ? m.author : '']
                .filter(Boolean).join(' · ');
            return `${sep}<div class="chat-msg ${m.direction}${m.status === 'failed' ? ' failed' : ''}">
                ${media}${m.body ? `<div class="chat-body">${escapeHtml(m.body).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')}</div>` : ''}
                <div class="chat-meta">${escapeHtml(meta)}${m.status === 'failed' ? ` · <span class="bad">nicht gesendet: ${escapeHtml(m.error || '')}</span>` : ''}</div>
            </div>`;
        }).join('');
        const b = t.booking;
        el.innerHTML = `
            <div class="chat-head">
                <button type="button" class="chat-back" data-chat="back" aria-label="Zurück zur Liste">‹</button>
                <div class="chat-head-main">
                    <strong>${escapeHtml(chatWho(t))}</strong>
                    <span>${t.phone ? `<a href="tel:+${escapeHtml(t.phone)}">${escapeHtml(chatPhone(t.phone))}</a>` : ''}${t.phone && t.email ? ' · ' : ''}${t.email ? `<a href="mailto:${escapeHtml(t.email)}">${escapeHtml(t.email)}</a>` : ''}${!t.phone && !t.email ? 'Nummer unbekannt' : ''}${b ? ` · Buchung ${escapeHtml(chatBookingLabel(b))}${b.code ? ` · <code>${escapeHtml(b.code)}</code>` : ''}` : ' · keiner Buchung zugeordnet'}</span>
                </div>
                <div class="chat-head-actions">
                    <button type="button" class="pill" data-chat="booking">${b ? 'Buchung ändern' : 'Buchung zuordnen'}</button>
                    <button type="button" class="pill" data-chat="email" title="E-Mail-Adresse des Gastes, z. B. die Booking.com-Adresse">${t.email ? 'E-Mail ändern' : 'E-Mail eintragen'}</button>
                    <button type="button" class="pill" data-chat="unread" title="Als ungelesen markieren">Ungelesen</button>
                    <button type="button" class="pill pill-danger" data-chat="delete" title="Unterhaltung löschen">Löschen</button>
                </div>
            </div>
            <div class="chat-msgs" id="chat-msgs">${msgs || '<p class="chat-none">Noch keine Nachrichten. Schreib dem Gast die erste.</p>'}</div>
            <form class="chat-compose" id="chat-compose">
                <div class="chat-compose-tools">
                    <select id="chat-channel" aria-label="Senden per">
                        <option value="wa"${channel === 'wa' ? ' selected' : ''}>WhatsApp${st.whatsapp === false ? ' (getrennt)' : ''}</option>
                        <option value="sms"${channel === 'sms' ? ' selected' : ''}${st.sms && t.phone ? '' : ' disabled'}>SMS${st.sms ? (t.phone ? '' : ' (keine Nummer)') : ' (nicht eingerichtet)'}</option>
                        <option value="mail"${channel === 'mail' ? ' selected' : ''}${st.mail && st.mail.out && t.email ? '' : ' disabled'}>E-Mail${!(st.mail && st.mail.out) ? ' (nicht eingerichtet)' : t.email ? '' : ' (keine Adresse)'}</option>
                    </select>
                    ${b ? '<button type="button" class="pill" data-chat="template">Gästenachricht einfügen</button><button type="button" class="pill" data-chat="template-en">Englisch</button>' : ''}
                </div>
                <p class="chat-wa-hint" id="chat-wa-hint" hidden></p>
                <div class="chat-compose-row">
                    <textarea id="chat-text" rows="2" maxlength="4000" placeholder="Nachricht an den Gast …  (Enter sendet, Umschalt+Enter neue Zeile)"></textarea>
                    <button type="submit" class="btn btn-primary" id="chat-send">Senden</button>
                </div>
            </form>`;
        const ta = $('#chat-text');
        ta.value = draft;
        renderChatWaHint();
        const box = $('#chat-msgs');
        box.scrollTop = box.scrollHeight;
        if (fresh && window.innerWidth > 768) ta.focus();
        renderChatList();
    }

    async function sendChat() {
        const ta = $('#chat-text');
        const text = ta.value.trim();
        if (!text || chat.sending || !chat.current) return;
        if ($('#chat-channel').value === 'wa' && chat.thread && chat.thread.whatsapp === 'no') return showToast('Diese Nummer gibt es nicht bei WhatsApp. Bitte SMS wählen.', 'error', 6000);
        if ($('#chat-channel').value === 'mail' && chat.thread && !chat.thread.email) return showToast('Bitte zuerst die E-Mail-Adresse des Gastes eintragen.', 'error', 6000);
        chat.sending = true;
        $('#chat-send').disabled = true;
        try {
            const d = await apiJson(`/api/chat/thread/${encodeURIComponent(chat.current)}/send`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text, channel: $('#chat-channel').value })
            });
            if (d.success) ta.value = '';
            else showToast(d.error || 'Nicht gesendet', 'error', 6000);
            await loadChatThread(chat.current, true);
            const c = await apiJson('/api/chat/conversations');
            if (c.success) { chat.convs = c.conversations; renderChatList(); }
        } catch (e) {
            showToast('Nicht gesendet: ' + e.message, 'error');
        } finally {
            chat.sending = false;
            const btn = $('#chat-send');
            if (btn) btn.disabled = false;
        }
    }

    async function chooseChatBooking() {
        const d = await apiJson('/api/chat/bookings').catch(() => null);
        if (!d || !d.success) return showToast('Buchungen konnten nicht geladen werden', 'error');
        openChatDialog({ title: 'Buchung zuordnen', bookings: d.bookings, current: chat.thread.booking && chat.thread.booking.id, phone: false });
    }

    let chatDialogMode = null;
    function fillChatBookings(list, current) {
        const sel = $('#chat-new-booking');
        sel.innerHTML = '<option value="">– ohne Buchung –</option>' + list.map(b =>
            `<option value="${b.id}"${String(b.id) === String(current) ? ' selected' : ''}>${escapeHtml(`${fmtDEfull(b.checkin)} – ${fmtDEfull(b.checkout)} · ${b.name || b.source || 'Buchung'}`)}</option>`).join('');
    }

    function openChatDialog({ title, bookings, current, phone, emailOnly, email }) {
        const dlg = $('#chat-new-dialog');
        dlg.querySelector('h3').textContent = title;
        if (!emailOnly) fillChatBookings(bookings, current);
        $('#chat-new-booking').closest('.form-group').hidden = !!emailOnly;
        $('#chat-new-phone').closest('.form-group').hidden = !phone;
        $('#chat-new-email').closest('.form-group').hidden = !phone && !emailOnly;
        $('#chat-new-phone').value = '';
        $('#chat-new-email').value = email || '';
        $('#chat-new-error').hidden = true;
        dlg.querySelector('button[type="submit"]').textContent = phone ? 'Unterhaltung öffnen' : 'Speichern';
        chatDialogMode = emailOnly ? 'email' : phone ? 'new' : 'assign';
        dlg.showModal();
    }

    async function openChat(conv) {
        if (currentView !== 'chat') switchView('chat');
        chat.thread = null;
        chat.current = conv;
        await loadChatThread(conv);
    }

    async function startChat(bookingId, phone, email) {
        const d = await apiJson('/api/chat/start', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookingId, phone, email })
        });
        return d;
    }

    // From the booking popover / list: open (or start) the conversation with this guest
    async function chatWithBooking(bk) {
        const d = await startChat(bk.id).catch(() => null);
        if (d && d.success) return openChat(d.conv);
        if (d && d.needPhone) {
            const bookings = (await apiJson('/api/chat/bookings').catch(() => ({ bookings: [] }))).bookings || [];
            if (!bookings.some(b => b.id === bk.id)) bookings.unshift({ id: bk.id, checkin: bk.checkin, checkout: bk.checkout, name: bk.name, source: bk.source });
            if (currentView !== 'chat') switchView('chat');
            openChatDialog({ title: 'Nachricht an den Gast', bookings, current: bk.id, phone: true });
            const err = $('#chat-new-error');
            err.textContent = d.error; err.hidden = false;
            (/booking/i.test(bk.source || '') ? $('#chat-new-email') : $('#chat-new-phone')).focus();
            return;
        }
        showToast((d && d.error) || 'Unterhaltung konnte nicht geöffnet werden', 'error');
    }

    if (viewChat) {
        $('#chat-search').addEventListener('input', e => { chat.query = e.target.value.trim(); renderChatList(); });
        $('#chat-convs').addEventListener('click', e => {
            const btn = e.target.closest('[data-conv]');
            if (btn) openChat(btn.dataset.conv);
        });
        $('#chat-new').addEventListener('click', async () => {
            const d = await apiJson('/api/chat/bookings').catch(() => null);
            const list = d && d.success ? d.bookings : [];
            openChatDialog({ title: 'Neue Nachricht', bookings: list, current: null, phone: true });
        });
        $('#chat-new-cancel').addEventListener('click', () => $('#chat-new-dialog').close());
        $('#chat-new-form').addEventListener('submit', async e => {
            e.preventDefault();
            const bookingId = parseInt($('#chat-new-booking').value, 10) || null;
            const err = $('#chat-new-error');
            if (chatDialogMode === 'email') {
                const d = await apiJson(`/api/chat/thread/${encodeURIComponent(chat.current)}/email`, {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: $('#chat-new-email').value.trim() })
                }).catch(() => null);
                if (!d || !d.success) { err.textContent = (d && d.error) || 'Speichern fehlgeschlagen'; err.hidden = false; return; }
                $('#chat-new-dialog').close();
                showToast(d.email ? 'E-Mail-Adresse gespeichert' : 'E-Mail-Adresse entfernt', 'success');
                await loadChatThread(chat.current, true);
                const sel = $('#chat-channel');
                if (d.email && sel && !chat.thread.phone) { sel.value = 'mail'; renderChatWaHint(); }
                return loadChat();
            }
            if (chatDialogMode === 'assign') {
                const d = await apiJson(`/api/chat/thread/${encodeURIComponent(chat.current)}/booking`, {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bookingId })
                }).catch(() => null);
                if (!d || !d.success) { err.textContent = (d && d.error) || 'Speichern fehlgeschlagen'; err.hidden = false; return; }
                $('#chat-new-dialog').close();
                showToast(bookingId ? 'Buchung zugeordnet' : 'Zuordnung entfernt', 'success');
                return loadChat();
            }
            const d = await startChat(bookingId, $('#chat-new-phone').value.trim(), $('#chat-new-email').value.trim()).catch(() => null);
            if (!d || !d.success) { err.textContent = (d && d.error) || 'Unterhaltung konnte nicht geöffnet werden'; err.hidden = false; return; }
            $('#chat-new-dialog').close();
            await loadChat();
            openChat(d.conv);
        });

        $('#chat-thread').addEventListener('submit', e => { e.preventDefault(); sendChat(); });
        $('#chat-thread').addEventListener('change', e => { if (e.target.id === 'chat-channel') renderChatWaHint(); });
        $('#chat-thread').addEventListener('keydown', e => {
            if (e.target.id === 'chat-text' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.innerWidth > 768) { e.preventDefault(); sendChat(); }
        });
        $('#chat-thread').addEventListener('click', async e => {
            const btn = e.target.closest('[data-chat]');
            if (!btn || !chat.thread) return;
            const act = btn.dataset.chat;
            const conv = chat.current;
            if (act === 'back') { $('#chat-layout').classList.remove('has-thread'); chat.current = null; chat.thread = null; renderChatList(); return; }
            if (act === 'booking') return chooseChatBooking();
            if (act === 'email') return openChatDialog({ title: 'E-Mail-Adresse des Gastes', emailOnly: true, email: chat.thread.email || '' });
            if (act === 'recheck') return checkChatWhatsApp(conv, true);
            if (act === 'template' || act === 'template-en') {
                const d = await apiJson(`/api/chat/template/${chat.thread.booking.id}${act === 'template-en' ? '?lang=en' : ''}`).catch(() => null);
                if (!d || !d.success) return showToast((d && d.error) || 'Gästenachricht nicht verfügbar', 'error');
                const ta = $('#chat-text');
                ta.value = d.text;
                ta.focus();
                (d.warnings || []).forEach(w => showToast(w, 'info', 6000));
                return;
            }
            if (act === 'unread') {
                await apiJson(`/api/chat/thread/${encodeURIComponent(conv)}/read`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unread: true }) });
                $('#chat-layout').classList.remove('has-thread');
                chat.current = null; chat.thread = null;
                $('#chat-thread').innerHTML = '<div class="chat-empty"><p>Als ungelesen markiert.</p></div>';
                return loadChat();
            }
            if (act === 'delete') {
                if (!confirm(`Unterhaltung mit ${chatWho(chat.thread)} löschen? Die Nachrichten im WhatsApp des Handys bleiben erhalten.`)) return;
                await apiJson(`/api/chat/thread/${encodeURIComponent(conv)}`, { method: 'DELETE' });
                $('#chat-layout').classList.remove('has-thread');
                chat.current = null; chat.thread = null;
                $('#chat-thread').innerHTML = '<div class="chat-empty"><p>Unterhaltung gelöscht.</p></div>';
                return loadChat();
            }
        });
    }

    // ---- Settings: Gäste-Chat & SMS ----
    let chatSettingsLoaded = false;
    async function loadChatSettings() {
        const d = await apiJson('/api/chat/settings').catch(() => null);
        if (!d || !d.success) return;
        chatSettingsLoaded = true;
        const s = d.settings;
        $('#chat-enabled').checked = s.enabled;
        $('#chat-show-button').checked = s.show_button;
        $('#chat-wa-number').value = s.wa_number ? '+' + s.wa_number : '';
        $('#chat-wa-hint').textContent = d.waNumber ? `Gekoppelte WhatsApp-Nummer: +${d.waNumber}` : 'WhatsApp ist gerade nicht verbunden, die Nummer wird nach dem Koppeln automatisch erkannt.';
        $('#chat-notify-tg').checked = s.notify_telegram;
        $('#chat-notify-push').checked = s.notify_push;
        $('#chat-sms-enabled').checked = s.sms.enabled;
        $('#chat-sms-mode').value = s.sms.mode;
        $('#chat-sms-sim').value = s.sms.sim || '';
        $('#chat-sms-url').value = s.sms.url || '';
        $('#chat-sms-user').value = s.sms.username || '';
        $('#chat-sms-pass').value = s.sms.password || '';
        $('#chat-sms-hook').value = s.sms.hook_base || '';
        $('#chat-mail-enabled').checked = s.mail.enabled;
        $('#chat-mail-imap').checked = s.mail.imap_enabled;
        $('#chat-mail-host').value = s.mail.host || '';
        $('#chat-mail-port').value = s.mail.port || 993;
        $('#chat-mail-user').value = s.mail.user || '';
        $('#chat-mail-pass').value = s.mail.password || '';
        $('#chat-mail-folder').value = s.mail.folder || 'INBOX';
        $('#chat-mail-smtp-hint').textContent = d.smtpUser ? `Absender: ${d.smtpUser} (aus Einstellungen → E-Mail (SMTP)). Diese Adresse muss bei Booking.com hinterlegt sein.` : 'Noch kein E-Mail-Versand eingerichtet: bitte zuerst unter Einstellungen → E-Mail (SMTP) eintragen.';
        chatMailStatus(d.mail);
        chatHookHint(d.hookUrl);
        chatModeUi();
    }

    function chatHookHint(url) {
        $('#chat-sms-hook-hint').textContent = url ? `Das Handy meldet neue SMS an: ${url.replace(/[^/]+$/, '…')}` : 'Noch keine Adresse: bitte unter Webseite → Einrichtung die öffentliche Adresse eintragen oder hier eine angeben.';
    }
    function chatMailStatus(m) {
        const el = $('#chat-mail-status');
        if (!el || !m) return;
        el.textContent = !m.imapPackages ? 'Die Pakete für den E-Mail-Abruf fehlen, bitte das Update ausführen.'
            : m.error ? `Fehler beim letzten Abruf: ${m.error}`
                : m.checkedAt ? `Zuletzt abgerufen: ${new Date(m.checkedAt).toLocaleString('de-DE')}` : (m.in ? 'Wird in Kürze zum ersten Mal abgerufen. Ältere E-Mails werden nicht übernommen.' : '');
    }
    function chatModeUi() {
        const local = $('#chat-sms-mode').value === 'local';
        $('#chat-sms-url-group').hidden = !local;
    }

    async function saveChatSettings(silent) {
        const body = {
            enabled: $('#chat-enabled').checked,
            show_button: $('#chat-show-button').checked,
            wa_number: $('#chat-wa-number').value,
            notify_telegram: $('#chat-notify-tg').checked,
            notify_push: $('#chat-notify-push').checked,
            sms: {
                enabled: $('#chat-sms-enabled').checked, mode: $('#chat-sms-mode').value, sim: $('#chat-sms-sim').value,
                url: $('#chat-sms-url').value, username: $('#chat-sms-user').value, password: $('#chat-sms-pass').value,
                hook_base: $('#chat-sms-hook').value
            },
            mail: {
                enabled: $('#chat-mail-enabled').checked, imap_enabled: $('#chat-mail-imap').checked,
                host: $('#chat-mail-host').value, port: $('#chat-mail-port').value, user: $('#chat-mail-user').value,
                password: $('#chat-mail-pass').value, folder: $('#chat-mail-folder').value
            }
        };
        const d = await apiJson('/api/chat/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
        if (!d || !d.success) { showToast('Speichern fehlgeschlagen', 'error'); return false; }
        chatHookHint(d.hookUrl);
        chatMailStatus(d.mail);
        if (!silent) showToast('Gäste-Chat gespeichert', 'success');
        return true;
    }

    if ($('#settings-chat')) {
        $('#chat-sms-mode').addEventListener('change', chatModeUi);
        // Saved together with the other settings ("Einstellungen speichern"), once the page was opened
        const saveAll = $('#btn-save-settings');
        if (saveAll) saveAll.addEventListener('click', () => { if (chatSettingsLoaded) saveChatSettings(true); });
        $('#chat-sms-test').addEventListener('click', async () => {
            if (!(await saveChatSettings(true))) return;
            const d = await apiJson('/api/chat/sms/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: $('#chat-sms-test-phone').value }) }).catch(() => null);
            showToast(d ? (d.message || d.error) : 'SMS-Gateway nicht erreichbar', d && d.success ? 'success' : 'error', 7000);
        });
        $('#chat-sms-hook-btn').addEventListener('click', async () => {
            if (!(await saveChatSettings(true))) return;
            const d = await apiJson('/api/chat/sms/webhook', { method: 'POST' }).catch(() => null);
            showToast(d ? (d.message || d.error) : 'SMS-Gateway nicht erreichbar', d && d.success ? 'success' : 'error', 8000);
        });
        $('#chat-mail-check').addEventListener('click', async () => {
            if (!(await saveChatSettings(true))) return;
            const d = await apiJson('/api/chat/mail/check', { method: 'POST' }).catch(() => null);
            if (d && d.mail) chatMailStatus(d.mail);
            showToast(d ? (d.message || d.error) : 'Server nicht erreichbar', d && d.success ? 'success' : 'error', 8000);
        });
        const nav = document.querySelector('.nav-item[data-target="settings-chat"]');
        if (nav) nav.addEventListener('click', () => loadChatSettings());
    }
    // =======================
    // Gutscheine
    // =======================
    let vouchersData = [];
    let vcFilter = 'open';
    let vcQuery = '';
    let vcEditing = null;   // voucher being edited, null = new
    let vcKind = 'nights';
    const VC_STATUS = {
        active: ['Offen', 'confirmed'], reserved: ['Vorgemerkt', 'pending'], upcoming: ['Noch nicht gültig', 'pending'],
        redeemed: ['Eingelöst', 'redeemed'], expired: ['Abgelaufen', 'cancelled'], cancelled: ['Entwertet', 'cancelled']
    };
    const vcDate = ymd => ymd ? fmtDEfull(ymd) : '';

    /** Code of the voucher position in the invoice form ("Gutschein GS-… (…)"), or null. */
    function invoiceVoucherCode() {
        const p = positions.find(x => /^Gutschein [A-Z0-9-]{4,}/.test(String(x.desc || '')));
        return p ? String(p.desc).split(' ')[1] : null;
    }

    /** Checks a code for the stay in the invoice form and adds the discount position. */
    async function applyInvoiceVoucher(code, bookingId) {
        const info = $('#inv-voucher-info');
        code = String(code || '').trim();
        if (!code) return;
        const anreise = $('#a-anreise').value, abreise = $('#a-abreise').value;
        if (!anreise || !abreise) { showToast('Bitte zuerst An- und Abreise eintragen', 'error'); return; }
        if (invoiceVoucherCode()) { showToast('Diese Rechnung enthält schon einen Gutschein', 'error'); return; }
        const nights = calcNights(anreise, abreise);
        // Nightly price: the position with the nights as quantity, else one called "Übernachtung"
        const perNight = positions.find(p => p.qty === nights && p.price > 0);
        const lump = !perNight && positions.find(p => /nacht|übernacht|aufenthalt/i.test(p.desc) && p.qty === 1 && p.price > 0);
        const nightPrice = perNight ? perNight.price : lump && nights > 0 ? Math.round(lump.price / nights * 100) / 100 : '';
        const mwst = $('#kleinunternehmer').checked ? 0 : getMwstRate();
        const subtotal = getSubtotal();
        const q = new URLSearchParams({ code, checkin: anreise, checkout: abreise, mwst: String(mwst) });
        if (nightPrice) q.set('nightPrice', String(nightPrice));
        if (subtotal > 0) q.set('total', String(Math.round(subtotal * (1 + mwst / 100) * 100) / 100));
        if (bookingId) q.set('bookingId', String(bookingId));
        const d = await apiJson(`/api/vouchers/check?${q}`).catch(() => null);
        if (!d || !d.success) {
            info.hidden = false; info.classList.add('bad');
            info.textContent = (d && d.error) || 'Gutschein konnte nicht geprüft werden';
            return;
        }
        info.classList.remove('bad');
        info.hidden = false;
        info.textContent = `✓ ${d.label}${d.voucher.guestName ? ` (für ${d.voucher.guestName})` : ''} verrechnet: −${formatCurrency(d.discount)}. Wird beim Speichern der Rechnung als eingelöst markiert.`;
        $('#inv-voucher-form').hidden = true;
        $('#btn-inv-voucher').hidden = false;
        addPosition(d.line.desc, d.line.qty, d.line.price);
    }

    if ($('#btn-inv-voucher')) {
        $('#btn-inv-voucher').addEventListener('click', () => {
            $('#inv-voucher-form').hidden = false;
            $('#btn-inv-voucher').hidden = true;
            $('#inv-voucher-code').value = '';
            $('#inv-voucher-code').focus();
        });
        $('#btn-inv-voucher-cancel').addEventListener('click', () => {
            $('#inv-voucher-form').hidden = true;
            $('#btn-inv-voucher').hidden = false;
            $('#inv-voucher-info').hidden = true;
        });
        $('#btn-inv-voucher-apply').addEventListener('click', () => applyInvoiceVoucher($('#inv-voucher-code').value));
        $('#inv-voucher-code').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyInvoiceVoucher($('#inv-voucher-code').value); } });
    }

    async function loadVouchers() {
        const d = await apiJson('/api/vouchers').catch(() => null);
        if (!d || !d.success) { $('#vc-list').innerHTML = '<div class="bookings-empty">Gutscheine konnten nicht geladen werden.</div>'; return; }
        vouchersData = d.vouchers;
        const sm = d.summary;
        const tile = (label, value, sub) => `<div class="card stat-card"><div class="stat-label">${label}</div><div class="stat-value">${value}</div>${sub ? `<div class="review-sub">${sub}</div>` : ''}</div>`;
        $('#vc-kpis').innerHTML = [
            tile('Offene Gutscheine', sm.open, sm.open ? [sm.openNights ? `${sm.openNights} Gratisnächte` : '', sm.openAmount ? formatCurrency(sm.openAmount) : '', sm.openPercent ? `${sm.openPercent}× Rabatt` : ''].filter(Boolean).join(' · ') : 'keine offenen'),
            tile('Eingelöst', sm.redeemed, sm.redeemedValue ? `Wert ${formatCurrency(sm.redeemedValue)}` : ''),
            tile('Gesamt', vouchersData.length, 'angelegte Gutscheine')
        ].join('');
        renderVouchers();
    }

    function renderVouchers() {
        const list = $('#vc-list');
        const q = vcQuery.toLowerCase();
        const groups = { open: ['active', 'reserved', 'upcoming'], redeemed: ['redeemed'], closed: ['expired', 'cancelled'] };
        const rows = vouchersData.filter(v => (vcFilter === 'all' || groups[vcFilter].includes(v.status)) &&
            (!q || [v.code, v.guestName, v.note, v.label].some(x => String(x || '').toLowerCase().includes(q))));
        if (!rows.length) {
            list.innerHTML = `<div class="bookings-empty">${vouchersData.length ? 'Keine Gutscheine in dieser Auswahl.' : 'Noch keine Gutscheine. Mit „+ Neuer Gutschein“ z. B. 2 Gratisnächte für einen Stammgast anlegen.'}</div>`;
            return;
        }
        const edit = canDo('vouchers', 'edit');
        list.innerHTML = rows.map(v => {
            const [stLabel, stCls] = VC_STATUS[v.status] || [v.status, ''];
            const validity = [v.validFrom ? `ab ${vcDate(v.validFrom)}` : '', v.validUntil ? `bis ${vcDate(v.validUntil)}` : 'unbegrenzt'].filter(Boolean).join(' ');
            let redeemed = '';
            if (v.status === 'redeemed') {
                redeemed = `Eingelöst${v.redeemedAt ? ` am ${fmtDEfull(String(v.redeemedAt).slice(0, 10))}` : ''}${v.redeemedVia ? ` · ${escapeHtml(v.redeemedVia)}` : ''}` +
                    `${v.redeemedCheckin ? ` · Aufenthalt ${fmtDEfull(v.redeemedCheckin)} – ${fmtDEfull(v.redeemedCheckout)}` : ''}` +
                    `${v.redeemedValue ? ` · ${formatCurrency(v.redeemedValue)}` : ''}${v.invoice ? ` · Rechnung ${escapeHtml(v.invoice.number)}` : ''}`;
            } else if (v.status === 'reserved' && v.request) {
                redeemed = `Vorgemerkt für Anfrage von ${escapeHtml(v.request.name)} (${fmtDEfull(v.request.checkin)} – ${fmtDEfull(v.request.checkout)})`;
            }
            const actions = [
                '<button class="btn-mini" data-vc="print">Drucken</button>',
                '<button class="btn-mini" data-vc="text">Text kopieren</button>',
                edit ? '<button class="btn-mini" data-vc="edit">Bearbeiten</button>' : '',
                edit && ['active', 'upcoming', 'expired', 'reserved'].includes(v.status) ? '<button class="btn-mini" data-vc="cancel">Entwerten</button>' : '',
                edit && ['redeemed', 'cancelled'].includes(v.status) ? '<button class="btn-mini" data-vc="activate">Wieder aktivieren</button>' : '',
                edit && v.status === 'active' ? '<button class="btn-mini" data-vc="redeem">Als eingelöst markieren</button>' : '',
                edit && v.rawStatus !== 'redeemed' && !v.invoice ? '<button class="btn-mini" data-vc="delete">Löschen</button>' : ''
            ].join('');
            return `<div class="card req-card vc-card" data-id="${v.id}">
                <div>
                    <div class="booking-name"><code class="vc-code">${escapeHtml(v.code)}</code><span class="req-status ${stCls}">${stLabel}</span></div>
                    <div class="vc-label">${escapeHtml(v.label)}${v.minNights ? ` <small>· ab ${v.minNights} Nächten</small>` : ''}</div>
                    <div class="booking-sub">${v.guestName ? `für ${escapeHtml(v.guestName)}` : 'ohne Gast'} · angelegt ${fmtDEfull(String(v.createdAt || '').slice(0, 10))}${v.createdBy ? ` von ${escapeHtml(v.createdBy)}` : ''}</div>
                </div>
                <div>
                    <div>Einlösbar ${validity}</div>
                    ${redeemed ? `<div class="booking-sub">${redeemed}</div>` : ''}
                </div>
                ${v.dedication ? `<div class="req-msg">„${escapeHtml(v.dedication)}“</div>` : ''}
                ${v.note ? `<div class="req-msg">📝 ${escapeHtml(v.note)}</div>` : ''}
                <div class="booking-actions">${actions}</div>
            </div>`;
        }).join('');
    }

    function vcSetKind(kind) {
        vcKind = kind;
        $$('#vc-kind button').forEach(b => b.classList.toggle('active', b.dataset.kind === kind));
        const el = $('#vc-value');
        $('#vc-value-label').textContent = kind === 'nights' ? 'Anzahl Nächte' : kind === 'percent' ? 'Rabatt in %' : 'Betrag in €';
        el.step = kind === 'amount' ? '0.01' : '1';
        el.max = kind === 'percent' ? '100' : kind === 'nights' ? '60' : '';
    }

    async function openVoucherModal(v, preset = {}) {
        vcEditing = v || null;
        $('#vc-form').reset();
        $('#vc-msg').hidden = true;
        $('#vc-title').textContent = v ? `Gutschein ${v.code} bearbeiten` : 'Neuer Gutschein';
        $('#btn-save-voucher').textContent = v ? 'Speichern' : 'Gutschein anlegen';
        $('#vc-code-wrap').hidden = !!v;
        const today = berlinYmd();
        vcSetKind(v ? v.kind : 'nights');
        $('#vc-value').value = v ? v.value : 2;
        $('#vc-min').value = v && v.minNights ? v.minNights : '';
        $('#vc-guest').value = v ? v.guestName : (preset.guestName || '');
        $('#vc-guest').dataset.guestId = v ? (v.guestId || '') : (preset.guestId || '');
        $('#vc-from').value = v ? v.validFrom : today;
        // Default: redeemable until the end of the third year (usual period for vouchers in Germany)
        $('#vc-until').value = v ? v.validUntil : `${Number(today.slice(0, 4)) + 3}-12-31`;
        $('#vc-dedication').value = v ? v.dedication : '';
        $('#vc-note').value = v ? v.note : '';
        $('#modal-voucher').style.display = 'flex';
        setTimeout(() => $('#vc-value').focus(), 50);
        // Guest names for the suggestion list (needs the bookings right; without it the field stays free text)
        const g = await apiJson('/api/guests').catch(() => null);
        const guests = Array.isArray(g) ? g : (g && (g.guests || g.data)) || [];
        $('#vc-guest-list').innerHTML = guests.slice(0, 500).map(x => `<option value="${escapeHtml(x.name)}"></option>`).join('');
        $('#vc-guest-list').dataset.map = JSON.stringify(guests.map(x => [x.name, x.id]));
    }
    const closeVoucherModal = () => { $('#modal-voucher').style.display = 'none'; };

    if ($('#modal-voucher')) {
        $('#btn-new-voucher').addEventListener('click', () => openVoucherModal(null));
        $('#btn-close-voucher').addEventListener('click', closeVoucherModal);
        $('#btn-cancel-voucher').addEventListener('click', closeVoucherModal);
        $('#modal-voucher').addEventListener('click', e => { if (e.target.id === 'modal-voucher') closeVoucherModal(); });
        $$('#vc-kind button').forEach(b => b.addEventListener('click', () => {
            vcSetKind(b.dataset.kind);
            $('#vc-value').value = b.dataset.kind === 'nights' ? 2 : b.dataset.kind === 'percent' ? 10 : 50;
        }));
        $('#vc-guest').addEventListener('input', () => { $('#vc-guest').dataset.guestId = ''; });
        $$('#vc-filter button').forEach(b => b.addEventListener('click', () => {
            vcFilter = b.dataset.filter;
            $$('#vc-filter button').forEach(x => x.classList.toggle('active', x === b));
            renderVouchers();
        }));
        $('#vc-search').addEventListener('input', e => { vcQuery = e.target.value.trim(); renderVouchers(); });

        $('#vc-form').addEventListener('submit', async e => {
            e.preventDefault();
            const msg = $('#vc-msg');
            const name = $('#vc-guest').value.trim();
            let guestId = $('#vc-guest').dataset.guestId || '';
            if (!guestId && name) {
                try { const hit = JSON.parse($('#vc-guest-list').dataset.map || '[]').find(([n]) => n.toLowerCase() === name.toLowerCase()); if (hit) guestId = hit[1]; } catch (x) { /* free text */ }
            }
            const body = {
                kind: vcKind, value: $('#vc-value').value, minNights: $('#vc-min').value, guestId, guestName: name,
                validFrom: $('#vc-from').value, validUntil: $('#vc-until').value,
                dedication: $('#vc-dedication').value, note: $('#vc-note').value, code: vcEditing ? undefined : $('#vc-code').value.trim()
            };
            const btn = $('#btn-save-voucher');
            btn.disabled = true;
            const d = await apiJson(vcEditing ? `/api/vouchers/${vcEditing.id}` : '/api/vouchers', {
                method: vcEditing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
            }).catch(() => null);
            btn.disabled = false;
            if (!d || !d.success) { msg.hidden = false; msg.textContent = (d && d.error) || 'Speichern fehlgeschlagen'; return; }
            closeVoucherModal();
            showToast(vcEditing ? 'Gutschein gespeichert' : `Gutschein ${d.voucher.code} angelegt`, 'success', 5000);
            if (currentView === 'vouchers') loadVouchers(); else switchView('vouchers');
        });

        $('#vc-list').addEventListener('click', async e => {
            const btn = e.target.closest('[data-vc]');
            if (!btn) return;
            const v = vouchersData.find(x => String(x.id) === btn.closest('.vc-card').dataset.id);
            if (!v) return;
            const act = btn.dataset.vc;
            if (act === 'print') return window.open(`/api/vouchers/${v.id}/print`, '_blank', 'noopener');
            if (act === 'edit') return openVoucherModal(v);
            if (act === 'text') {
                const d = await apiJson(`/api/vouchers/${v.id}/text`).catch(() => null);
                if (d && d.success) { await copyText(d.text); showToast('Text für den Gast kopiert (WhatsApp, E-Mail …)', 'success'); }
                else showToast('Text konnte nicht erstellt werden', 'error');
                return;
            }
            let req;
            if (act === 'delete') {
                if (!confirm(`Gutschein ${v.code} löschen?`)) return;
                req = apiJson(`/api/vouchers/${v.id}`, { method: 'DELETE' });
            } else {
                const ask = { cancel: `Gutschein ${v.code} entwerten? Er kann danach nicht mehr eingelöst werden.`, activate: `Gutschein ${v.code} wieder aktivieren? Eine Einlösung wird dabei zurückgenommen.` }[act];
                if (ask && !confirm(ask)) return;
                const body = { action: act };
                if (act === 'redeem') {
                    const val = prompt(`Gutschein ${v.code} (${v.label}) als eingelöst markieren.\n\nWert in € (optional, für die Übersicht):`, '');
                    if (val === null) return;
                    if (val.trim()) body.value = parseFloat(val.replace(',', '.'));
                }
                req = apiJson(`/api/vouchers/${v.id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            }
            const d = await req.catch(() => null);
            if (d && d.success) loadVouchers();
            else showToast((d && d.error) || 'Aktion fehlgeschlagen', 'error');
        });
    }

    if ($('#btn-guest-voucher')) {
        $('#btn-guest-voucher').addEventListener('click', () => {
            if (!currentGuestId) { showToast('Bitte den Gast zuerst speichern', 'info'); return; }
            $('#modal-guests').style.display = 'none';
            openVoucherModal(null, { guestId: currentGuestId, guestName: $('#guest-edit-name').value.trim() });
        });
    }

    window.__adminReady = true; // the whole script ran; index.html warns when it never gets here
})();
// Version 3.0 - SQLite Database Migration
