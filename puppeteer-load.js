// Puppeteer for the PDFs (invoices, booking sheets, reports).
// Puppeteer 26 is an ES module and needs Node.js 22.12 or newer to be loaded with require(). On an older Node the
// app must not stop: then the Puppeteer 24 that whatsapp-web.js brings along is used (with its own browser).
let puppeteer;
try {
    puppeteer = require('puppeteer');
    if (puppeteer && typeof puppeteer.launch !== 'function' && puppeteer.default) puppeteer = puppeteer.default;
    if (!puppeteer || typeof puppeteer.launch !== 'function') throw new Error('puppeteer.launch fehlt');
} catch (e) {
    console.warn(`⚠️ Puppeteer 26 lässt sich nicht laden (${e.message}). Node.js ${process.version}; empfohlen ist 22.12 oder neuer. `
        + 'PDFs nutzen ersatzweise das Puppeteer von whatsapp-web.js.');
    const wa = require.resolve('whatsapp-web.js');
    puppeteer = require(require.resolve('puppeteer', { paths: [wa] }));
}
module.exports = puppeteer;
