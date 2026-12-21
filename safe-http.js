// Requests to addresses that users type in (calendar links, event calendars): only to the public internet.
//
// Without this, a link such as http://10.10.10.1:8006/ or a name that resolves to 127.0.0.1 made the server fetch
// pages in the home network / on the server itself (Proxmox, NAS, router), and the error text told whether a port is
// open. The check runs on every connection (also after redirects and when DNS changes between check and request),
// because the agents below resolve host names themselves and refuse private addresses.
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');

function ipv4Private(ip) {
    const p = ip.split('.').map(Number);
    if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = p;
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) ||   // carrier-grade NAT
        (a === 169 && b === 254) ||             // link-local (cloud metadata)
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 192 && b === 0 && p[2] === 0) ||
        (a === 198 && (b === 18 || b === 19));  // benchmark networks
}

/** true for loopback, private, link-local, multicast and other non-public addresses (IPv4 and IPv6). */
function isPrivateIp(addr) {
    let ip = String(addr || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
    const zone = ip.indexOf('%');
    if (zone >= 0) ip = ip.slice(0, zone);
    const kind = net.isIP(ip);
    if (kind === 4) return ipv4Private(ip);
    if (kind !== 6) return true;
    // IPv4 inside IPv6 (::ffff:127.0.0.1, ::127.0.0.1, 64:ff9b::7f00:1)
    const v4 = ip.match(/(\d+\.\d+\.\d+\.\d+)$/);
    if (v4) return ipv4Private(v4[1]);
    const mapped = ip.match(/^(?:::ffff:|64:ff9b::|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mapped) {
        const hi = parseInt(mapped[1], 16), lo = parseInt(mapped[2], 16);
        return ipv4Private(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    if (ip === '::' || ip === '::1') return true;
    const first = parseInt(ip.split(':')[0] || '0', 16);
    return (first & 0xfe00) === 0xfc00 ||   // fc00::/7 unique local
        (first & 0xffc0) === 0xfe80 ||      // fe80::/10 link-local
        (first & 0xffc0) === 0xfec0 ||      // fec0::/10 site-local (old)
        (first & 0xff00) === 0xff00;        // multicast
}

function blocked(host) {
    return Object.assign(new Error(`Interne Adresse nicht erlaubt (${host})`), { code: 'EBLOCKED' });
}

/** dns.lookup that refuses names pointing to a private address. */
function safeLookup(hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    const opts = typeof options === 'number' ? { family: options } : { ...(options || {}) };
    dns.lookup(hostname, { ...opts, all: true }, (err, addrs) => {
        if (err) return callback(err);
        const list = Array.isArray(addrs) ? addrs : [];
        if (!list.length) return callback(Object.assign(new Error(`Keine Adresse für ${hostname}`), { code: 'ENOTFOUND' }));
        if (list.some(a => isPrivateIp(a.address))) return callback(blocked(hostname));
        if (opts.all) return callback(null, list);
        callback(null, list[0].address, list[0].family);
    });
}

/** Throws for anything but http(s) to a public host name or address. */
function checkUrl(raw) {
    let url;
    try { url = new URL(String(raw)); } catch (e) { throw Object.assign(new Error('Ungültige URL'), { code: 'EBADURL' }); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw Object.assign(new Error('Nur HTTP(S)-URLs erlaubt'), { code: 'EBADURL' });
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost')) throw blocked(host || 'leer');
    if (net.isIP(host) && isPrivateIp(host)) throw blocked(host);
    return url;
}

const agentOptions = { lookup: safeLookup, keepAlive: false };
const httpAgent = new http.Agent(agentOptions);
const httpsAgent = new https.Agent(agentOptions);

/** Options for axios: own agents (checked DNS) + every redirect checked again. */
function axiosOptions(extra = {}) {
    return {
        maxRedirects: 5,
        ...extra,
        httpAgent,
        httpsAgent,
        beforeRedirect: (options) => {
            const target = options.href || `${options.protocol}//${options.hostname || options.host}${options.port ? ':' + options.port : ''}${options.path || '/'}`;
            checkUrl(target);
        }
    };
}

/** GET to a public address only (axios instance passed in). */
function get(axios, url, extra = {}) {
    checkUrl(url);
    return axios.get(url, axiosOptions(extra));
}

module.exports = { isPrivateIp, checkUrl, safeLookup, axiosOptions, get, httpAgent, httpsAgent };
