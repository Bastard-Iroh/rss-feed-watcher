import { Actor, log } from 'apify';
import { safeFetchXml } from './security.js';
import { parseFeedXml } from './parser.js';
import {
    loadSeenState,
    sanitizeStateKey,
    sanitizeStoreName,
    saveSeenState,
} from './state.js';

const FREE_MAX_FEEDS = 2;
const FREE_MAX_ITEMS = 20;

function normalizeKeywordList(list) {
    if (!Array.isArray(list)) return [];
    return list
        .map((k) => String(k || '').trim().toLowerCase())
        .filter(Boolean);
}

function matchesKeywords(item, includeKeywords, excludeKeywords) {
    if (includeKeywords.length === 0 && excludeKeywords.length === 0) {
        return true;
    }
    const haystack = [
        item.title || '',
        item.summary || '',
        ...(Array.isArray(item.categories) ? item.categories : []),
    ]
        .join(' ')
        .toLowerCase();

    if (includeKeywords.length > 0 && !includeKeywords.some((kw) => haystack.includes(kw))) {
        return false;
    }
    if (excludeKeywords.length > 0 && excludeKeywords.some((kw) => haystack.includes(kw))) {
        return false;
    }
    return true;
}

function isWithinLookback(item, cutoffMs) {
    if (!cutoffMs) return true;
    const rawDate = item.updatedAt || item.publishedAt;
    if (!rawDate) return true;
    const ts = Date.parse(rawDate);
    if (Number.isNaN(ts)) return true;
    return ts >= cutoffMs;
}

await Actor.init();

const isPaying = process.env.APIFY_USER_IS_PAYING === '1';
const input = (await Actor.getInput()) || {};

const rawFeeds = Array.isArray(input.feedUrls)
    ? input.feedUrls.map((u) => String(u || '').trim()).filter(Boolean)
    : [];

if (rawFeeds.length === 0) {
    await Actor.fail('Input "feedUrls" must contain at least one public RSS or Atom feed URL.');
}

const dedupedFeeds = [...new Set(rawFeeds)];
const requestedOnlyNew = input.onlyNew !== false;
const detectUpdates = input.detectUpdates === true;
const includeKeywords = normalizeKeywordList(input.keywords);
const excludeKeywords = normalizeKeywordList(input.excludeKeywords);
const lookbackHours = Math.max(0, Number.parseInt(input.lookbackHours ?? 0, 10) || 0);
const maxItemsPerFeed = Math.min(500, Math.max(1, Number.parseInt(input.maxItemsPerFeed ?? 50, 10) || 50));
const requestedMaxTotal = Math.min(2000, Math.max(1, Number.parseInt(input.maxTotalItems ?? 200, 10) || 200));
const includeFullContent = input.includeFullContent === true;
const requestTimeoutMs = Math.min(60, Math.max(5, Number.parseInt(input.requestTimeoutSecs ?? 20, 10) || 20)) * 1000;

const effectiveFeeds = isPaying ? dedupedFeeds : dedupedFeeds.slice(0, FREE_MAX_FEEDS);
const effectiveMaxTotal = isPaying ? requestedMaxTotal : Math.min(requestedMaxTotal, FREE_MAX_ITEMS);
const effectiveOnlyNew = isPaying ? requestedOnlyNew : false;
const freeGateApplied = !isPaying;

if (freeGateApplied) {
    const notice =
        'Free-plan preview active: capped at 2 feeds, 20 items max, and stateless preview mode (saved Only-New deduplication requires a paid Apify plan).';
    log.warning(notice, {
        requestedFeeds: dedupedFeeds.length,
        evaluatedFeeds: effectiveFeeds.length,
        maxTotalItems: effectiveMaxTotal,
    });
    await Actor.setStatusMessage(notice);
}

const stateStoreName = sanitizeStoreName(input.stateStoreName);
const stateKey = sanitizeStateKey(input.stateKey);
let stateStore = null;
let seenState = { version: 1, updatedAt: null, items: {} };
let stateDirty = false;

if (effectiveOnlyNew) {
    stateStore = await Actor.openKeyValueStore(stateStoreName);
    seenState = await loadSeenState(stateStore, stateKey);
    log.info('Loaded stateful deduplication store.', {
        stateStoreName,
        stateKey,
        trackedItems: Object.keys(seenState.items).length,
    });
}

let persisting = false;
async function persistStateIfNeeded(reason) {
    if (!effectiveOnlyNew || !stateStore || !stateDirty || persisting) return;
    persisting = true;
    try {
        const pruned = await saveSeenState(stateStore, stateKey, seenState);
        stateDirty = false;
        log.info('Saved deduplication state.', {
            reason,
            stateStoreName,
            stateKey,
            trackedItems: Object.keys(seenState.items).length,
            pruned,
        });
    } catch (err) {
        log.error('Failed to persist deduplication state.', { reason, error: err.message });
    } finally {
        persisting = false;
    }
}

Actor.on('aborting', async () => {
    await persistStateIfNeeded('aborting');
});
Actor.on('migrating', async () => {
    await persistStateIfNeeded('migrating');
});

const cutoffMs = lookbackHours > 0 ? Date.now() - lookbackHours * 3600 * 1000 : null;
const summary = {
    startedAt: new Date().toISOString(),
    finishedAt: null,
    isPaying,
    freeGateApplied,
    onlyNew: effectiveOnlyNew,
    detectUpdates: effectiveOnlyNew && detectUpdates,
    feedsRequested: dedupedFeeds.length,
    feedsEvaluated: 0,
    feedsFailed: 0,
    itemsEmitted: 0,
    itemsNew: 0,
    itemsUpdated: 0,
    skippedSeen: 0,
    skippedKeywords: 0,
    skippedLookback: 0,
    chargeLimitReached: false,
    charges: {
        feedCheck: 0,
        feedItem: 0,
    },
    feeds: [],
};

for (const feedUrl of effectiveFeeds) {
    if (summary.itemsEmitted >= effectiveMaxTotal || summary.chargeLimitReached) {
        break;
    }

    const fetchedAt = new Date().toISOString();
    const feedReport = {
        feedUrl,
        format: null,
        feedTitle: null,
        status: 'ok',
        totalParsed: 0,
        emitted: 0,
        skippedSeen: 0,
        error: null,
    };

    try {
        const { finalUrl, xml } = await safeFetchXml(feedUrl, requestTimeoutMs);
        const parsed = parseFeedXml(xml, finalUrl, { includeFullContent });
        feedReport.format = parsed.format;
        feedReport.feedTitle = parsed.feedTitle;
        feedReport.totalParsed = parsed.items.length;

        summary.feedsEvaluated += 1;

        const feedCharge = await Actor.charge({ eventName: 'feed-check', count: 1 });
        summary.charges.feedCheck += 1;
        if (feedCharge?.eventChargeLimitReached) {
            summary.chargeLimitReached = true;
            log.warning('Charge limit reached after feed-check; stopping cleanly.', { feedUrl });
            summary.feeds.push(feedReport);
            break;
        }

        for (const item of parsed.items) {
            if (feedReport.emitted >= maxItemsPerFeed || summary.itemsEmitted >= effectiveMaxTotal) {
                break;
            }

            if (!isWithinLookback(item, cutoffMs)) {
                summary.skippedLookback += 1;
                continue;
            }

            if (!matchesKeywords(item, includeKeywords, excludeKeywords)) {
                summary.skippedKeywords += 1;
                continue;
            }

            let changeType = 'new';
            if (effectiveOnlyNew) {
                const existing = seenState.items[item.itemId];
                if (existing) {
                    existing.lastSeen = fetchedAt;
                    stateDirty = true;
                    if (detectUpdates && existing.hash !== item.contentHash) {
                        changeType = 'updated';
                    } else {
                        feedReport.skippedSeen += 1;
                        summary.skippedSeen += 1;
                        continue;
                    }
                }
            }

            const record = {
                feedUrl: item.feedUrl,
                feedTitle: item.feedTitle,
                feedLink: item.feedLink,
                itemId: item.itemId,
                title: item.title,
                link: item.link,
                publishedAt: item.publishedAt,
                updatedAt: item.updatedAt,
                author: item.author,
                categories: item.categories,
                summary: item.summary,
                enclosureUrl: item.enclosureUrl,
                changeType,
                fetchedAt,
            };

            await Actor.pushData(record);

            if (effectiveOnlyNew) {
                const prev = seenState.items[item.itemId];
                seenState.items[item.itemId] = {
                    firstSeen: prev?.firstSeen || fetchedAt,
                    lastSeen: fetchedAt,
                    hash: item.contentHash,
                };
                stateDirty = true;
            }

            feedReport.emitted += 1;
            summary.itemsEmitted += 1;
            if (changeType === 'updated') {
                summary.itemsUpdated += 1;
            } else {
                summary.itemsNew += 1;
            }

            const itemCharge = await Actor.charge({ eventName: 'feed-item', count: 1 });
            summary.charges.feedItem += 1;
            if (itemCharge?.eventChargeLimitReached) {
                summary.chargeLimitReached = true;
                log.warning('Charge limit reached after feed-item; stopping cleanly.', {
                    feedUrl,
                    itemsEmitted: summary.itemsEmitted,
                });
                break;
            }
        }

        log.info('Processed feed.', {
            feedUrl,
            format: feedReport.format,
            parsed: feedReport.totalParsed,
            emitted: feedReport.emitted,
            skippedSeen: feedReport.skippedSeen,
        });
    } catch (err) {
        feedReport.status = 'error';
        feedReport.error = err.message;
        summary.feedsFailed += 1;
        log.error('Failed to fetch or parse feed.', { feedUrl, error: err.message });
    }

    summary.feeds.push(feedReport);
}

await persistStateIfNeeded('completion');

summary.finishedAt = new Date().toISOString();
await Actor.setValue('RUN_SUMMARY', summary);

const statusParts = [
    'Checked ' + summary.feedsEvaluated + '/' + effectiveFeeds.length + ' feed(s)',
    'emitted ' + summary.itemsEmitted + ' item(s)',
];
if (effectiveOnlyNew) {
    statusParts.push('skipped ' + summary.skippedSeen + ' previously seen');
}
if (freeGateApplied) {
    statusParts.push('free-plan preview (max 2 feeds, 20 items, stateless)');
}
if (summary.chargeLimitReached) {
    statusParts.push('stopped at charge limit');
}
const finalMessage = statusParts.join(' | ');
log.info(finalMessage);
await Actor.setStatusMessage(finalMessage);

await Actor.exit();
