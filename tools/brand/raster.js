// PNG icons from the SVGs that build.py writes. Needs Playwright with Chromium.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const jobs = [
    ['tools/brand/out/icon.svg', 'public/icons/icon-512.png', 512],
    ['tools/brand/out/icon.svg', 'public/icons/icon-192.png', 192],
    ['tools/brand/out/icon.svg', 'public/icons/apple-touch-icon.png', 180],
    ['tools/brand/out/icon.svg', 'guest-site/apple-touch-icon.png', 180],
    ['public/icons/favicon.svg', 'public/icons/favicon-32.png', 32],
    ['tools/brand/out/badge.svg', 'public/icons/badge-96.png', 96],
];
(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const [src, dst, size] of jobs) {
        const svg = fs.readFileSync(path.join(root, src), 'utf8').replace(/width="[^"]+" height="[^"]+"/, `width="${size}" height="${size}"`);
        await page.setViewportSize({ width: size, height: size });
        await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
        await page.screenshot({ path: path.join(root, dst), omitBackground: true });
        console.log('wrote', dst);
    }
    await browser.close();
})();
