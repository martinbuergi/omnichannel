# Omnichannel

Prototype of an [Experience Workspace](https://da.live) (EW, formerly DA) app that manages the relationship between a **web page** and the **channel content generated from it** (email, mobile app, …), and tells authors when that content is out of date.

Channel content is created by agent skills, e.g. in Coworker (`push-to-email`, `push-to-app`), which register their links through the `omni-link` skill. The app **starts** the skills (Create / update), **stores the link** between page and channel doc, and **watches** both sides for changes.

```
 page /index.html ──(skill: push-to-email)──▶ /omnichannel/email/index.html
   hp-hero  ◀───────────── link (hash per block) ──────────────┘
   hp-stats
   hp-cta.banner
```

## Where to open it

| | URL | Shows |
|---|---|---|
| Full app | `https://da.live/app/martinbuergi/omnichannel/tools/omni/omni#/<org>/<site>` | All source pages and their channel docs |
| Editor panel | Library → **Omnichannel** while editing a page | Only the channel docs of the open page |
| Demo (no site needed) | [full app](https://main--omnichannel--martinbuergi.aem.live/tools/omni/omni.html?mock=1) · [panel view](https://main--omnichannel--martinbuergi.aem.live/tools/omni/omni.html?mock=1&page=/) | Demo data in your browser; **Demo: simulate changes** shows every status |

Replace `<org>/<site>` with your EW site, e.g. `#/acme/website`. The hash selects the site. Without it, the app assumes it runs as the editor panel and uses the page open in the editor.

## Set up a site

What a site admin does once to use Omnichannel on an EW site (`<org>/<site>`). The app itself is already hosted; see *Hosting the app* only if you run your own copy.

**Quick setup** (it also adds the Apps card, editor panel and form editor rule when the agent can write the site config; otherwise it points you to **Settings → Add to Apps and editor** in the app): install [`omni-setup`](skills/omni-setup/SKILL.md) and [`omni-link`](skills/omni-link/SKILL.md) in your agent, connect the brand governance skill (see *Brand governance (Experience Context)*), and ask it to *"set up omnichannel"*.

You need an agent that can read and write EW content (e.g. Coworker in EW, or an external agent with the EW tools) and has the brand governance skill connected.

- **Site with channel skills**: it finds the channels from the installed `push-to-<channel>` skills and `channel-<name>` schemas, writes the channel settings (step 5) and creates the link sheet. No questions.
- **New site** (or *"add an sms channel"*): it asks two questions: which channels and which example page, then which blocks of that page go into each channel (e.g. `email: 1, 2, 3 · app: 1`). It then creates the schema `channel-<name>` from those blocks, writes the skill `push-to-<name>` from the template and offers it as a download (it is not saved on the site), adds the channel to the settings, and builds the first channel doc from the example page (with governance applied) and links it.
- It ends with what is left: install the new skills in the agent (it hands each one over as a `push-to-<name>/SKILL.md` download, or as a copyable block if the agent cannot attach files; review its field mapping), add the Apps card, editor panel and form editor (step 2) if it could not, and any permission problems.

Safe to run again: it only adds what is missing. The manual steps:

1. **Open the full app**: `https://da.live/app/martinbuergi/omnichannel/tools/omni/omni#/<org>/<site>`. It works right away; with no channel docs yet the table is empty.
2. **Add the app to Apps and the editor** (optional, recommended). Easiest: open the full app. If rows are missing it shows **Add to Apps and editor** at the top (also under **Settings**); one click adds them. Opening it with `#/<org>/<site>/setup` (the **Finish setup** link from the quick setup) adds them right away (needs config rights on the site; it only adds what is missing). Or by hand, in the site's EW config (`https://da.live/config#/<org>/<site>/`):
   - **Apps card**: add an `apps` sheet (if there is none) with the columns `title | description | image | path` and this row:
     `title: Omnichannel`, `description: See which channel content (email, app, …) was generated from which page, and what is out of date.`, `image: https://main--omnichannel--martinbuergi.aem.live/tools/omni/omni-card.svg`, `path: https://da.live/app/martinbuergi/omnichannel/tools/omni/omni#/<org>/<site>`.
     The app then shows under **Your Apps** on `https://da.live/apps#/<org>/<site>`. Keep the `#/<org>/<site>` in `path`: it tells the app which site to open.
   - **Editor panel**: add a row to the `library` sheet:
   `title: Omnichannel`, `path: https://main--omnichannel--martinbuergi.aem.live/tools/omni/omni.html`, `experience: inline`.
   Authors then find it under Library → **Omnichannel** while editing a page.
   - **Form editor for channel docs**: in the **first** sheet of the config (usually `data` or `flags`; EW only reads `editor.path` there) add `key: editor.path`, `value: /<org>/<site>/omnichannel=https://da.live/form#`, plus one row per custom channel folder. Channel docs then open in the form editor from the file list. A site that uses [SC Studio](https://github.com/AEMXSC/sc-studio) (it has `sc-studio.form` in its config's `data` sheet) gets `/app/aemxsc/sc-studio/studio#` instead, and a folder already routed to SC Studio counts as set up; see *Visual channel docs (SC Studio)*.
3. **Add the omni-link skill**: install [`skills/omni-link/SKILL.md`](skills/omni-link/SKILL.md) in your agent (see *Where skills live*). It is the same for every site.
4. **Add a channel skill** per channel, e.g. `push-to-email`, built from the template (see *Getting started: add a channel* and *Building a channel skill*), plus its Structured Content schema `channel-<name>`.
5. **Configure the channels**: in the full app press **Settings**, add one row per channel (name, skill, folder, optional prompt) and **Save**. See *Channel settings*.
6. **Check permissions** (EW access control):

   | Who | Needs write on | For |
   |---|---|---|
   | Admins | `/.da/omni/channels.json` | Settings (the button is hidden otherwise) |
   | Authors | `/.da/omni/links.json` | Link, Accept, Unlink, Forget, and the skills' link step |
   | Authors (via the agent) | the channel folders, e.g. `/omnichannel/**` | Skills saving channel docs |

7. **Try it**: open a page, Library → **Omnichannel** → **Create / update…** → pick a channel, send the prompt in the agent chat, then **Check again**. The doc shows *In sync*.

## How it works

1. **Discover**: lists every Structured Content document in the channel folders (each channel's folder from Settings, plus `/omnichannel/**`) that names a `sourcePage` (written by the skills), and the page blocks it was generated from (`order` or `sourceBlock` in the doc).
2. **Link**: stores a snapshot (hash and text) of each of those source blocks and a hash of the channel doc in `/.da/omni/links.json`. The skills write this link (through the `omni-link` skill) when they save; docs found without a link can be linked by hand (**Link** / **Link all**).
3. **Check**: on every load and on **Check again**, compares the snapshot with the current page and doc.

Only the blocks a doc was generated from count: editing another block on the page (e.g. pricing) doesn't make the doc stale. A block counts as changed when its text, image or link targets change.

### Statuses and actions

The main action for each status is highlighted.

| Status | Meaning | Actions |
|---|---|---|
| In sync | Nothing changed since the last sync | Unlink |
| Source changed | A block the doc was generated from changed on the page | **Re-sync**, Compare, Accept, Unlink |
| Edited in channel | Someone edited the channel doc by hand | **Accept**, Re-sync, Unlink |
| Both changed | The page changed and the doc was edited by hand | **Compare**, Re-sync, Accept, Unlink |
| Local edits | Accepted earlier: the doc is kept as is, so it differs from what the skill would generate from the page | **Sync from source**, Unlink |
| Linked by skill | A skill just wrote the link; the app takes the snapshot on this check | (automatic) |
| Source missing | The page, or a block the doc uses, was deleted | Compare, Unlink, Forget |
| Channel doc missing | The channel doc was deleted | Forget |
| Unlinked | Detached on purpose; changes are no longer tracked | **Relink**, Forget |
| Not linked yet | Channel doc found, no link stored | **Link** |

- **Re-sync** / **Sync from source**: sends a prompt for the channel's skill to the EW chat (or copies it to the clipboard when the chat isn't available, e.g. for an external agent), e.g. `Use the push-to-email skill to update the email channel from page /. It overwrites /omnichannel/email/index.html. Save without asking.` Send it, then press **Check again**. The skill re-registers the link, so the row returns to *In sync* (and *Local edits* is cleared).
- **Accept**: keeps the channel doc as it is and takes the current page and doc as the new reference. No content is changed. The row then shows *Local edits* until the skill runs again.
- **Compare**: shows a word diff of each changed block (page text at the last sync vs. now) and lists blocks that are gone.
- **Unlink** / **Relink**: stop / resume tracking; the link record is kept. **Forget**: deletes the link record.

### Toolbar

- Status counters (e.g. `1 source changed`, `2 in sync`).
- Filter: **All**, **Needs action** (source changed, both changed, edited in channel, missing, not linked, error), or one channel.
- **Filter source pages** (full app only): shows pages whose path contains the text.
- **Create / update…** (also Preview / Publish, see below), **Link all**, **Check again**.

## Create / update channel content

A **Create / update…** dropdown sits on every source page group and in the toolbar. In the full app the toolbar dropdown uses the page typed in the field next to it (e.g. `/products`); in the editor panel it uses the open page.

- Picking a channel sends a prompt for that channel's skill: *Create* if the page has no doc for the channel yet, *Update* (overwrite) if it does.
- **Create / update all** sends one prompt that runs every channel's skill for the page, one after another, with one summary at the end.

The skills save without asking and register the link, so afterwards just press **Check again**.

### Preview and publish

Once a page has channel docs, the same dropdown (then called **Create / update / publish…**) also has **Preview** and **Publish** options:
- **page + all channel docs**, so the page and the content made from it go out together;
- **all channel docs**, or one channel's doc.

It uses the AEM admin API with your login, so you need preview / publish rights on the site. Publish previews first, so the latest version goes live. Each page and channel doc then shows **Preview ↗** and **Live ↗** links (hover for the date) once it has been previewed or published, and each previewed channel doc shows a small live render of its preview page; clicking it opens the doc in its editor.

### Visual channel docs (SC Studio)

By default a channel doc opens in the form editor, and its preview page lists its fields as headings. To show each doc the way its channel does (an email as an email, an app screen as an app screen) and edit it next to that view:

1. **Record pages (site code).** The site needs a `da-form` block and one block per channel schema (`channel-email`, `channel-app`, …), so each doc's preview page, and the thumbnails in this app, show the channel. For the zendesk demo, copy `blocks/da-form`, `blocks/channel-email` and `blocks/channel-app` from [AEMXSC/omni-zendesk](https://github.com/AEMXSC/omni-zendesk). For other channels or sites, ask your coding agent in the site's code repo: *"Use https://github.com/AEMXSC/sc-studio (read its AGENTS.md, 'Make a site's records visual') to make the records in `/omnichannel` on `<org>/<site>` look like real content."*
2. **SC Studio (site config).** In the full app press **Settings → Open channel docs in SC Studio** (needs config rights). It sets `sc-studio.form` = `live`, points the `/omnichannel` `editor.path` rule at SC Studio, and adds a `channels` row per channel whose preview is the doc's own page. Press it again after adding a channel. Channel docs then open in SC Editor: the form beside that preview, plus versions and metadata.

Use the button rather than SC Studio's `setup-site.mjs` here: the button changes this app's own rule in the site config, with the rights the other setup rows need, while the script adds per-folder rules to the org config, which needs an org admin and leaves the form editor rule in place. EW reads `editor.path` from the **first sheet** of each config, and the longest matching prefix wins across site and org. This app accepts either editor; its doc links open whichever editor the folder's `editor.path` rule names.

### Channel settings

Press **Settings** in the full app to set up the channels. The button only shows for users who can write `/.da/omni/channels.json` (EW permission, read from the `x-da-actions` header). Each row is one channel:

| Field | Meaning | Default |
|---|---|---|
| Channel | Name, lowercase letters, digits and dashes (e.g. `sms`) | required |
| Skill | Agent skill that builds the doc (suggestions come from the `skills` sheet of the site config, if any) | `push-to-<channel>` |
| Folder | Where new docs for the channel are saved, any content folder (e.g. `/channels/sms`) | `/omnichannel/<channel>` |
| Prompt | Replaces the default prompt; placeholders `{skill}`, `{channel}`, `{page}`, `{folder}`, `{target}` (existing doc, empty when creating) | built-in |

**Save** writes the EW sheet `/.da/omni/channels.json` (you can also edit it at `https://da.live/sheet#/<org>/<site>/.da/omni/channels`; columns `name | skill | path | prompt`). The create prompt tells the skill the folder, e.g. `Use the push-to-sms skill to create the sms channel from page /. Save it in the folder /channels/sms. Save without asking.` Updates overwrite the existing doc wherever it is. Changing a folder or removing a channel doesn't move or delete existing docs; linked docs stay tracked.

Settings also shows **Find the app**: whether the Apps card, the editor panel and the form editor rule are in the site config. **Add to Apps and editor** adds the missing rows: `apps` and `library`, and an `editor.path` row (in the first sheet) for each channel folder that doesn't open in the form editor yet. Everything else in the config stays as it is. Saving the site config needs config rights; without them the app shows the error and a site admin can do it.

Without the sheet, channels found in existing docs are offered with the skill `push-to-<channel>` and folder `/omnichannel/<channel>`. Re-sync uses the same skill.

## Skills

Four kinds of agent skills work with the app. Templates are in [`skills/`](skills/).

| Skill | Does | Writes |
|---|---|---|
| `push-to-<channel>` (e.g. `push-to-app`, `push-to-email`) | Builds one channel Structured Content doc from a page: picks blocks, maps fields, applies brand governance, saves | `<channel folder>/<page>.html` |
| [`omni-link`](skills/omni-link/SKILL.md) | Owns the link store: `link`, `unlink`, `remove`, `list` | `/.da/omni/links.json` |
| [`omni-setup`](skills/omni-setup/SKILL.md) | Quick setup of a site (see *Set up a site*); on a new site it also creates schemas, channel skills (as downloads) and the first docs | `channels.json`, an empty `links.json`, new `channel-<name>` schemas, first channel docs (skills are offered as downloads, not saved) |
| brand governance (Experience Context) | Provides the brand's writing rules, Global and per channel (see below) | nothing |

A channel skill never writes `links.json` itself. After saving it calls **omni-link** with `link`, passing `target`, `channel`, `schema`, `source` and `sourceBlocks`. omni-link upserts the row (matched by `target`) with empty `snapshot` and `targetHash`, and resets `localEdits`. So the store format lives in one place, and a new channel needs no link logic.

On its next check the app sees the empty snapshot (*Linked by skill*), takes the snapshot from the current page and doc, and saves it, so the link starts as *In sync*. Caveat: the snapshot is taken when the app next opens, not when the skill ran, so an edit made in between is not detected.

omni-link can also be used directly in your agent, e.g. *"which channel docs are linked to /sell?"* or *"unlink /omnichannel/email/index.html"*.

### Where skills live

The skills are plain `SKILL.md` files. Where you install them depends on the agent harness that runs them (e.g. Coworker, or another agent with EW access); follow its docs. The app only needs the skill names (set in *Channel settings*) and sends its prompts to the agent chat, or copies them to the clipboard.

## Brand governance (Experience Context)

Channel skills don't invent a channel's tone. They read the brand's rules from **Experience Context**, where the brand's governance rules (brand voice, writing style) are kept, through the **brand governance** skill in your agent. One set of rules serves every channel and every agent.

- **Which rules**: every Active **Global** rule, plus the channel's own rules: ID ending in `<channel>-output` (e.g. `brand_voice.writing-style.email-output`) or a name or text that mentions the channel. Channel rules are usually *Manual* rules, so the skill reads the full rule list, not only the automated checks.
- **What they may change**: plain text only. Never URLs, images, the number or order of items, and never fields.
- **Always on**: a skill never skips this step. If the channel has no rule of its own, Global rules still apply; if nothing matches, the summary lists the Active rules it saw. If the brand governance skill isn't connected, the skill stops and asks you to connect it.
- **Recorded**: the applied rule IDs go into the doc's `governanceRules` field and the skill's summary (field: before → after).

Example from a demo site. One hero on `/`, two channel rules:

| | Rule | Title in the doc |
|---|---|---|
| Page | | The all-in-one platform |
| Email doc | `brand_voice.writing-style.email-output`: "The subject should always start with \"Email version: \"" | Email version: The all-in-one platform |
| App doc | `brand_voice.writing-style.app-output`: "The title should always start with \"App version: \"" | App version: The all-in-one platform |

Change a rule in Experience Context and press **Re-sync** in the app: the skill applies the new rule to the doc. The page itself is never changed.

## Getting started: add a channel

Example: an `sms` channel built from a page's hero.

1. **Schema.** Create the Structured Content schema `channel-sms` in EW (it is stored at `/.da/forms/schemas/channel-sms.html`; copy `channel-app` as a starting point). Its fields are what the channel needs, e.g. `text` (max 160), `url`.
2. **Governance rule (optional).** Add a rule for the channel in Experience Context, e.g. ID `brand_voice.writing-style.sms-output`, "Keep it under 160 characters, no emoji". Without one, the skill still applies the brand's Global rules.
3. **Channel skill.** Copy [`skills/push-to-channel/SKILL.md`](skills/push-to-channel/SKILL.md) to `push-to-sms`, replace the `{placeholders}`, and write step 2 (which blocks, how each field is found). See *Building a channel skill* below.
4. **omni-link.** Already there if the site was set up (*Set up a site*, step 3); otherwise add [`skills/omni-link/SKILL.md`](skills/omni-link/SKILL.md) once.
5. **Install the skill.** Install `push-to-sms` in your agent, see *Where skills live*.
6. **Channel settings.** In the full app press **Settings** → **Add channel**: `sms`, skill `push-to-sms`, folder e.g. `/channels/sms` → **Save**. **Create / update…** now offers the channel. Or skip steps 1, 3, 5 and 6: ask the agent to *"add an sms channel"*. omni-setup asks for an example page and its blocks, then creates the schema and the channel settings (folder `/omnichannel/sms`) and offers the skill as a download; you install it and refine its mapping.
7. **Try it.** Open a page, Library → **Omnichannel** → **Create / update…** → *Create sms*. Send the prompt in the agent chat, then press **Check again**: the doc shows *In sync*. Edit the hero on the page and check again: it shows *Source changed*.

## Building a channel skill

A channel skill can do whatever the channel needs, as long as it keeps this contract with the app:

| Must | Why |
|---|---|
| Save new docs as `<folder>/<page-slug>.html`, using the folder from the prompt ("Save it in the folder …", default `/omnichannel/<channel>`); on update overwrite the path the prompt names | The app lists docs in the channel folders; re-runs overwrite instead of duplicating |
| Write a `da-form` block with `x-schema-name`, `sourcePage` and `channel` | The app finds channel docs and their source page through it |
| Name the source blocks: `sourceBlock` (one block) or an `order` list in the root block (several); variants as `hp-cta.banner` (or a `variant` field in the block's item, as push-to-email does) | The app tracks exactly those blocks; edits elsewhere on the page are ignored |
| Call **omni-link** `link` after saving, with the same block names (`hp-cta.banner` for variants) | Registers the link so the app shows it right away |
| Save without asking; never edit the source page | The app starts skills with "Save without asking" prompts and expects the doc afterwards |

Recommended, as in the examples:

- Map fields by what the content is (an email address, a `.riv` link), not by position, so reordered pages still map.
- Copy text as written; let governance rules do channel-specific rewriting, and list the applied rule IDs in `governanceRules`.
- Run checks (required fields, lengths, URL formats) and stop with a question only when one fails.
- End with a short summary: saved URL, rules applied and what they changed, link registered or not.

Worked examples from a demo site: [`push-to-app`](examples/push-to-app/SKILL.md) (one block, `sourceBlock`) and [`push-to-email`](examples/push-to-email/SKILL.md) (five blocks, `order`, one quote out of many).

## Link store

`/.da/omni/links.json` in the content repo, as an EW sheet (open it at `https://da.live/sheet#/<org>/<site>/.da/omni/links`). One row per channel doc, all values strings:

| Column | |
|---|---|
| target | Channel doc path, e.g. `/omnichannel/email/index.html` (the key) |
| channel | `email`, `app`, … |
| source | Source page path, e.g. `/index.html` |
| sourceBlocks | Blocks the doc was generated from, e.g. `hp-hero, hp-stats, hp-cta.banner` (for reading) |
| unlinked | `true` when detached |
| localEdits | `true` after Accept, until the skill runs again |
| unlinkedAt, syncedAt, linkedAt | ISO timestamps |
| schema | Structured Content schema of the doc, e.g. `channel-email` |
| targetHash | Hash of the channel doc at the last sync |
| snapshot | JSON: `[{ key, name, variant, hash, text }]` per source block at the last sync (change detection and diff) |

An empty or unreadable `snapshot` makes the row *Linked by skill*, and the app takes a fresh snapshot. Saves read the latest file first and change only the affected rows, so two open tabs don't overwrite each other's links. The older `{ version, links: [...] }` JSON format is still read.

**Why hashes and not the modified date?** The modified date only says that *something* in the page changed. The per-block hashes tell whether a block this doc uses changed, and the stored text makes the diff possible.

## Hosting the app

For developers running their own copy of this repo. Sites only need *Set up a site*.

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
3. Open it on a content site: `https://da.live/app/martinbuergi/omnichannel/tools/omni/omni#/<org>/<site>`
4. Then follow *Set up a site*, using your own host in the `apps` and `library` rows. **Add to Apps and editor** uses the host the app is served from.

## Demo / local development

```sh
npm install
npm test           # model + parser tests (node:test, linkedom)
npm start          # http://localhost:3333/tools/omni/omni.html?mock=1
```

Outside of EW (or with `?mock=1`) the app runs on demo data kept in localStorage. Add `&page=/` to see the editor panel view. **Demo: simulate changes** edits the hero, edits a block no doc uses, hand-edits the email, re-runs the skills (including the link step) or deletes a block; **Reset demo** starts over. `?nx=<branch>` loads the EW SDK from a da-nx branch.

## Files

| File | |
|---|---|
| `tools/omni/omni.html`, `omni.css` | Page shell and styles (wide table, stacked rows in the narrow panel) |
| `tools/omni/omni.js` | UI: loading, checks, actions, channel settings, rendering, EW SDK connection |
| `tools/omni/model.js` | Link store format, hashing, statuses, channel config, prompts, word diff (no DOM, no network) |
| `tools/omni/parse.js` | Parses EW pages (blocks) and channel docs (schema, source page, used blocks) |
| `tools/omni/da.js` | EW admin API (admin.da.live) backend (list, read, save, site config, skill names, prompt) |
| `tools/omni/mock.js` | Demo backend with simulated edits |
| `test/omni.test.js` | Tests for model and parser |
| `skills/omni-link/SKILL.md` | The link skill (same for every site) |
| `skills/omni-setup/SKILL.md` | The quick setup skill (same for every site) |
| `skills/push-to-channel/SKILL.md` | Template for a new channel skill |
| `examples/push-to-{app,email}/SKILL.md` | Example channel skills from a demo site; replace `<org>` and `<site>` (also in `recipe.json`) before use |

## Limitations / next steps

- Block identity is "first block with that name (+ variant) on the page". Stable block IDs would make this robust.
- A block counts as changed when any of its text, images or links change, even content the skill ignored.
- The snapshot of a skill-registered link is taken when the app next opens (see *Skills*). The skill could write the hashes itself.
- Accept is per doc. Per-field policies (`inherit` / `copy` / `channel`) and read-only copies until detached are not built.
- "Also preview/publish linked content?" when publishing the page.
- Approval (proposals) before a re-synced doc replaces the current one.
