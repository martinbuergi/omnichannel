# Omnichannel

Prototype of a [DA](https://da.live) app that manages the relationship between a **web page** and the **channel content generated from it** (email, mobile app, …), and tells authors when that content is out of date.

Variations are created by Coworker skills (`push-to-email`, `push-to-app`). The app **starts** them (Create / update), **stores the link** and **watches it**.

```
 page /index.html ──(skill: push-to-email)──▶ /omnichannel/email/index.html
   hp-hero  ◀───────────── link (hash per block) ──────────────┘
   hp-stats
   hp-cta.banner
```

## What it does

1. **Discover**: lists every Structured Content document under `/omnichannel/**` that names a `sourcePage` (written by the skills), and the page blocks it was generated from (`order` / `sourceBlock` in the doc).
2. **Link**: stores a snapshot (hash + text) of each source block and of the channel doc in `/.da/omni/links.json`.
3. **Check**: compares the snapshot with the current page and doc:

| Status | Meaning | Action |
|---|---|---|
| In sync | Nothing changed since the last sync | – |
| Source changed | A block the doc was generated from changed on the page | **Re-sync** (prompt for the skill), **Compare**, **Accept** |
| Edited in channel | Someone edited the channel doc by hand | Accept, or Re-sync to overwrite |
| Both changed | Page and doc changed (e.g. after a re-sync) | Compare, Accept |
| Local edits | Accepted by hand: the doc is kept as is and differs from what the skill would generate | **Sync from source** (re-runs the skill), Unlink |
| Source missing | Page or one of its blocks was deleted | Unlink / Forget |
| Channel doc missing | The doc was deleted | Forget |
| Unlinked | Detached on purpose; no longer tracked | Relink |
| Not linked yet | Doc found, no relationship stored | Link |

Edits to blocks a doc does **not** use (e.g. pricing) don't make it stale.

A **Filter source pages** text field (full app only) narrows the list to pages whose path contains the text.

**Re-sync** builds a prompt (`Use the push-to-email skill to update the email channel from page / …`) and sends it to the Coworker chat (`actions.setPrompt`) or copies it to the clipboard. After the skill ran, press **Check again**; the skill re-registers the link, which clears *Local edits*.

## Create / update channel content

A **Create / update…** dropdown sits on every source page group, and in the toolbar. In the full app the toolbar dropdown uses the page typed in the field next to it. In the editor panel there is just one dropdown, for the page that is open, and the panel lists only that page's channel docs. **Create / update all** sends one prompt that runs every channel's skill for the page, one after another. Picking a single channel sends a prompt for that channel's skill to the Coworker chat (or copies it): *create* if the page has no doc for that channel yet, *update* (overwrite the existing doc) if it does. The skills register the link themselves (see below), so afterwards just press **Check again**.

Channels come from a DA sheet `/.da/omni/channels.json` (`https://da.live/sheet#/<org>/<site>/.da/omni/channels`):

| name | skill | prompt (optional) |
|---|---|---|
| app | push-to-app | |
| email | push-to-email | |

`prompt` overrides the default text; placeholders `{skill}`, `{channel}`, `{page}`, `{target}`. Without the sheet, channels found in existing docs are offered with `push-to-<channel>`. Re-sync uses the same skill.

## Relationship store

`/.da/omni/links.json` in the content repo, as a DA sheet (open it at
`https://da.live/sheet#/<org>/<site>/.da/omni/links`). One row per channel doc, all values strings:

| target | channel | source | sourceBlocks | unlinked | localEdits | unlinkedAt | syncedAt | linkedAt | schema | targetHash | snapshot |
|---|---|---|---|---|---|---|---|---|---|---|---|
| /omnichannel/email/index.html | email | /index.html | hp-hero, hp-stats | false | false | | … | … | channel-email | … | `[{"key":"hp-hero","hash":"…","text":"…"}]` |

`snapshot` holds the hash and text of each source block at the last sync (used for change detection and the diff);
`targetHash` is the hash of the channel doc at the last sync. The older `{ version, links: [...] }` JSON is still read.

**Links registered by skills.** After saving, the `push-to-*` skills upsert their row (matched by `target`) with an empty `snapshot` and `targetHash`. The app shows such a row as *Linked by skill* and, on its next check, takes the baseline from the current page and doc and saves it, so the link starts as *In sync*. Caveat: the baseline is taken when the app next opens, not when the skill ran, so an edit in between is not detected.

## Setup

1. Install the [AEM Code Sync](https://github.com/apps/aem-code-sync) GitHub app on this repo. The app is then served from
   `https://main--omnichannel--martinbuergi.aem.live/tools/omni/omni.html`.
2. If the org uses the config service (the `martinbuergi` org does), register the site once, or every URL returns
   `x-error: Missing configuration`:
   ```
   PUT https://admin.hlx.page/config/martinbuergi/sites/omnichannel.json
   {"code":{"owner":"martinbuergi","repo":"omnichannel","source":{"type":"github","url":"https://github.com/martinbuergi/omnichannel"}},
    "content":{"source":{"type":"markup","url":"https://content.da.live/martinbuergi/omnichannel/"}}}
   ```
   Then trigger a sync with `POST https://admin.hlx.page/code/martinbuergi/omnichannel/main/*`. The preview CDN may keep
   serving a cached 404 for a few minutes.
3. Open it as a DA app on a content site:
   `https://da.live/app/martinbuergi/omnichannel/tools/omni/omni#/martinbuergi/zendesk`
4. Optional, as an editor panel: add a row to the site's `library` sheet
   (`title: Omnichannel`, `path: https://main--omnichannel--martinbuergi.aem.live/tools/omni/omni.html`, `experience: inline`). In the panel it shows the links of the open page only (toggle to show all).

## Demo / local development

```sh
npm install
npm test           # model + parser tests (node:test, linkedom)
npm start          # http://localhost:3333/tools/omni/omni.html?mock=1
```

Outside of DA (or with `?mock=1`) the app runs on demo data stored in localStorage. Add `&page=/` to see the editor panel view. Use **Demo: simulate changes** to edit the hero, edit an unlinked block, hand-edit the email, re-run the skills or delete a block.

## Files

| File | |
|---|---|
| `tools/omni/model.js` | Store, hashing, status logic, word diff (no DOM) |
| `tools/omni/parse.js` | Parses DA pages and channel docs |
| `tools/omni/da.js` | DA admin API backend |
| `tools/omni/mock.js` | Demo backend |
| `tools/omni/omni.js` | UI |

## Limitations / next steps

- Block identity is "first block with that name (+ variant) on the page". Stable block IDs would make this robust.
- A block counts as changed when any of its text, images or links change, even content the skill ignored.
- The app can't tell whether a doc changed because of a re-sync or a hand edit → **Both changed** + Accept. Next: skills write the link themselves (source hashes in the doc meta or directly into `links.json`).
- Per-field policies (`inherit` / `copy` / `channel`), read-only until detached.
- "Also preview/publish linked content?" when publishing the page.
- Approval (proposals) before a re-synced doc replaces the current one.
