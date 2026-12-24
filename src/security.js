import dns from 'node:dns/promises';
import net from 'node:net';

const MAX_REDIRECTS = 5;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB safety cap
const USER_AGENT = 'WebExtract-RSS-Feed-Watcher/0.1 (+https://apify.com/webextract/rss-feed-watcher)';

function isPrivateIpv4(ip) {
    const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
        return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
}

function isPrivateIp(rawIp) {
    const ip = String(rawIp || '').trim().toLowerCase();
    const version = net.isIP(ip);
    if (version === 4) return isPrivateIpv4(ip);
    if (version === 6) {
        if (ip === '::' || ip === '::1') return true;
        if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
        if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
            return true;
        }
        if (ip.startsWith('ff')) return true;
        const v4MappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
        if (v4MappedDotted) return isPrivateIpv4(v4MappedDotted[1]);
        const v4MappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
        if (v4MappedHex) {
            const hi = Number.parseInt(v4MappedHex[1], 16);
            const lo = Number.parseInt(v4MappedHex[2], 16);
            const ipv4 = [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join('.');
            return isPrivateIpv4(ipv4);
        }
        return false;
    }
    return true;
}

export async function validatePublicUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
        throw new Error('Feed URL must be a non-empty string.');
    }
    let parsed;
    try {
        parsed = new URL(rawUrl.trim());
    } catch {
        throw new Error('Invalid feed URL: ' + rawUrl);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Unsupported URL protocol "' + parsed.protocol + '". Only http and https are allowed.');
    }
    if (parsed.username || parsed.password) {
        throw new Error('URLs with embedded credentials are not allowed.');
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (
        !hostname ||
        hostname === 'localhost' ||
        hostname.endsWith('.localhost') ||
        hostname.endsWith('.local') ||
        hostname.endsWith('.internal') ||
        hostname === 'metadata.google.internal'
    ) {
        throw new Error('Blocked non-public hostname: ' + hostname);
    }

    if (net.isIP(hostname)) {
        if (isPrivateIp(hostname)) {
            throw new Error('Blocked private or loopback IP address: ' + hostname);
        }
        return parsed.toString();
    }

    let records;
    try {
        records = await dns.lookup(hostname, { all: true });
    } catch (err) {
        throw new Error('DNS lookup failed for "' + hostname + '": ' + err.message);
    }
    if (!Array.isArray(records) || records.length === 0) {
        throw new Error('DNS lookup returned no addresses for "' + hostname + '".');
    }
    for (const rec of records) {
        if (isPrivateIp(rec.address)) {
            throw new Error('Blocked hostname "' + hostname + '" resolving to private or loopback IP.');
        }
    }

    return parsed.toString();
}

export async function safeFetchXml(rawUrl, timeoutMs = 20000, maxBytes = DEFAULT_MAX_BYTES) {
    let currentUrl = await validatePublicUrl(rawUrl);

    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let response;
        try {
            response = await fetch(currentUrl, {
                method: 'GET',
                redirect: 'manual',
                signal: controller.signal,
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
                },
            });
        } catch (err) {
            clearTimeout(timer);
            if (err && err.name === 'AbortError') {
                throw new Error('Request timed out after ' + Math.round(timeoutMs / 1000) + 's');
            }
            throw err;
        }

        if (response.status >= 300 && response.status < 400) {
            clearTimeout(timer);
            const location = response.headers.get('location');
            if (!location) {
                throw new Error('HTTP ' + response.status + ' redirect without Location header');
            }
            if (redirectCount === MAX_REDIRECTS) {
                throw new Error('Exceeded maximum redirects (' + MAX_REDIRECTS + ')');
            }
            const nextUrl = new URL(location, currentUrl).toString();
            currentUrl = await validatePublicUrl(nextUrl);
            continue;
        }

        if (!response.ok) {
            clearTimeout(timer);
            throw new Error(('HTTP ' + response.status + ' ' + (response.statusText || '')).trim());
        }

        const contentLength = Number.parseInt(response.headers.get('content-length') || '0', 10);
        if (contentLength > maxBytes) {
            clearTimeout(timer);
            throw new Error('Feed response exceeds maximum allowed size (' + maxBytes + ' bytes)');
        }

        try {
            const reader = response.body?.getReader();
            if (!reader) {
                const text = await response.text();
                clearTimeout(timer);
                if (Buffer.byteLength(text, 'utf8') > maxBytes) {
                    throw new Error('Feed response exceeds maximum allowed size (' + maxBytes + ' bytes)');
                }
                return { finalUrl: currentUrl, xml: text };
            }

            const chunks = [];
            let totalBytes = 0;
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                totalBytes += value.byteLength;
                if (totalBytes > maxBytes) {
                    await reader.cancel();
                    throw new Error('Feed response exceeds maximum allowed size (' + maxBytes + ' bytes)');
                }
                chunks.push(value);
            }
            clearTimeout(timer);
            const xml = Buffer.concat(chunks).toString('utf8');
            return { finalUrl: currentUrl, xml };
        } catch (err) {
            clearTimeout(timer);
            throw err;
        }
    }

    throw new Error('Failed to fetch feed after redirects.');
}

const NAMED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    mdash: '\u2014',
    ndash: '\u2013',
    hellip: '\u2026',
    lsquo: '\u2018',
    rsquo: '\u2019',
    ldquo: '\u201C',
    rdquo: '\u201D',
};

function decodeEntities(str) {
    return str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity) => {
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const code = Number.parseInt(entity.slice(2), 16);
            if (code >= 0x20 && code <= 0x10ffff) return String.fromCodePoint(code);
            return ' ';
        }
        if (entity.startsWith('#')) {
            const code = Number.parseInt(entity.slice(1), 10);
            if (code >= 0x20 && code <= 0x10ffff) return String.fromCodePoint(code);
            return ' ';
        }
        const lower = entity.toLowerCase();
        return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : match;
    });
}

export function sanitizeHtmlToText(input, maxLen = 1000) {
    if (input === null || input === undefined) return null;
    let text = String(input);
    if (!text.trim()) return null;

    if (text.includes('&lt;') || text.includes('&#60;')) {
        text = decodeEntities(text);
    }

    text = text.replace(/<(script|style|noscript|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    text = text.replace(/<\/?(p|div|br|li|ul|ol|h[1-6]|tr|td|th|blockquote|pre|hr)\b[^>]*>/gi, ' ');
    text = text.replace(/<[^>]+>/g, ' ');
    text = decodeEntities(text);
    text = text.replace(/\s+/g, ' ').trim();

    if (!text) return null;
    if (maxLen > 0 && text.length > maxLen) {
        return text.slice(0, maxLen - 1).trimEnd() + '\u2026';
    }
    return text;
}

export function sanitizeUrl(rawUrl, baseUrl = null) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
    try {
        const parsed = baseUrl ? new URL(rawUrl.trim(), baseUrl) : new URL(rawUrl.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.toString();
    } catch {
        return null;
    }
}
