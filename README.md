# RSS & Atom Feed Watcher: Track Only New Posts with Feed Monitoring

**Monitor RSS and Atom feeds and receive only brand-new (or updated) posts.** Give this Actor one or more public **RSS 2.0**, **RSS 1.0/RDF**, or **Atom 1.0** feed URLs, add optional keyword filters, and schedule it hourly or daily. It remembers every item it has already returned in a saved Apify Key-Value Store, so later runs **extract only new feed items** and skip duplicates.

Built by **Dylan Hersch** (**WebExtract**). It uses pure HTTP/XML/JSON, needs no API key and no browser, and runs at 128–256 MB. It suits news and advisory monitoring, content alerts, automation workflows (Zapier, Make, n8n, webhooks), and AI agent pipelines.

---

## Sample Output (real item from the CISA advisories feed)

```json
{
  "feedUrl": "https://www.cisa.gov/cybersecurity-advisories/all.xml",
  "feedTitle": "All CISA Advisories",
  "feedLink": "https://www.cisa.gov/",
  "itemId": "/node/26007",
  "title": "CISA Adds Four Known Exploited Vulnerabilities to Catalog",
  "link": "https://www.cisa.gov/news-events/alerts/2026/12/23/cisa-adds-four-known-exploited-vulnerabilities-catalog",
  "publishedAt": "2026-12-23T12:00:00.000Z",
  "updatedAt": "2026-12-23T12:00:00.000Z",
  "author": "CISA",
  "categories": [],
  "summary": "CISA has added four new vulnerabilities to its Known Exploited Vulnerabilities (KEV) Catalog , based on evidence of active exploitation. ...",
  "enclosureUrl": null,
  "changeType": "new",
  "fetchedAt": "2026-12-24T03:47:37.109Z"
}
```

The `summary` above is shortened for display. The Actor returns a sanitized plain-text excerpt of up to 1,000 characters, or up to 8,000 characters of full content with `includeFullContent: true`.

## Pricing (Pay-Per-Event) and Run-Cost Examples

Pricing is flat on every Apify plan. You pay for feeds checked and new items returned:

| Event | Price (USD) | When it is charged |
| --- | ---: | --- |
| `apify-actor-start` | `$0.00005` | Once per run, when the Actor starts |
| `feed-check` | `$0.002` | Once per feed successfully fetched and parsed, even if no new items match |
| `feed-item` *(primary)* | `$0.001` | Once per new or updated item written to the dataset |

| Example run | Calculation | Approx. cost |
| --- | --- | ---: |
| Hourly check, 2 feeds, 0 new items | 0.00005 + 2 × 0.002 | **$0.00405** |
| Daily check, 2 feeds, 10 new items | 0.00005 + 2 × 0.002 + 10 × 0.001 | **$0.01405** |
| Hourly check, 10 feeds, 5 new items | 0.00005 + 10 × 0.002 + 5 × 0.001 | **$0.02505** |

With `onlyNew: true` on a paid plan, items already returned are skipped and not charged as `feed-item`.

## Copy-Paste Input Example (scheduled "only what's new" monitoring)

```json
{
  "feedUrls": [
    "https://www.cisa.gov/cybersecurity-advisories/all.xml",
    "https://www.githubstatus.com/history.atom"
  ],
  "onlyNew": true,
  "detectUpdates": false,
  "keywords": [],
  "excludeKeywords": [],
  "lookbackHours": 0,
  "maxItemsPerFeed": 50,
  "maxTotalItems": 200
}
```

---

## Why This Feed Watcher?

Most RSS readers return the whole feed on every run, so you have to build and maintain your own deduplication. This Actor handles that for you:

- **Stateful "only what's new" deduplication (`onlyNew: true`):** Remembers every returned item ID (RSS `<guid>`, Atom `<id>`, normalized `<link>`, or a SHA-256 fallback) in a named Apify Key-Value Store, so scheduled runs return no duplicates.
- **Optional update tracking (`detectUpdates: true`):** Returns a previously seen item again with `changeType: "updated"` when its title, link, or updated timestamp changes.
- **RSS & Atom extraction into one schema:** Parses RSS 2.0, RSS 1.0/RDF, and Atom 1.0 into the same normalized JSON fields.
- **Keyword filtering:** Case-insensitive `keywords`, `excludeKeywords`, and `lookbackHours`.
- **Safe and lightweight:** Accepts only public HTTP/HTTPS URLs (private, loopback, and link-local addresses are rejected), strips HTML and scripts from summaries, and prunes saved state above 50,000 items.
- **Run summary:** Every run writes a `RUN_SUMMARY` JSON record to the default Key-Value Store with per-feed status, parsed and returned counts, duplicates skipped, and charge counts.

## Input Reference

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `feedUrls` | `string[]` | CISA advisories + GitHub status | One or more public RSS or Atom feed URLs. Duplicates are removed. |
| `onlyNew` | `boolean` | `true` | Return only items not returned before, using saved state (paid plans). |
| `detectUpdates` | `boolean` | `false` | Also return previously seen items whose title, link, or updated time changed. |
| `stateStoreName` | `string` | `"rss-feed-watcher-state"` | Named Key-Value Store for seen item IDs. |
| `stateKey` | `string` | `"SEEN_ITEMS"` | Key inside the state store. Use different keys for independent watchlists. |
| `keywords` | `string[]` | `[]` | Item must match at least one keyword in title, summary, or categories. |
| `excludeKeywords` | `string[]` | `[]` | Items matching any of these are skipped. |
| `lookbackHours` | `integer` | `0` | Skip items older than this many hours (`0` disables). |
| `maxItemsPerFeed` | `integer` | `50` | Maximum items returned from one feed per run (1–500). |
| `maxTotalItems` | `integer` | `200` | Maximum items across all feeds per run (1–2000). |
| `includeFullContent` | `boolean` | `false` | Put sanitized full feed content (up to 8,000 chars) in `summary`. |
| `requestTimeoutSecs` | `integer` | `20` | HTTP timeout per feed request (5–60 seconds). |

## Output Schema

| Field | Description |
| --- | --- |
| `feedUrl`, `feedTitle`, `feedLink` | Source feed URL, title, and site link |
| `itemId` | Stable item ID used for deduplication |
| `title`, `link` | Item title and URL |
| `publishedAt`, `updatedAt` | ISO 8601 timestamps (may be `null`) |
| `author` | Item author, if provided |
| `categories` | Item categories or tags |
| `summary` | Sanitized plain-text summary or full content |
| `enclosureUrl` | Enclosure (e.g. podcast audio) URL, if any |
| `changeType` | `new` or `updated` |
| `fetchedAt` | ISO 8601 UTC time the feed was fetched |

## Free Apify Plan Preview

Users on the Apify Free plan can test the Actor with a preview:
- Maximum **2 feeds** evaluated per run
- Maximum **20 items** returned per run
- **Stateless preview mode** (`onlyNew` Key-Value Store deduplication is disabled on free-plan runs)

Upgrade to any paid Apify plan for more feeds, full item limits, and persistent "only what's new" deduplication.

---

## FAQ: RSS & Atom Feed Monitoring

**How do I get only new RSS items on each scheduled run?**
Keep `onlyNew: true` (the default) on a paid Apify plan and schedule the Actor hourly or daily. Seen item IDs are saved in the `rss-feed-watcher-state` Key-Value Store under `SEEN_ITEMS`, and later runs skip them. The first run returns the current items in each feed (subject to your limits).

**Which feed formats are supported?**
RSS 2.0, RSS 1.0/RDF, and Atom 1.0 over public HTTP/HTTPS URLs.

**Do I need an API key or login?**
No. The Actor reads public feeds only and needs no API key. Feeds that require authentication are not supported.

**How does deduplication work?**
Each item is identified by its RSS `<guid>`, Atom `<id>`, normalized link, or a SHA-256 fallback. Saved state is pruned when it grows past 50,000 items. Use a different `stateKey` (or `stateStoreName`) to keep separate monitors independent.

**Can I detect when a feed item is edited?**
Yes. Set `detectUpdates: true` to return previously seen items again with `changeType: "updated"` when their title, link, or updated timestamp changes.

**What happens if a feed fails?**
The error is recorded for that feed in `RUN_SUMMARY`, and the other feeds are still processed. A feed that cannot be fetched or parsed is not counted in `feedsEvaluated`.

**Are there rate limits?**
The Actor fetches each feed once per run. `requestTimeoutSecs` controls the per-feed timeout. Very frequent schedules depend on the feed host's own limits.

**What are the free-plan limits?**
Free Apify accounts get at most 2 feeds and 20 items per run, and saved deduplication is disabled.

**What does the output look like?**
One normalized JSON object per new or updated item with the fields in the Output Schema above. Export it as JSON, CSV, Excel, or XML, or send it to webhooks, Zapier, Make, n8n, or AI agents.

**How much does a run cost?**
`$0.00005` per start + `$0.002` per feed checked + `$0.001` per new or updated item. See the run-cost examples above.

---

## Support & Feedback

Have a feed format edge case or feature request? Open an issue on the Actor page.
