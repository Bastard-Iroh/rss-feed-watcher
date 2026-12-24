export const MAX_STATE_ITEMS = 50000;

export function sanitizeStoreName(name) {
    const cleaned = String(name || '')
        .trim()
        .replace(/[^a-zA-Z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 63);
    return cleaned || 'rss-feed-watcher-state';
}

export function sanitizeStateKey(key) {
    const cleaned = String(key || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 128);
    return cleaned || 'SEEN_ITEMS';
}

export async function loadSeenState(store, stateKey) {
    const raw = await store.getValue(stateKey);
    if (!raw || typeof raw !== 'object' || typeof raw.items !== 'object' || raw.items === null) {
        return {
            version: 1,
            updatedAt: null,
            items: {},
        };
    }
    return {
        version: 1,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
        items: { ...raw.items },
    };
}

export function pruneSeenState(state, maxItems = MAX_STATE_ITEMS) {
    const entries = Object.entries(state.items);
    if (entries.length <= maxItems) return 0;

    entries.sort((a, b) => {
        const aTime = Date.parse(a[1]?.lastSeen || a[1]?.firstSeen || '') || 0;
        const bTime = Date.parse(b[1]?.lastSeen || b[1]?.firstSeen || '') || 0;
        return aTime - bTime;
    });

    const removeCount = entries.length - maxItems;
    for (let i = 0; i < removeCount; i += 1) {
        delete state.items[entries[i][0]];
    }
    return removeCount;
}

export async function saveSeenState(store, stateKey, state) {
    const pruned = pruneSeenState(state, MAX_STATE_ITEMS);
    state.updatedAt = new Date().toISOString();
    await store.setValue(stateKey, state);
    return pruned;
}
