import crypto from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { sanitizeHtmlToText, sanitizeUrl } from './security.js';

const xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    trimValues: true,
    processEntities: true,
    maxNestedTags: 100,
    allowBooleanAttributes: true,
    parseTagValue: false,
    parseAttributeValue: false,
});

function toArray(val) {
    if (val === null || val === undefined) return [];
    return Array.isArray(val) ? val : [val];
}

function extractText(node) {
    if (node === null || node === undefined) return null;
    if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
        const s = String(node).trim();
        return s || null;
    }
    if (Array.isArray(node)) {
        for (const item of node) {
            const t = extractText(item);
            if (t) return t;
        }
        return null;
    }
    if (typeof node === 'object') {
        if (node['#text'] !== undefined) return extractText(node['#text']);
        if (node['#cdata'] !== undefined) return extractText(node['#cdata']);
        if (node.name !== undefined) return extractText(node.name);
        if (node.title !== undefined) return extractText(node.title);
    }
    return null;
}

function parseIsoDate(raw) {
    const str = extractText(raw);
    if (!str) return null;
    const ms = Date.parse(str);
    if (Number.isNaN(ms)) return null;
    return new Date(ms).toISOString();
}

function sha256(value) {
    return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function extractAtomLink(links, baseUrl, preferredRel = 'alternate') {
    const arr = toArray(links);
    if (arr.length === 0) return null;
    for (const l of arr) {
        if (typeof l === 'string') {
            const u = sanitizeUrl(l, baseUrl);
            if (u) return u;
        } else if (l && typeof l === 'object') {
            const rel = String(l['@_rel'] || 'alternate').toLowerCase();
            if (rel === preferredRel && l['@_href']) {
                const u = sanitizeUrl(l['@_href'], baseUrl);
                if (u) return u;
            }
        }
    }
    if (preferredRel === 'alternate') {
        for (const l of arr) {
            if (l && typeof l === 'object' && l['@_href']) {
                const rel = String(l['@_rel'] || '').toLowerCase();
                if (rel !== 'self' && rel !== 'enclosure') {
                    const u = sanitizeUrl(l['@_href'], baseUrl);
                    if (u) return u;
                }
            }
        }
    }
    return null;
}

function extractCategories(rawCats) {
    const seen = new Set();
    const out = [];
    for (const cat of toArray(rawCats)) {
        let label = null;
        if (typeof cat === 'string') {
            label = cat;
        } else if (cat && typeof cat === 'object') {
            label = cat['@_label'] || cat['@_term'] || extractText(cat);
        }
        const cleaned = sanitizeHtmlToText(label, 120);
        if (cleaned) {
            const key = cleaned.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                out.push(cleaned);
            }
        }
    }
    return out;
}

function buildCanonicalId(rawId, link, feedUrl, title, publishedAt, summary) {
    const explicit = extractText(rawId);
    if (explicit) return explicit.slice(0, 512);
    if (link) return link.slice(0, 512);
    const seed = [feedUrl, title || '', publishedAt || '', (summary || '').slice(0, 120)].join('|');
    return 'sha256:' + sha256(seed);
}

function buildContentHash(title, link, updatedAt, publishedAt) {
    return sha256(JSON.stringify([title || '', link || '', updatedAt || publishedAt || '']));
}

function normalizeRssItem(item, { feedUrl, feedTitle, feedLink, includeFullContent }) {
    const title = sanitizeHtmlToText(extractText(item.title), 400);
    const link = sanitizeUrl(extractText(item.link), feedLink || feedUrl);
    const publishedAt = parseIsoDate(item.pubDate || item['dc:date'] || item.published);
    const updatedAt = parseIsoDate(item['atom:updated'] || item.updated || item.lastBuildDate) || publishedAt;
    const author = sanitizeHtmlToText(
        extractText(item['dc:creator'] || item.author || item.creator),
        200,
    );
    const categories = extractCategories(item.category);

    const rawDesc = extractText(item.description);
    const rawFull = extractText(item['content:encoded'] || item.content);
    const summarySource = includeFullContent ? (rawFull || rawDesc) : (rawDesc || rawFull);
    const summary = sanitizeHtmlToText(summarySource, includeFullContent ? 8000 : 1000);

    let enclosureUrl = null;
    const enc = toArray(item.enclosure)[0];
    if (enc && typeof enc === 'object' && enc['@_url']) {
        enclosureUrl = sanitizeUrl(enc['@_url'], feedLink || feedUrl);
    }
    if (!enclosureUrl) {
        const media = toArray(item['media:content'])[0] || toArray(item['media:thumbnail'])[0];
        if (media && typeof media === 'object' && media['@_url']) {
            enclosureUrl = sanitizeUrl(media['@_url'], feedLink || feedUrl);
        }
    }

    const itemId = buildCanonicalId(item.guid, link, feedUrl, title, publishedAt, summary);
    const contentHash = buildContentHash(title, link, updatedAt, publishedAt);

    return {
        feedUrl,
        feedTitle,
        feedLink,
        itemId,
        title,
        link,
        publishedAt,
        updatedAt,
        author,
        categories,
        summary,
        enclosureUrl,
        contentHash,
    };
}

function normalizeAtomEntry(entry, { feedUrl, feedTitle, feedLink, includeFullContent }) {
    const title = sanitizeHtmlToText(extractText(entry.title), 400);
    const link = extractAtomLink(entry.link, feedLink || feedUrl, 'alternate');
    const publishedAt = parseIsoDate(entry.published || entry.issued || entry.updated);
    const updatedAt = parseIsoDate(entry.updated || entry.modified) || publishedAt;

    let authorRaw = null;
    const firstAuthor = toArray(entry.author)[0];
    if (typeof firstAuthor === 'string') {
        authorRaw = firstAuthor;
    } else if (firstAuthor && typeof firstAuthor === 'object') {
        authorRaw = extractText(firstAuthor.name || firstAuthor.email || firstAuthor);
    }
    const author = sanitizeHtmlToText(authorRaw, 200);
    const categories = extractCategories(entry.category);

    const rawSummary = extractText(entry.summary);
    const rawContent = extractText(entry.content);
    const summarySource = includeFullContent ? (rawContent || rawSummary) : (rawSummary || rawContent);
    const summary = sanitizeHtmlToText(summarySource, includeFullContent ? 8000 : 1000);

    const enclosureUrl = extractAtomLink(entry.link, feedLink || feedUrl, 'enclosure');
    const itemId = buildCanonicalId(entry.id, link, feedUrl, title, publishedAt, summary);
    const contentHash = buildContentHash(title, link, updatedAt, publishedAt);

    return {
        feedUrl,
        feedTitle,
        feedLink,
        itemId,
        title,
        link,
        publishedAt,
        updatedAt,
        author,
        categories,
        summary,
        enclosureUrl,
        contentHash,
    };
}

export function parseFeedXml(xml, feedUrl, { includeFullContent = false } = {}) {
    if (typeof xml !== 'string' || !xml.trim()) {
        throw new Error('Empty XML response.');
    }

    const parsed = xmlParser.parse(xml);
    if (!parsed || typeof parsed !== 'object') {
        throw new Error('Unable to parse feed XML.');
    }

    if (parsed.rss && parsed.rss.channel) {
        const channel = toArray(parsed.rss.channel)[0];
        const feedTitle = sanitizeHtmlToText(extractText(channel.title), 300);
        const feedLink = sanitizeUrl(extractText(channel.link), feedUrl);
        const items = toArray(channel.item).map((item) =>
            normalizeRssItem(item, { feedUrl, feedTitle, feedLink, includeFullContent }),
        );
        return { format: 'rss2', feedTitle, feedLink, items };
    }

    if (parsed.feed) {
        const feed = parsed.feed;
        const feedTitle = sanitizeHtmlToText(extractText(feed.title), 300);
        const feedLink = extractAtomLink(feed.link, feedUrl, 'alternate');
        const items = toArray(feed.entry).map((entry) =>
            normalizeAtomEntry(entry, { feedUrl, feedTitle, feedLink, includeFullContent }),
        );
        return { format: 'atom1', feedTitle, feedLink, items };
    }

    const rdf = parsed['rdf:RDF'] || parsed.RDF;
    if (rdf) {
        const channel = toArray(rdf.channel)[0] || {};
        const feedTitle = sanitizeHtmlToText(extractText(channel.title), 300);
        const feedLink = sanitizeUrl(extractText(channel.link), feedUrl);
        const items = toArray(rdf.item).map((item) =>
            normalizeRssItem(item, { feedUrl, feedTitle, feedLink, includeFullContent }),
        );
        return { format: 'rss1-rdf', feedTitle, feedLink, items };
    }

    throw new Error('Unsupported feed format: expected RSS 2.0, RSS 1.0/RDF, or Atom 1.0 XML.');
}
