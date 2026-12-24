# RSS & Atom Feed Watcher (Only What's New)

Monitor public **RSS 2.0**, **RSS 1.0/RDF**, and **Atom 1.0** feeds on an hourly or daily schedule and receive **only brand-new (or updated) posts**.

Built by **WebExtract** (Dylan Hersch) as a fast, lightweight, pure HTTP/XML/JSON Actor (128-256 MB memory, no browser overhead) designed for scheduled alerts, automation workflows (Zapier, Make, n8n, webhooks), and AI agent pipelines.

## Why This Watcher?

Most RSS readers return the entire feed on every run, forcing you to build and maintain your own deduplication database. **RSS & Atom Feed Watcher** solves that out of the box:

- **Stateful "Only What's New" Deduplication (`onlyNew: true`):** Remembers every previously emitted item ID (canonical RSS `<guid>`, Atom `<id>`, normalized `<link>`, or SHA-256 fallback) in a named Apify Key-Value Store so scheduled runs emit **no duplicates**.
- **Optional Update Detection (`detectUpdates: true`):** Re-emits a previously seen item with `changeType: "updated"` if its title, link, or updated timestamp changes.
- **Multi-Format Support:** Parses RSS 2.0, RSS 1.0/RDF, and Atom 1.0 into one clean, normalized JSON schema.
- **Built-In Filtering:** Filter by case-insensitive include `keywords`, `excludeKeywords`, and `lookbackHours`.
- **Safe & Lightweight:** Validates public HTTP/HTTPS URLs (rejects loopback/private/link-local addresses), safely strips HTML/scripts from summaries, and auto-prunes state above 50,000 items.

## Pay-Per-Event Pricing

Simple, flat pricing across all Apify plan tiers -- you only pay for feeds checked and new items emitted:

| Event | Price (USD) | When Charged |
| --- | --- | --- |
| `apify-actor-start` | `$0.00005` | Once per Actor run start |
| `feed-check` | `$0.002` | Once per feed evaluated (even when 0 new items match) |
| `feed-item` | `$0.001` | Once per new or updated item written to the dataset |

## Free Apify Plan Preview

Users on the Apify Free plan can test the Actor immediately with a clean preview:
- Maximum **2 feeds** evaluated per run
- Maximum **20 items** returned per run
- **Stateless preview mode** (`onlyNew` Key-Value Store deduplication is disabled on free-plan runs)

Upgrade to any paid Apify plan to unlock unlimited feeds, full item limits, and persistent "Only What's New" Key-Value Store deduplication.

## Example Input

```json
{
  "feedUrls": [
    "https://www.cisa.gov/cybersecurity-advisories/all.xml",
    "https://www.githubstatus.com/history.atom"
  ],
  "onlyNew": true,
  "detectUpdates": false,
  "stateStoreName": "rss-feed-watcher-state",
  "stateKey": "SEEN_ITEMS",
  "keywords": [],
  "excludeKeywords": [],
  "lookbackHours": 0,
  "maxItemsPerFeed": 50,
  "maxTotalItems": 200,
  "includeFullContent": false
}
```

## Example Output Item

```json
{
  "feedUrl": "https://www.cisa.gov/cybersecurity-advisories/all.xml",
  "feedTitle": "All CISA Advisories",
  "feedLink": "https://www.cisa.gov/",
  "itemId": "https://www.cisa.gov/news-events/ics-advisories/icsa-26-001-01",
  "title": "Example Security Advisory",
  "link": "https://www.cisa.gov/news-events/ics-advisories/icsa-26-001-01",
  "publishedAt": "2026-12-23T12:00:00.000Z",
  "updatedAt": "2026-12-23T12:00:00.000Z",
  "author": "CISA",
  "categories": ["ICS Advisory"],
  "summary": "Sanitized plain-text excerpt of the advisory.",
  "enclosureUrl": null,
  "changeType": "new",
  "fetchedAt": "2026-12-23T15:00:00.000Z"
}
```

## Run Summary

Every run also writes a structured `RUN_SUMMARY` JSON record to the default Key-Value Store with per-feed status, parsed counts, emitted counts, duplicates skipped, and charge counts.

## Support & Feedback

Have a feed format edge case or feature request? Open an issue on the Actor page.
