---
name: omni-setup
description: "Set up the Omnichannel app on a DA site with almost no input: finds the channels from the installed push-to-<channel> skills and the channel-<name> schemas, writes the channel settings (/.da/omni/channels.json), checks omni-link and the link sheet, and lists what is left (editor panel, permissions, missing skills or schemas) with exact steps. Use for 'set up omnichannel', 'quick setup for omnichannel on this site', 'which channels are configured', 'is omnichannel ready here'."
status: approved
license: Apache-2.0
---

# Omnichannel quick setup

Sets up the [Omnichannel app](https://github.com/martinbuergi/omnichannel) on one DA site. Run it again at any time: it only adds what is missing and never removes or changes channels that are already configured.

- Save without asking. Ask only when the site is unknown, or when no channel can be found at all.
- The only file you write is `/.da/omni/channels.json` (and `/.da/omni/links.json` when it does not exist). Never edit pages, channel documents, schemas or skills.
- Never invent a channel. A channel needs a `push-to-<name>` skill or a `channel-<name>` schema on the site.

## 1. Site

Use the site you are working on (`<org>/<site>`, e.g. from the open page or the session). Ask for it only if you cannot tell.

## 2. Read what is there

| Read | How | Missing means |
| --- | --- | --- |
| Channel settings | `content_read` `/.da/omni/channels.json` | First setup |
| Link sheet | `content_read` `/.da/omni/links.json` | No links yet |
| Schemas | List `/.da/forms/schemas/` and keep `channel-<name>.html` | No Structured Content channels yet |
| Skills | Your installed skills: keep `push-to-<name>` (not `push-to-channel`, which is the template) and note whether `omni-link` is installed | |

`channels.json` is a DA sheet: `{"total": n, "limit": n, "offset": 0, "data": [ {"name", "skill", "path", "prompt"} ], ":type": "sheet"}`. Every value is a string. Drop rows with an empty `name`.

If you cannot list a folder, check the schema `channel-<name>` for each `push-to-<name>` skill instead.

## 3. Find the channels

Collect every `<name>` from the `push-to-<name>` skills and the `channel-<name>` schemas. For each one:

| Skill | Schema | Status | Action |
| --- | --- | --- | --- |
| yes | yes | **Ready** | Add it |
| yes | no | **Needs a schema** | Add it; report that `/.da/forms/schemas/channel-<name>.html` is missing |
| no | yes | **Needs a skill** | Do not add it; report it (step 7) |

Rules for `<name>`: lowercase letters, digits and dashes, starting with a letter or digit. Skip and report any other.

If nothing is found and `channels.json` has no rows, stop and ask: *"Which channels do you want (e.g. email, app)? There are no push-to-<channel> skills or channel-<name> schemas on this site yet."*

## 4. Write the channel settings

Start from the existing rows and keep them exactly as they are (name, skill, path, prompt). For each channel from step 3 that is **Ready** or **Needs a schema** and not yet in the sheet, add a row:

| Column | Value |
| --- | --- |
| `name` | `<name>` |
| `skill` | `push-to-<name>` |
| `path` | `/omnichannel/<name>` (the folder for its documents) |
| `prompt` | `""` (the app's default prompt) |

If no row was added, skip to step 5. Otherwise:

1. Set `total` and `limit` to the number of rows and `offset` to `0`. Keep other `:` keys (e.g. `:colWidths`).
2. `content_update` `/.da/omni/channels.json` (`content_create` if it did not exist).
3. `content_read` it again and check every row is there.

The folders do not need to exist; they are created when a skill saves the first document.

## 5. Link sheet

If `/.da/omni/links.json` does not exist, `content_create` it with `{"total": 0, "limit": 0, "offset": 0, "data": [], ":type": "sheet"}`. This also shows whether you can write there. Never change an existing one.

## 6. Check what you cannot set

Do not try to change these; report them in step 7 with the exact fix.

- **omni-link** not installed: install [`omni-link`](https://github.com/martinbuergi/omnichannel/blob/main/skills/omni-link/SKILL.md) in this agent. Channel skills call it to register their links.
- **Editor panel**: you cannot read the site config, so always give the step. In `https://da.live/config#/<org>/<site>/`, add a row to the `library` sheet: `title: Omnichannel`, `path: https://main--omnichannel--martinbuergi.aem.live/tools/omni/omni.html`, `experience: inline`. Skip it if the user says it is already there.
- **Permissions**: if a write in step 4 or 5 failed, the user needs write access there. Authors need write on `/.da/omni/links.json` and the channel folders; admins on `/.da/omni/channels.json`.

## 7. Report

Keep it short:

```
Omnichannel is set up on <org>/<site>.
Channels: email (push-to-email → /omnichannel/email), app (push-to-app → /omnichannel/app)
Added now: app        ← or "nothing, already configured"

To do:
- Add the editor panel: <step from 6>
- sms has a schema but no skill: build push-to-sms from the template
  https://github.com/martinbuergi/omnichannel/blob/main/skills/push-to-channel/SKILL.md

Open the app: https://da.live/app/martinbuergi/omnichannel/tools/omni/omni#/<org>/<site>
Try it: "Use the push-to-email skill to create the email channel from page /index.html. Save it in the folder /omnichannel/email. Save without asking."
```

Leave out the *To do* list when nothing is left. The *Try it* prompt uses the first ready channel.
