/**
 * Offline emergency card: a printable A4 sheet that stays in the apartment (Webseite → Einrichtung → Notfallkarte).
 *
 * One page per language (DE/EN/NL/PL like the guest app) with
 *  - the apartment address to tell the emergency services, 112/110/116 117/pharmacy emergency service
 *  - host, doctor, pharmacy and further numbers typed in by the host
 *  - QR codes: join the WLAN, emergency door opening (only when switched on), "Meine Buchung"
 *  - "where is …" hints (first-aid kit, fuse box, …) and what to say on an emergency call
 * The card works without internet: everything important is printed as text, the QR codes are extras.
 * Setting `emergency_card`; the WLAN password is only printed when it does not change per booking.
 */

const guestLang = require('./guest-lang');

const DEFAULTS = {
    langs: ['de', 'en'],
    address: '',          // empty = address of the website (Webseite → Lage)
    host_name: '',        // empty = name from Einstellungen → Vermieter
    host_phone: '',       // empty = phone from Einstellungen → Vermieter
    doctor: '',           // "Name | Telefon | Adresse"
    pharmacy: '',         // "Name | Telefon | Adresse"
    numbers: '',          // one per line: "Bezeichnung | Nummer"
    hints: '',            // one per line: "Erste-Hilfe-Kasten: Bad, Spiegelschrank"
    show_wifi: true,
    show_door: true,
    show_guest: true
};

// German text → [en, nl, pl]
const TR = {
    'Notfallkarte': ['Emergency card', 'Noodkaart', 'Karta awaryjna'],
    'Im Notfall': ['In an emergency', 'In geval van nood', 'W nagłych wypadkach'],
    'Adresse der Wohnung – das sagen Sie am Telefon': ['Address of the apartment – tell this on the phone', 'Adres van de woning – noem dit aan de telefoon', 'Adres mieszkania – podaj go przez telefon'],
    'Rettungsdienst und Feuerwehr': ['Ambulance and fire brigade', 'Ambulance en brandweer', 'Pogotowie ratunkowe i straż pożarna'],
    'Polizei': ['Police', 'Politie', 'Policja'],
    'Ärztlicher Bereitschaftsdienst': ['Out-of-hours doctor', 'Dokter van dienst', 'Lekarz dyżurny'],
    'nachts und am Wochenende, wenn es nicht lebensbedrohlich ist': ['nights and weekends, when it is not life-threatening', '’s nachts en in het weekend, als het niet levensbedreigend is', 'w nocy i w weekendy, gdy nie ma zagrożenia życia'],
    'Apotheken-Notdienst': ['Emergency pharmacy', 'Dienstapotheek', 'Apteka dyżurna'],
    'vom Handy': ['from a mobile', 'vanaf een mobiel', 'z komórki'],
    'vom Festnetz, kostenlos': ['from a landline, free', 'vanaf een vaste lijn, gratis', 'z telefonu stacjonarnego, bezpłatnie'],
    'Gastgeber': ['Host', 'Verhuurder', 'Gospodarz'],
    'Arzt': ['Doctor', 'Arts', 'Lekarz'],
    'Apotheke': ['Pharmacy', 'Apotheek', 'Apteka'],
    'Weitere Nummern': ['Further numbers', 'Andere nummers', 'Inne numery'],
    'Bei einem Notruf': ['When you call', 'Als u belt', 'Dzwoniąc pod numer alarmowy'],
    'Wo ist es passiert?': ['Where did it happen?', 'Waar is het gebeurd?', 'Gdzie to się stało?'],
    'Was ist passiert?': ['What happened?', 'Wat is er gebeurd?', 'Co się stało?'],
    'Wie viele Verletzte?': ['How many people are injured?', 'Hoeveel gewonden?', 'Ile osób jest rannych?'],
    'Welche Verletzungen?': ['What injuries?', 'Welke verwondingen?', 'Jakie są obrażenia?'],
    'Nicht auflegen, auf Rückfragen warten.': ['Do not hang up, wait for questions.', 'Niet ophangen, wacht op vragen.', 'Nie rozłączaj się, poczekaj na pytania.'],
    'Gut zu wissen': ['Good to know', 'Goed om te weten', 'Dobrze wiedzieć'],
    'WLAN': ['Wi-Fi', 'Wifi', 'Wi-Fi'],
    'Name': ['Name', 'Naam', 'Nazwa'],
    'Kennwort': ['Password', 'Wachtwoord', 'Hasło'],
    'ohne Kennwort': ['no password', 'zonder wachtwoord', 'bez hasła'],
    'Danach öffnet sich die Anmeldeseite: Zugangscode von „Meine Buchung“ eingeben.': [
        'Then the login page opens: enter the access code from “My booking”.',
        'Daarna opent de inlogpagina: voer de toegangscode van „Mijn boeking” in.',
        'Następnie otworzy się strona logowania: wpisz kod dostępu z „Moja rezerwacja”.'],
    'Das Kennwort steht auf „Meine Buchung“ und auf Ihrem Buchungsblatt.': [
        'The password is on “My booking” and on your booking sheet.',
        'Het wachtwoord staat op „Mijn boeking” en op uw boekingsblad.',
        'Hasło znajdziesz w „Moja rezerwacja” i na karcie rezerwacji.'],
    'Kamera auf den Code halten, um sich zu verbinden.': ['Point your camera at the code to connect.', 'Richt de camera op de code om te verbinden.', 'Skieruj aparat na kod, aby się połączyć.'],
    'Tastenfeld defekt?': ['Keypad not working?', 'Toetsenbord defect?', 'Klawiatura nie działa?'],
    'Code scannen, mit Buchungscode und Anreisedatum anmelden, „Tür öffnen“ tippen.': [
        'Scan the code, log in with your booking code and arrival date, tap “Open door”.',
        'Scan de code, log in met boekingscode en aankomstdatum, tik op „Deur openen”.',
        'Zeskanuj kod, zaloguj się kodem rezerwacji i datą przyjazdu, dotknij „Otwórz drzwi”.'],
    'Meine Buchung': ['My booking', 'Mijn boeking', 'Moja rezerwacja'],
    'Türcode, WLAN, Hausinfos und Kontakt zu uns.': ['Door code, Wi-Fi, house information and how to reach us.', 'Deurcode, wifi, huisinformatie en contact met ons.', 'Kod do drzwi, Wi-Fi, informacje o domu i kontakt z nami.'],
    'Drucken': ['Print', 'Afdrukken', 'Drukuj']
};

const tr = (lang, de) => {
    const i = { en: 0, nl: 1, pl: 2 }[lang];
    return i == null || !TR[de] ? de : TR[de][i];
};

const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const clean = (v, max) => String(v == null ? '' : v).replace(/\r/g, '').slice(0, max);
const telHref = n => String(n || '').replace(/[^\d+]/g, '');

/** "Name | Telefon | Adresse" → { name, phone, address } or null */
function parseContact(line) {
    const parts = String(line || '').split('|').map(s => s.trim());
    if (!parts.some(Boolean)) return null;
    return { name: parts[0] || '', phone: parts[1] || '', address: parts.slice(2).join(', ') };
}

/** Lines "Bezeichnung | Nummer" → [{ label, phone }] */
function parseNumbers(text) {
    return String(text || '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 8).map(l => {
        const i = l.lastIndexOf('|');
        return i < 0 ? { label: l, phone: '' } : { label: l.slice(0, i).trim(), phone: l.slice(i + 1).trim() };
    });
}

const parseHints = text => String(text || '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 8);

function createEmergencyCard({ db, qrcode, getSite, emergencyDoor, wifi }) {
    function getConfig() {
        const c = db.getSetting('emergency_card');
        const cfg = { ...DEFAULTS, ...(c && typeof c === 'object' ? c : {}) };
        cfg.langs = (Array.isArray(cfg.langs) ? cfg.langs : []).filter(l => guestLang.LANGS.includes(l));
        if (!cfg.langs.length) cfg.langs = ['de'];
        return cfg;
    }

    function save(inp = {}) {
        const cur = getConfig();
        const next = {
            langs: Array.isArray(inp.langs) ? guestLang.LANGS.filter(l => inp.langs.includes(l)) : cur.langs,
            address: clean(inp.address ?? cur.address, 200).trim(),
            host_name: clean(inp.host_name ?? cur.host_name, 80).trim(),
            host_phone: clean(inp.host_phone ?? cur.host_phone, 40).trim(),
            doctor: clean(inp.doctor ?? cur.doctor, 200).trim(),
            pharmacy: clean(inp.pharmacy ?? cur.pharmacy, 200).trim(),
            numbers: clean(inp.numbers ?? cur.numbers, 600).trim(),
            hints: clean(inp.hints ?? cur.hints, 800).trim(),
            show_wifi: inp.show_wifi == null ? cur.show_wifi : !!inp.show_wifi,
            show_door: inp.show_door == null ? cur.show_door : !!inp.show_door,
            show_guest: inp.show_guest == null ? cur.show_guest : !!inp.show_guest
        };
        if (!next.langs.length) next.langs = ['de'];
        db.setSetting('emergency_card', next);
        return next;
    }

    function siteBase(req) {
        const site = getSite();
        return site.public_url ? String(site.public_url).replace(/\/+$/, '') : `${req.protocol}://${req.get('host')}/gast`;
    }

    const mayDoor = req => !req.user || !req.user.permissions || ['view', 'edit'].includes(req.user.permissions.door);

    /** Everything the sheet shows, resolved with the fallbacks (vermieter, site address, WLAN mode). */
    function data(req) {
        const c = getConfig();
        const site = getSite();
        const v = db.getSetting('vermieter') || {};
        const door = emergencyDoor.getConfig();
        const w = c.show_wifi ? wifi.cardView() : null;
        return {
            cfg: c,
            title: site.title || 'Ferienwohnung',
            address: c.address || site.address || v.adresse || '',
            host: { name: c.host_name || v.name || '', phone: c.host_phone || v.telefon || '' },
            doctor: parseContact(c.doctor),
            pharmacy: parseContact(c.pharmacy),
            numbers: parseNumbers(c.numbers),
            hints: parseHints(c.hints),
            wifi: w,
            // the door QR carries the emergency key: only for users who may see the door page (Türcodes & Notfall-Öffnen)
            doorUrl: c.show_door && door.enabled && mayDoor(req) ? emergencyDoor.qrUrl(req) : '',
            guestUrl: c.show_guest ? `${siteBase(req)}/meine-buchung` : '',
            hasPublicUrl: !!site.public_url,
            doorEnabled: door.enabled
        };
    }

    async function svg(text) {
        return qrcode.toString(text, { type: 'svg', errorCorrectionLevel: 'M', margin: 0 });
    }

    async function page(d, lang, qr) {
        const t = s => escHtml(tr(lang, s));
        const num = (n, cls = '') => `<a class="num ${cls}" href="tel:${escHtml(telHref(n))}">${escHtml(n)}</a>`;
        const contact = (label, x) => x ? `<div class="contact"><div class="lbl">${t(label)}</div><div class="who">${escHtml(x.name)}${x.address ? `<small>${escHtml(x.address)}</small>` : ''}</div>${x.phone ? num(x.phone) : ''}</div>` : '';
        const contacts = [
            d.host.name || d.host.phone ? contact('Gastgeber', d.host) : '',
            contact('Arzt', d.doctor),
            contact('Apotheke', d.pharmacy),
            ...d.numbers.map(n => `<div class="contact"><div class="lbl">${t('Weitere Nummern')}</div><div class="who">${escHtml(n.label)}</div>${n.phone ? num(n.phone) : ''}</div>`)
        ].filter(Boolean).join('');

        const tiles = [];
        if (d.wifi) {
            const w = d.wifi;
            const lines = [`<div class="kv"><span>${t('Name')}</span><b>${escHtml(w.name)}</b></div>`];
            if (!w.perBooking) lines.push(`<div class="kv"><span>${t('Kennwort')}</span><b>${w.password ? escHtml(w.password) : `<i>${t('ohne Kennwort')}</i>`}</b></div>`);
            const note = w.perBooking ? t('Das Kennwort steht auf „Meine Buchung“ und auf Ihrem Buchungsblatt.')
                : w.portal ? t('Danach öffnet sich die Anmeldeseite: Zugangscode von „Meine Buchung“ eingeben.')
                    : t('Kamera auf den Code halten, um sich zu verbinden.');
            tiles.push(`<div class="tile">${qr.wifi ? `<div class="qr">${qr.wifi}</div>` : ''}<div class="tt"><h3>${t('WLAN')}</h3>${lines.join('')}<p>${note}</p></div></div>`);
        }
        if (d.doorUrl) tiles.push(`<div class="tile"><div class="qr">${qr.door}</div><div class="tt"><h3>${t('Tastenfeld defekt?')}</h3><p>${t('Code scannen, mit Buchungscode und Anreisedatum anmelden, „Tür öffnen“ tippen.')}</p></div></div>`);
        if (d.guestUrl) tiles.push(`<div class="tile"><div class="qr">${qr.guest}</div><div class="tt"><h3>${t('Meine Buchung')}</h3><p>${t('Türcode, WLAN, Hausinfos und Kontakt zu uns.')}</p><p class="url">${escHtml(d.guestUrl.replace(/^https?:\/\//, ''))}</p></div></div>`);

        return `<section class="sheet" lang="${lang}">
  <header>
    <p class="kicker">${escHtml(d.title)}</p>
    <h1>${t('Notfallkarte')}</h1>
  </header>
  ${d.address ? `<div class="addr"><div class="lbl">${t('Adresse der Wohnung – das sagen Sie am Telefon')}</div><div class="a">${escHtml(d.address)}</div></div>` : ''}
  <div class="sos">
    <div class="big"><span class="n">112</span><span class="l">${t('Rettungsdienst und Feuerwehr')}</span></div>
    <div class="big"><span class="n">110</span><span class="l">${t('Polizei')}</span></div>
  </div>
  <div class="row2">
    <div class="contact"><div class="lbl">116 117</div><div class="who">${t('Ärztlicher Bereitschaftsdienst')}<small>${t('nachts und am Wochenende, wenn es nicht lebensbedrohlich ist')}</small></div>${num('116 117')}</div>
    <div class="contact"><div class="lbl">${t('Apotheken-Notdienst')}</div><div class="who pharm"><span><b>22 8 33</b> <small>${t('vom Handy')}</small></span><span><b>0800 00 22 8 33</b> <small>${t('vom Festnetz, kostenlos')}</small></span></div></div>
    ${contacts}
  </div>
  <div class="cols">
    <div class="call"><h2>${t('Bei einem Notruf')}</h2><ol>
      <li>${t('Wo ist es passiert?')}</li><li>${t('Was ist passiert?')}</li><li>${t('Wie viele Verletzte?')}</li><li>${t('Welche Verletzungen?')}</li><li>${t('Nicht auflegen, auf Rückfragen warten.')}</li>
    </ol></div>
    ${d.hints.length ? `<div class="hints"><h2>${t('Gut zu wissen')}</h2><ul>${d.hints.map(h => `<li>${escHtml(h)}</li>`).join('')}</ul></div>` : ''}
  </div>
  ${tiles.length ? `<div class="tiles n${tiles.length}">${tiles.join('')}</div>` : ''}
</section>`;
    }

    async function render(req, langs) {
        const d = data(req);
        const qr = {
            wifi: d.wifi && d.wifi.qrText ? await svg(d.wifi.qrText) : '',
            door: d.doorUrl ? await svg(d.doorUrl) : '',
            guest: d.guestUrl ? await svg(d.guestUrl) : ''
        };
        const pages = [];
        for (const l of langs) pages.push(await page(d, l, qr));
        return `<!DOCTYPE html>
<html lang="${langs[0]}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(tr(langs[0], 'Notfallkarte'))} – ${escHtml(d.title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Hanken+Grotesk:wght@400;500;700&display=swap" rel="stylesheet">
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #ece6db; color: #1f1c18; font-family: "Hanken Grotesk", system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: 210mm; min-height: 297mm; margin: 1.5rem auto; background: #fffdf9; padding: 14mm 14mm 12mm; display: flex; flex-direction: column; gap: 5mm; box-shadow: 0 2px 18px rgba(0,0,0,.12); page-break-after: always; break-after: page; }
  .sheet:last-of-type { page-break-after: auto; break-after: auto; }
  header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1.5px solid #1f1c18; padding-bottom: 3mm; }
  .kicker { margin: 0; font-size: 9.5pt; letter-spacing: .16em; text-transform: uppercase; color: #8a4b2a; order: 2; }
  h1 { margin: 0; font-family: "Instrument Serif", Georgia, serif; font-weight: 400; font-size: 34pt; line-height: 1; }
  h2 { margin: 0 0 2mm; font-family: "Instrument Serif", Georgia, serif; font-weight: 400; font-size: 16pt; }
  h3 { margin: 0 0 1.5mm; font-size: 11.5pt; font-weight: 700; }
  .lbl { font-size: 8pt; letter-spacing: .12em; text-transform: uppercase; color: #6b6258; }
  .addr { border: 1.5px solid #1f1c18; padding: 3mm 4mm; }
  .addr .a { font-size: 15pt; font-weight: 500; margin-top: 1mm; }
  .sos { display: grid; grid-template-columns: 1.2fr 1fr; gap: 4mm; }
  .big { background: #b3261e; color: #fff; padding: 4mm 5mm; display: flex; align-items: center; gap: 5mm; }
  .big + .big { background: #1f3a5f; }
  .big .n { font-size: 40pt; font-weight: 700; line-height: 1; letter-spacing: .02em; }
  .big .l { font-size: 12pt; font-weight: 500; line-height: 1.25; }
  .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 6mm; }
  .contact { display: grid; grid-template-columns: 1fr auto; grid-template-rows: auto auto; column-gap: 3mm; padding: 2.2mm 0; border-bottom: 1px solid #d8cfc2; align-items: end; }
  .contact .lbl { grid-column: 1 / -1; }
  .contact .who { font-size: 10.5pt; line-height: 1.3; }
  .contact .who small { display: block; font-size: 8.5pt; color: #6b6258; }
  .contact .who.pharm span { display: block; }
  .contact .who.pharm b { font-size: 12pt; }
  .contact .who.pharm small { display: inline; }
  .num { font-size: 13pt; font-weight: 700; color: inherit; text-decoration: none; white-space: nowrap; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; }
  .cols > :only-child { grid-column: 1 / -1; }
  .call { background: #f3ede3; padding: 3.5mm 5mm; }
  .call ol, .hints ul { margin: 0; padding-left: 5mm; font-size: 10.5pt; line-height: 1.55; }
  .hints { padding: 3.5mm 0; }
  .tiles { display: grid; gap: 4mm; margin-top: auto; grid-template-columns: repeat(3, 1fr); }
  .tiles.n1 { grid-template-columns: 1fr; } .tiles.n2 { grid-template-columns: 1fr 1fr; }
  .tile { border: 1px solid #1f1c18; padding: 3.5mm; display: flex; flex-direction: column; gap: 2.5mm; }
  .tiles.n1 .tile, .tiles.n2 .tile { flex-direction: row; align-items: flex-start; }
  .tile .qr { width: 34mm; flex: none; }
  .tiles.n3 .tile .qr { width: 32mm; }
  .tile .qr svg { width: 100%; height: auto; display: block; }
  .tile p { margin: 1mm 0 0; font-size: 9pt; line-height: 1.35; color: #3d3730; }
  .tile .url { font-size: 8pt; color: #6b6258; word-break: break-all; }
  .kv { font-size: 9.5pt; display: flex; gap: 2mm; flex-wrap: wrap; }
  .kv span { color: #6b6258; min-width: 16mm; }
  .kv b { font-weight: 700; word-break: break-all; }
  .tools { display: flex; gap: .5rem; justify-content: center; align-items: center; padding: .75rem; background: #1f1c18; color: #f5f0e8; font-size: 14px; flex-wrap: wrap; }
  .tools button, .tools a { font: inherit; padding: .4rem 1rem; border: 1px solid #f5f0e8; background: transparent; color: #f5f0e8; border-radius: 2px; cursor: pointer; text-decoration: none; }
  .tools button.primary { background: #f5f0e8; color: #1f1c18; }
  .tools a[aria-current] { background: #8a4b2a; border-color: #8a4b2a; }
  @media print { body { background: none; } .sheet { margin: 0; box-shadow: none; } .tools { display: none; } }
  @media screen and (max-width: 820px) { .sheet { width: auto; min-height: 0; margin: .75rem; zoom: .55; } }
</style></head><body>
<div class="tools">
  <button type="button" class="primary" id="print">${escHtml(tr(langs[0], 'Drucken'))}</button>
  ${guestLang.LANGS.map(l => `<a href="?lang=${l}"${langs.length === 1 && langs[0] === l ? ' aria-current="page"' : ''}>${l.toUpperCase()}</a>`).join('')}
  <a href="?"${langs.length > 1 ? ' aria-current="page"' : ''}>Alle gewählten</a>
</div>
${pages.join('\n')}
<script>document.getElementById('print').addEventListener('click', () => print());</script>
</body></html>`;
    }

    function registerAdminRoutes(app, apiLimiter) {
        app.get('/api/notfallkarte/settings', apiLimiter, (req, res) => {
            const d = data(req);
            const v = db.getSetting('vermieter') || {};
            const site = getSite();
            res.json({
                success: true, card: d.cfg,
                defaults: { address: site.address || v.adresse || '', host_name: v.name || '', host_phone: v.telefon || '' },
                wifi: d.wifi ? { name: d.wifi.name, perBooking: d.wifi.perBooking, portal: d.wifi.portal, hasPassword: !!d.wifi.password } : null,
                doorEnabled: d.doorEnabled, hasPublicUrl: d.hasPublicUrl
            });
        });

        app.put('/api/notfallkarte/settings', apiLimiter, (req, res) => {
            try {
                res.json({ success: true, card: save(req.body || {}) });
            } catch (e) {
                res.status(400).json({ success: false, error: 'Speichern fehlgeschlagen' });
            }
        });

        app.get('/api/notfallkarte/druck', apiLimiter, async (req, res) => {
            try {
                const want = String(req.query.lang || '');
                const langs = guestLang.LANGS.includes(want) ? [want] : getConfig().langs;
                res.set('Cache-Control', 'no-store');
                res.type('html').send(await render(req, langs));
            } catch (e) {
                console.error('Notfallkarte:', e.message);
                res.status(500).send('Notfallkarte konnte nicht erzeugt werden.');
            }
        });
    }

    return { registerAdminRoutes, getConfig, save };
}

module.exports = createEmergencyCard;
module.exports._test = { parseContact, parseNumbers, tr, TR };
