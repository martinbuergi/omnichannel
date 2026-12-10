import {
  STORE_PATH, STATES, readStore, findLink, createLink, upsertLink, removeLink, linkStatus,
  acceptCurrent, setUnlinked, resyncPrompt, nextAction, needsAction, countStates, byUrgency, wordDiff,
  toPagePath, toDaPath, toSheet, baselinePending, blockKey,
  CHANNELS_PATH, readChannels, channelSkill, channelPrompt, allChannelsPrompt,
  channelFolders, validateChannels, channelsSheet, defaultFolder, skillFor,
  configStatus, addConfigEntries, appHostFrom, webPaths, docEditorUrl, useScStudio, scStudioReady,
} from './model.js';
import { parsePage, parseChannelDoc, matchBlocks } from './parse.js';
import { createDaBackend } from './da.js';
import { createMockBackend } from './mock.js';

const params = new URLSearchParams(window.location.search);
const app = document.getElementById('app');

const state = {
  backend: null,
  store: readStore(null),
  channels: [], // from CHANNELS_PATH: { name, skill, path, prompt }
  settings: null, // draft channel rows while the Settings view is open
  canConfigure: false, // user may write the channel config (shows Settings)
  skills: [], // skill names from the site config, for suggestions
  entries: null, // { apps, library }: Omnichannel already in the site config (null = unknown)
  siteConfig: null, // the DA site config, once read: which editor opens channel docs
  newPage: '',
  rows: [],
  focus: null, // DA path of the page open in the editor (panel mode)
  filter: 'all',
  sourceFilter: '',
  open: new Set(),
  web: new Map(), // path → { preview: { url, at } | null, live: { url, at } | null }
  busy: false,
  message: null,
};

// ---------- tiny DOM helper ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  Object.entries(attrs ?? {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else el.setAttribute(key, value === true ? '' : value);
  });
  kids.flat(Infinity).forEach((kid) => {
    if (kid === null || kid === undefined || kid === false) return;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  });
  return el;
}

const badge = (label, tone = 'neutral', title) => h('span', { class: `badge ${tone}`, title }, label);
const stateBadge = (key) => {
  const display = STATES[key] ?? { label: key, tone: 'neutral' };
  return badge(display.label, display.tone);
};

const formatDate = (iso) => {
  const time = Date.parse(iso ?? '');
  if (Number.isNaN(time)) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(time);
};

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ---------- data ----------
async function loadRows() {
  const { backend } = state;
  state.store = readStore(await backend.readJson(STORE_PATH));
  const channelConfig = await backend.readJson(CHANNELS_PATH).catch(() => null);
  const folders = channelFolders(readChannels(channelConfig));
  const paths = [...new Set((await Promise.all(folders.map((folder) => backend.listDocs(folder)))).flat())];
  const docs = new Map();
  await pool(paths, 4, async (path) => {
    const html = await backend.read(path);
    if (!html) return;
    const doc = parseChannelDoc(html, path);
    if (doc.isChannelDoc) docs.set(path, doc);
  });

  state.channels = readChannels(
    channelConfig,
    [...[...docs.values()].map((doc) => doc.channel), ...state.store.links.map((link) => link.channel)],
  );

  const targets = [...new Set([...docs.keys(), ...state.store.links.map((link) => link.target)])];
  const pages = new Map();
  const readPage = (path) => {
    if (!pages.has(path)) {
      pages.set(path, backend.read(path).then((html) => (html ? parsePage(html) : null)));
    }
    return pages.get(path);
  };

  return pool(targets, 4, async (target) => {
    const link = findLink(state.store, target);
    const doc = docs.get(target) ?? null;
    const source = link?.source ?? doc?.source;
    const used = (link && !link.pending ? link.blocks : null) ?? doc?.used ?? [];
    try {
      const pageBlocks = source ? await readPage(source) : null;
      const current = {
        sourceBlocks: pageBlocks ? matchBlocks(pageBlocks, used) : null,
        targetHash: doc?.hash ?? null,
      };
      let status = { state: 'not-linked', changed: [], missing: [] };
      if (link?.pending) {
        let pendingState = 'pending';
        if (!doc) pendingState = 'target-missing';
        else if (!current.sourceBlocks) pendingState = 'source-missing';
        status = { state: pendingState, changed: [], missing: [] };
      } else if (link) status = linkStatus(link, current);
      return {
        target,
        source,
        channel: link?.channel ?? doc?.channel ?? '?',
        link,
        doc,
        current,
        ...status,
      };
    } catch (error) {
      return {
        target, source, channel: link?.channel ?? doc?.channel ?? '?', link, doc, state: 'error', error: error.message, changed: [], missing: [],
      };
    }
  });
}

const foundBlocks = (row) => (row.current?.sourceBlocks ?? []).filter((block) => block.found);

// baseline: false on the reload right after saving, so a save that didn't stick can't loop.
async function refresh(message, { baseline = true } = {}) {
  state.busy = true;
  render();
  try {
    state.rows = (await loadRows()).sort(byUrgency);
    const pending = baseline ? state.rows.filter((row) => row.state === 'pending') : [];
    if (pending.length) {
      // Links written by a skill: take the baseline now, so they start as In sync.
      await updateStore((store) => pending.reduce((acc, row) => upsertLink(acc, baselinePending(
        findLink(acc, row.target) ?? row.link,
        { doc: row.doc, sourceBlocks: foundBlocks(row), targetHash: row.doc.hash },
      )), store), message ?? { tone: 'positive', text: `Now tracking ${pending.length === 1 ? 'the channel doc' : `${pending.length} channel docs`} a skill just created or updated. Changes to the page or the doc from here on will show up.` });
      return;
    }
    state.message = message ?? null;
  } catch (error) {
    state.message = { tone: 'negative', text: `Could not load: ${error.message}` };
  }
  state.busy = false;
  render();
  loadWeb();
}

// Preview / live state of the shown pages and channel docs, loaded after the table so it doesn't slow it down.
async function loadWeb(paths) {
  if (!state.backend?.status) return;
  const list = paths ?? [...new Set(visibleRows().flatMap((row) => [row.source, row.doc ? row.target : null]))]
    .filter((path) => path?.startsWith('/'));
  await pool(list, 4, async (path) => {
    try { state.web.set(path, await state.backend.status(path)); } catch { /* no links for this path */ }
  });
  render();
}

// Read-modify-write so a parallel save from another tab is not lost.
async function updateStore(change, message) {
  state.busy = true;
  render();
  try {
    const fresh = readStore(await state.backend.readJson(STORE_PATH));
    await state.backend.writeJson(STORE_PATH, toSheet(change(fresh)));
    await refresh(message, { baseline: false });
  } catch (error) {
    state.busy = false;
    state.message = { tone: 'negative', text: error.message };
    render();
  }
}

const ACTIONS = {
  link: (row) => {
    const blocks = foundBlocks(row);
    const skipped = (row.current.sourceBlocks ?? []).filter((block) => !block.found).map((b) => b.key);
    return updateStore(
      (store) => upsertLink(store, createLink({ doc: row.doc, sourceBlocks: blocks, targetHash: row.doc.hash })),
      { tone: skipped.length ? 'notice' : 'positive', text: `Linked ${row.target} to ${toPagePath(row.source)} (${blocks.length} block${blocks.length === 1 ? '' : 's'})${skipped.length ? `. Not on the page: ${skipped.join(', ')}` : ''}.` },
    );
  },
  accept: (row) => updateStore(
    (store) => upsertLink(store, acceptCurrent(findLink(store, row.target) ?? row.link, row.current)),
    { tone: 'positive', text: `Kept ${row.target} as it is. It shows as Local edits until the skill runs again.` },
  ),
  unlink: (row) => updateStore(
    (store) => upsertLink(store, setUnlinked(findLink(store, row.target) ?? row.link, true)),
    { tone: 'neutral', text: `${row.target} no longer follows ${toPagePath(row.source)}.` },
  ),
  relink: (row) => updateStore(
    (store) => upsertLink(store, setUnlinked(findLink(store, row.target) ?? row.link, false)),
    { tone: 'positive', text: `${row.target} follows ${toPagePath(row.source)} again.` },
  ),
  forget: (row) => updateStore(
    (store) => removeLink(store, row.target),
    { tone: 'neutral', text: `Removed the link for ${row.target}.` },
  ),
  resync: async (row) => {
    const where = await state.backend.prompt(resyncPrompt(row.link ?? row, state.channels));
    state.message = {
      tone: 'informative',
      text: where === 'chat'
        ? 'Re-sync request put in the chat. Send it, then press Check again.'
        : `Re-sync request copied. Paste it into your agent (${channelSkill(state.channels, row.channel)}), then press Check again.`,
    };
    render();
  },
  // Create or update one channel doc for a page by asking the agent to run the channel's skill.
  generate: async (page, name) => {
    const all = name === '*';
    const channels = all ? state.channels : state.channels.filter((c) => c.name === name);
    if (!channels.length) return;
    if (!page) {
      state.message = { tone: 'notice', text: 'Enter the source page first, e.g. /products.' };
      render();
      return;
    }
    const targets = Object.fromEntries(state.rows
      .filter((row) => row.source === page)
      .map((row) => [row.channel, row.target]));
    const where = await state.backend.prompt(all
      ? allChannelsPrompt(channels, { page, targets })
      : channelPrompt(channels[0], { page, target: targets[name] }));
    const what = all ? 'Create / update all' : `${targets[name] ? 'Update' : 'Create'} ${name}`;
    const skills = channels.map((c) => c.skill).join(', ');
    state.message = {
      tone: 'informative',
      text: where === 'chat'
        ? `${what} request put in the chat. Send it; the skills link the docs. Then press Check again.`
        : `${what} request copied. Paste it into your agent (${skills}); the skills link the docs. Then press Check again.`,
    };
    render();
  },
  // Preview or publish a page and/or its channel docs (AEM admin API).
  web: async (kind, page, choice) => {
    const paths = webPaths(state.rows, page, choice);
    if (!paths.length) return;
    const verb = kind === 'publish' ? 'Publish' : 'Preview';
    state.busy = true;
    state.message = { tone: 'informative', text: `${verb === 'Publish' ? 'Publishing' : 'Previewing'} ${paths.length === 1 ? paths[0] : `${paths.length} documents`}…` };
    render();
    const failed = [];
    await pool(paths, 3, async (path) => {
      try { await state.backend[kind](path); } catch (error) { failed.push(error.message); }
    });
    const done = paths.length - failed.length;
    state.busy = false;
    state.message = failed.length
      ? { tone: 'negative', text: `${verb}ed ${done} of ${paths.length}. ${failed.join(' · ')}` }
      : { tone: 'positive', text: `${verb === 'Publish' ? 'Published' : 'Previewed'} ${paths.length === 1 ? paths[0] : `${paths.length} documents`}.` };
    await loadWeb(paths);
  },
  compare: (row) => {
    if (state.open.has(row.target)) state.open.delete(row.target);
    else state.open.add(row.target);
    render();
  },
  linkAll: () => {
    const rows = state.rows.filter((row) => row.state === 'not-linked' && row.doc);
    return updateStore(
      (store) => rows.reduce((acc, row) => upsertLink(acc, createLink({
        doc: row.doc, sourceBlocks: foundBlocks(row), targetHash: row.doc.hash,
      })), store),
      { tone: 'positive', text: `Linked ${rows.length} channel document${rows.length === 1 ? '' : 's'}.` },
    );
  },
};

// ---------- settings (channel config) ----------
const SETTINGS_FIELDS = ['name', 'skill', 'path', 'prompt'];
const emptyChannel = () => ({
  name: '', skill: '', path: '', prompt: '',
});

const SETTINGS = {
  open: async () => {
    state.settings = state.channels.map((c) => ({
      name: c.name, skill: c.skill, path: c.path, prompt: c.prompt ?? '',
    }));
    if (!state.settings.length) state.settings.push(emptyChannel());
    state.message = null;
    render();
    const [skills, config] = await Promise.all([
      state.backend.listSkills?.().catch(() => []) ?? [],
      state.backend.readConfig?.().catch(() => null) ?? null,
    ]);
    state.skills = skills ?? [];
    state.entries = config ? configStatus(config, state.backend.site, channelFolders(state.channels)) : null;
    if (state.settings) render();
  },
  // Adds the Apps card and the editor panel to the site config (only what is missing).
  addEntries: async () => {
    state.busy = true;
    render();
    try {
      const site = state.backend.site;
      const folders = channelFolders(state.channels);
      const { config, added } = addConfigEntries(await state.backend.readConfig(), site, appHostFrom(window.location.hostname), folders);
      if (added.length) await state.backend.writeConfig(config);
      state.entries = configStatus(await loadSiteConfig(), site, folders);
      const names = { apps: 'Apps card', library: 'editor panel', editor: 'editor rule for channel docs' };
      state.message = {
        tone: 'positive',
        text: added.length ? `Added the ${added.map((n) => names[n]).join(', ')} to the site config.` : 'Already in the site config.',
      };
    } catch (error) {
      state.message = { tone: 'negative', text: `Could not change the site config: ${error.message}` };
    }
    state.busy = false;
    render();
  },
  // Channel docs open in SC Studio, beside their preview page (see the README, Visual channel docs).
  useScStudio: async () => {
    state.busy = true;
    render();
    try {
      const { config, changed } = useScStudio(await state.backend.readConfig(), state.backend.site, state.channels);
      if (changed.length) await state.backend.writeConfig(config);
      await loadSiteConfig();
      state.message = {
        tone: 'positive',
        text: changed.length ? 'Channel docs now open in SC Studio, beside their preview page.' : 'Channel docs already open in SC Studio.',
      };
    } catch (error) {
      state.message = { tone: 'negative', text: `Could not change the site config: ${error.message}` };
    }
    state.busy = false;
    render();
  },
  close: () => {
    state.settings = null;
    state.message = null;
    render();
  },
  add: () => {
    state.settings.push(emptyChannel());
    render();
    app.querySelector('.settings tbody tr:last-child input')?.focus();
  },
  remove: (index) => {
    state.settings.splice(index, 1);
    render();
  },
  save: async () => {
    const rows = state.settings
      .map((c) => Object.fromEntries(SETTINGS_FIELDS.map((key) => [key, String(c[key] ?? '').trim()])))
      .filter((c) => SETTINGS_FIELDS.some((key) => c[key]));
    const problems = validateChannels(rows);
    if (problems.length) {
      state.message = { tone: 'negative', text: problems.join(' ') };
      render();
      return;
    }
    state.busy = true;
    render();
    try {
      const existing = await state.backend.readJson(CHANNELS_PATH).catch(() => null);
      await state.backend.writeJson(CHANNELS_PATH, channelsSheet(rows, existing));
      state.settings = null;
      state.busy = false;
      await refresh({ tone: 'positive', text: `Saved ${rows.length} channel${rows.length === 1 ? '' : 's'}.` });
    } catch (error) {
      state.busy = false;
      state.message = { tone: 'negative', text: `Could not save the channels: ${error.message}` };
      render();
    }
  },
};

// The site config tells which editor opens channel docs; without it (demo, no read rights) the
// backend's form editor link is used.
async function loadSiteConfig() {
  state.siteConfig = await state.backend.readConfig?.().catch(() => null) ?? null;
  return state.siteConfig;
}

const docUrl = (target) => (state.siteConfig && state.backend.site
  ? docEditorUrl(state.siteConfig, state.backend.site, target)
  : state.backend.formUrl(target));

// Main-view prompt when the app is missing from the site config (agents usually can't write it).
async function checkEntries() {
  const config = await loadSiteConfig();
  if (!config) return;
  state.entries = configStatus(config, state.backend.site, channelFolders(state.channels));
  render();
}

function entriesNotice() {
  const { entries } = state;
  if (!entries || !state.backend.writeConfig || state.settings || state.focus) return null;
  if (entries.apps && entries.library && entries.editor) return null;
  return h('div', { class: 'message notice entries-notice', role: 'status' },
    h('span', {}, 'Omnichannel is not fully in the site config yet (Apps card, editor panel, form editor for channel docs).'),
    h('button', {
      type: 'button', class: 'btn', onclick: SETTINGS.addEntries, disabled: state.busy,
      title: 'Adds the missing rows (apps and library sheets, editor.path) to the site config. Needs config rights.',
    }, 'Add to Apps and editor'));
}

function entriesView() {
  const { entries } = state;
  if (!entries || !state.backend.writeConfig) return null;
  const site = state.backend.site ?? {};
  const done = entries.apps && entries.library && entries.editor;
  const status = (ok, label) => h('li', {}, `${ok ? '✓' : '–'} ${label}`);
  return h('div', { class: 'entries' },
    h('h2', {}, 'Find the app'),
    h('ul', { class: 'muted' },
      status(entries.apps, `Apps card on da.live/apps#/${site.org}/${site.repo}`),
      status(entries.library, 'Editor panel (Library → Omnichannel)'),
      status(entries.editor, 'Channel docs open in the form editor or SC Studio (editor.path)')),
    done ? null : h('button', {
      type: 'button', class: 'btn', onclick: SETTINGS.addEntries, disabled: state.busy,
      title: 'Adds the missing rows (apps and library sheets, editor.path) to the site config. Needs config rights.',
    }, 'Add to Apps and editor'),
    studioView(site));
}

function studioView(site) {
  if (scStudioReady(state.siteConfig, site, state.channels)) {
    return h('p', { class: 'muted' }, '✓ Channel docs open in SC Studio, beside their preview page');
  }
  return h('div', {},
    h('h2', {}, 'Edit channel docs visually'),
    h('p', { class: 'muted' }, 'Opens channel docs in SC Studio: the form beside the doc\'s preview page. '
      + 'The page shows the channel (an email, an app screen) once the site has a block per channel schema; see the README.'),
    h('button', {
      type: 'button', class: 'btn', onclick: SETTINGS.useScStudio, disabled: state.busy,
      title: 'Sets sc-studio.form, points the channel folders\' editor.path at SC Studio and adds a channels row per channel. Needs config rights.',
    }, 'Open channel docs in SC Studio'));
}

function settingsView() {
  const input = (channel, key, attrs) => h('input', {
    type: 'text',
    value: channel[key],
    'aria-label': attrs.label,
    placeholder: attrs.placeholder,
    list: attrs.list,
    class: `field-${key}`,
    oninput: (e) => {
      channel[key] = e.target.value;
      if (key === 'name') {
        // Keep the folder and skill suggestions in step with the name.
        const row = e.target.closest('tr');
        row.querySelector('.field-path').placeholder = defaultFolder(channel.name || '<name>');
        row.querySelector('.field-skill').placeholder = skillFor(channel.name || '<name>');
      }
    },
  });
  const skills = state.skills.filter((name) => name !== 'omni-link');
  return h('section', { class: 'settings' },
    h('h2', {}, 'Channels'),
    h('p', { class: 'muted' },
      'Each channel has an agent skill that builds its document from a page, and a folder where the documents are saved. ',
      'Create / update asks the skill to save new documents in that folder.'),
    h('table', { class: 'channels' },
      h('thead', {}, h('tr', {}, ['Channel', 'Skill', 'Folder', 'Prompt (optional)', ''].map((label) => h('th', {}, label)))),
      h('tbody', {}, state.settings.map((channel, i) => h('tr', {},
        h('td', {}, input(channel, 'name', { label: 'Channel name', placeholder: 'e.g. sms' })),
        h('td', {}, input(channel, 'skill', { label: 'Skill', placeholder: skillFor(channel.name || '<name>'), list: 'omni-skills' })),
        h('td', {}, input(channel, 'path', { label: 'Folder', placeholder: defaultFolder(channel.name || '<name>') })),
        h('td', {}, input(channel, 'prompt', { label: 'Prompt', placeholder: 'Default prompt' })),
        h('td', { class: 'actions' }, h('button', {
          type: 'button', class: 'btn small', title: 'Remove this channel', onclick: () => SETTINGS.remove(i),
        }, 'Remove')))))),
    h('datalist', { id: 'omni-skills' }, skills.map((name) => h('option', { value: name }))),
    h('p', { class: 'muted small' },
      'Leave Skill or Folder empty for the defaults shown. A custom prompt can use {skill}, {channel}, {page}, {folder} and {target} (the existing document, empty when creating). ',
      'Removing a channel or changing its folder does not touch existing documents; linked documents are still tracked.'),
    entriesView(),
    h('div', { class: 'settings-actions' },
      h('button', { type: 'button', class: 'btn', onclick: SETTINGS.add, disabled: state.busy }, 'Add channel'),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn', onclick: SETTINGS.close, disabled: state.busy }, 'Cancel'),
      h('button', { type: 'button', class: 'btn primary', onclick: SETTINGS.save, disabled: state.busy }, state.busy ? 'Saving…' : 'Save')));
}

const ACTION_LABELS = {
  link: 'Link',
  accept: 'Accept',
  resync: 'Re-sync',
  override: 'Sync from source',
  compare: 'Compare',
  unlink: 'Unlink',
  relink: 'Relink',
  forget: 'Forget',
};

function rowActions(row) {
  const list = {
    'not-linked': ['link'],
    pending: ['forget'],
    'in-sync': ['unlink'],
    'local-edits': ['override', 'unlink'],
    'source-changed': ['resync', 'compare', 'accept', 'unlink'],
    'both-changed': ['compare', 'resync', 'accept', 'unlink'],
    'target-edited': ['accept', 'resync', 'unlink'],
    'source-missing': ['compare', 'unlink', 'forget'],
    'target-missing': ['forget'],
    unlinked: ['relink', 'forget'],
    error: [],
  }[row.state] ?? [];
  const primary = nextAction(row.state);
  return list.map((id) => h('button', {
    type: 'button',
    class: `btn small${id === primary ? ' primary' : ''}${id === 'compare' && state.open.has(row.target) ? ' active' : ''}`,
    disabled: state.busy || (id === 'link' && !row.doc),
    title: {
      link: 'Start tracking this channel doc against its source page',
      compare: 'Show what changed on the page since the last sync',
      accept: 'Keep the channel doc as it is, without changing any content. It then shows as Local edits.',
      relink: 'Track changes from the source page again',
      resync: `Ask the agent to run ${channelSkill(state.channels, row.channel)} again`,
      override: `Discard the local edits: ask the agent to regenerate the doc from the page with ${channelSkill(state.channels, row.channel)}`,
      unlink: 'Stop tracking changes from the source page',
      forget: 'Remove the link record',
    }[id],
    onclick: () => ACTIONS[id === 'override' ? 'resync' : id](row),
  }, ACTION_LABELS[id]));
}

// ---------- render ----------
function diffView(before, after) {
  return h('p', { class: 'diff' }, wordDiff(before, after).map((part) => (part.type === 'same'
    ? part.text
    : h(part.type === 'add' ? 'ins' : 'del', {}, part.text))));
}

function detail(row) {
  const parts = [];
  if (row.changed.length) {
    parts.push(h('h4', {}, 'Changed on the page since the last sync'));
    row.changed.forEach((change) => parts.push(h('div', { class: 'change' }, h('code', {}, change.key), diffView(change.before, change.after))));
  }
  if (row.missing.length) {
    parts.push(h('h4', {}, 'No longer on the page'));
    parts.push(h('p', {}, row.missing.map((key) => h('code', {}, key))));
  }
  if (row.state === 'both-changed') {
    parts.push(h('p', { class: 'muted' }, 'The channel document was edited as well. Re-sync overwrites those edits; Accept keeps the doc as it is.'));
  }
  if (!parts.length) parts.push(h('p', { class: 'muted' }, 'No block changes.'));
  return h('tr', { class: 'detail' }, h('td', { colspan: 6 }, parts));
}

// "Preview ↗ · Live ↗" links once a path has been previewed or published.
function webLinks(path) {
  const web = state.web.get(path);
  if (!web?.preview && !web?.live) return null;
  const link = (env, label) => (web[env] ? h('a', {
    href: web[env].url, target: '_blank', rel: 'noopener', title: `${label} ${formatDate(web[env].at)}`,
  }, label === 'Previewed' ? 'Preview ↗' : 'Live ↗') : null);
  return h('span', { class: 'web-links small' }, link('preview', 'Previewed'), link('live', 'Published'));
}

// A small live render of the channel doc's preview page, once it has one, so authors see the email
// or app screen and not only its path. Clicking it opens the doc in its editor.
function docThumb(row) {
  const url = state.web.get(row.target)?.preview?.url;
  if (!url) return null;
  return h('a', {
    class: 'doc-thumb', href: docUrl(row.target), target: '_blank', rel: 'noopener', title: `Edit ${row.target}`,
  }, h('iframe', {
    src: url, loading: 'lazy', tabindex: '-1', 'aria-hidden': 'true', title: `Preview of ${row.target}`,
    sandbox: 'allow-scripts allow-same-origin',
  }));
}

function channelRow(row) {
  const blocks = (row.link?.blocks ?? row.doc?.used ?? []).map((block) => block.key ?? blockKey(block));
  const changedKeys = new Set(row.changed.map((c) => c.key));
  const missingKeys = new Set(row.missing);
  const out = [h('tr', { class: `row state-${row.state}` },
    h('td', {}, badge(row.channel, 'channel')),
    h('td', { class: 'doc' }, h('a', { href: docUrl(row.target), target: '_blank', rel: 'noopener' }, row.target),
      row.doc?.title ? h('div', { class: 'muted small' }, row.doc.title) : null,
      webLinks(row.target),
      docThumb(row)),
    h('td', { class: 'blocks' }, blocks.map((key) => {
      let tone = '';
      if (changedKeys.has(key)) tone = 'changed';
      else if (missingKeys.has(key)) tone = 'missing';
      return h('code', { class: tone }, key);
    })),
    h('td', { class: 'status' }, stateBadge(row.state), row.error ? h('div', { class: 'muted small' }, row.error) : null),
    h('td', { class: 'synced muted small' }, row.link ? formatDate(row.link.syncedAt) : '—'),
    h('td', { class: 'actions' }, rowActions(row)))];
  if (state.open.has(row.target)) out.push(detail(row));
  return out;
}

function visibleRows() {
  let rows = state.rows;
  // Panel: only the page open in the editor (or the channel doc open in the editor).
  if (state.focus) rows = rows.filter((row) => row.source === state.focus || row.target === state.focus);
  const query = state.focus ? '' : state.sourceFilter.trim().toLowerCase();
  if (query) rows = rows.filter((row) => [row.source ?? '', toPagePath(row.source ?? '')].some((v) => v.toLowerCase().includes(query)));
  if (state.filter === 'action') rows = rows.filter((row) => needsAction(row.state));
  else if (state.filter !== 'all') rows = rows.filter((row) => row.channel === state.filter);
  return rows;
}

// "Create / update…" dropdown: one option per configured channel for the given page,
// plus Preview / Publish for the page and its channel docs (when the page is known).
function generateSelect(page, { disabled = false } = {}) {
  const known = typeof page === 'string' ? page : null;
  const docs = known ? state.rows.filter((row) => row.doc && (row.source === known || row.target === known)) : [];
  if (!state.channels.length && !docs.length) return null;
  const existing = new Set(state.rows.filter((row) => known && row.source === known).map((row) => row.channel));
  const isDoc = docs.some((row) => row.target === known);
  const webGroup = (kind, label) => (docs.length ? h('optgroup', { label },
    isDoc ? null : h('option', { value: `${kind}:all` }, `${label} page + ${docs.length === 1 ? 'channel doc' : `all ${docs.length} channel docs`}`),
    docs.length > 1 ? h('option', { value: `${kind}:docs` }, `${label} all ${docs.length} channel docs`) : null,
    docs.map((row) => h('option', { value: `${kind}:${row.target}` }, `${label} ${row.channel} doc`))) : null);
  return h('select', {
    class: 'generate',
    'aria-label': 'Create, update, preview or publish channel content',
    title: 'Ask the agent to run a channel skill, or preview / publish the page and its channel docs',
    disabled: state.busy || disabled,
    onchange: (e) => {
      const { value } = e.target;
      e.target.value = '';
      const [, kind, choice] = value.match(/^(preview|publish):(.+)$/) ?? [];
      if (kind) ACTIONS.web(kind, known, choice);
      else ACTIONS.generate(typeof page === 'function' ? page() : page, value);
    },
  },
  h('option', { value: '', selected: true }, docs.length ? 'Create / update / publish…' : 'Create / update…'),
  state.channels.length ? h('optgroup', { label: 'Create / update' },
    state.channels.length > 1 ? h('option', { value: '*' }, `Create / update all (${state.channels.length} channels)`) : null,
    state.channels.map((c) => h('option', { value: c.name }, `${existing.has(c.name) ? 'Update' : 'Create'} ${c.name} (${c.skill})`))) : null,
  webGroup('preview', 'Preview'),
  webGroup('publish', 'Publish'));
}

function table(rows) {
  if (!rows.length) {
    if (state.busy) return h('p', { class: 'empty' }, 'Loading…');
    if (state.rows.length && (state.sourceFilter.trim() || state.filter !== 'all')) return h('p', { class: 'empty' }, 'Nothing matches the filters.');
    return h('p', { class: 'empty' }, state.focus
      ? 'No channel content for this page yet. Use Create / update… to generate it.'
      : 'No channel documents yet. Set up channels in Settings, then use Create / update… on a page.');
  }
  const groups = new Map();
  rows.forEach((row) => {
    const key = row.source ?? '(unknown source)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  const body = [...groups.entries()].flatMap(([source, list]) => [
    h('tr', { class: 'group' }, h('th', { colspan: 6 },
      'Source page ',
      source.startsWith('/') ? h('a', { href: state.backend.editUrl(source), target: '_blank', rel: 'noopener' }, toPagePath(source)) : source,
      h('span', { class: 'muted small' }, ` · ${list.length} channel doc${list.length === 1 ? '' : 's'}`),
      source.startsWith('/') ? webLinks(source) : null,
      source.startsWith('/') && !state.focus ? h('span', { class: 'group-actions' }, generateSelect(source)) : null)),
    ...list.flatMap(channelRow),
  ]);
  return h('table', { class: 'links' },
    h('thead', {}, h('tr', {}, ['Channel', 'Channel document', 'Source blocks', 'Status', 'Last synced', ''].map((label) => h('th', {}, label)))),
    h('tbody', {}, body));
}

function toolbar() {
  const counts = countStates(state.rows);
  const notLinked = counts['not-linked'] ?? 0;
  const channels = [...new Set(state.rows.map((row) => row.channel))].sort();
  return h('div', { class: 'toolbar' },
    h('div', { class: 'chips' },
      Object.entries(counts).sort(([a], [b]) => (STATES[a]?.rank ?? 9) - (STATES[b]?.rank ?? 9))
        .map(([key, count]) => badge(`${count} ${(STATES[key]?.label ?? key).toLowerCase()}`, STATES[key]?.tone))),
    h('div', { class: 'controls' },
      h('select', { onchange: (e) => { state.filter = e.target.value; render(); }, 'aria-label': 'Filter' },
        [['all', 'All'], ['action', 'Needs action'], ...channels.map((c) => [c, `Channel: ${c}`])]
          .map(([value, label]) => h('option', { value, selected: state.filter === value }, label))),
      state.focus ? null : h('input', {
        type: 'search',
        class: 'source-filter',
        placeholder: 'Filter source pages',
        'aria-label': 'Filter source pages',
        value: state.sourceFilter,
        oninput: (e) => {
          state.sourceFilter = e.target.value;
          const pos = e.target.selectionStart;
          render();
          const input = app.querySelector('.source-filter');
          input.focus();
          input.setSelectionRange(pos, pos);
        },
      }),
      state.focus ? generateSelect(state.focus) : h('span', { class: 'new-page' },
        h('input', {
          type: 'text',
          placeholder: 'Page, e.g. /products',
          'aria-label': 'Source page',
          value: state.newPage,
          oninput: (e) => { state.newPage = e.target.value; },
        }),
        generateSelect(() => {
          const value = state.newPage.trim().replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0];
          return value ? toDaPath(value) : null;
        })),
      notLinked ? h('button', { type: 'button', class: 'btn', disabled: state.busy, onclick: ACTIONS.linkAll }, `Link all (${notLinked})`) : null,
      h('button', { type: 'button', class: 'btn primary', disabled: state.busy, onclick: () => refresh() }, state.busy ? 'Checking…' : 'Check again')));
}

function demoBar() {
  const { simulate } = state.backend;
  if (!simulate) return null;
  return h('details', { class: 'demo' },
    h('summary', {}, 'Demo: simulate changes'),
    h('div', { class: 'demo-buttons' }, Object.entries(simulate).map(([label, fn]) => h('button', {
      type: 'button',
      class: 'btn small',
      onclick: async () => {
        fn();
        state.backend.afterSimulate?.();
        if (label === 'Reset demo') await state.backend.writeJson(STORE_PATH, null);
        await refresh({ tone: 'informative', text: `Demo: ${label}.` });
      },
    }, label))));
}

function render() {
  const rows = visibleRows();
  app.replaceChildren(...[
    h('header', { class: 'top' },
      h('h1', {}, 'Omnichannel'),
      state.backend && state.canConfigure && !state.focus && !state.settings ? h('button', {
        type: 'button', class: 'btn', disabled: state.busy, onclick: SETTINGS.open, title: 'Set up channels, skills and folders',
      }, 'Settings') : null),
    state.backend && !state.settings ? toolbar() : null,
    state.message ? h('p', { class: `message ${state.message.tone}`, role: 'status' }, state.message.text) : null,
    state.backend ? entriesNotice() : null,
    state.settings ? settingsView() : null,
    state.backend && !state.settings ? table(rows) : null,
    state.backend && !state.settings ? demoBar() : null,
  ].filter(Boolean));
}

// ---------- boot ----------
function siteFromHash() {
  const [, org, repo] = window.location.hash.replace(/^#/, '').split('/');
  return org && repo ? { org, repo } : null;
}

async function connectDa() {
  const nx = params.get('nx') ? `https://${params.get('nx')}--da-nx--adobe.aem.live` : 'https://da.live';
  const timeout = new Promise((_, reject) => { setTimeout(() => reject(new Error('No answer from Experience Workspace after 8 seconds')), 8000); });
  const { default: DA_SDK } = await Promise.race([import(`${nx}/nx/utils/sdk.js`), timeout]);
  const sdk = await Promise.race([DA_SDK, timeout]);
  const ctx = sdk.context ?? {};
  const hashSite = siteFromHash();
  const site = hashSite ?? { org: params.get('org') ?? ctx.org, repo: params.get('repo') ?? ctx.repo };
  if (!site.org || !site.repo) throw new Error('No site. Open with #/<org>/<site>.');
  // Panel mode: DA opened the app in the editor for a page. The full app is opened with #/<org>/<site>.
  const pagePath = !hashSite && ctx.path && !ctx.path.startsWith('/tools/') && ctx.path !== '/' ? ctx.path : null;
  if (pagePath) {
    state.focus = pagePath.endsWith('.html') ? pagePath : `${pagePath}.html`;
  }
  return createDaBackend({
    ...site,
    token: sdk.token,
    daFetch: sdk.actions?.daFetch,
    setPrompt: sdk.actions?.setPrompt,
  });
}

async function boot() {
  const inFrame = window.parent !== window;
  const mock = params.has('mock') || !inFrame;
  render();
  try {
    state.backend = mock ? createMockBackend() : await connectDa();
    if (mock && params.get('page')) state.focus = toDaPath(params.get('page'));
  } catch (error) {
    state.message = { tone: 'negative', text: `${error.message} Showing demo data instead.` };
    state.backend = createMockBackend();
  }
  if (state.backend.mode === 'mock' && !state.message) {
    state.message = { tone: 'informative', text: 'Demo mode: open this app from da.live to work on a real site.' };
  }
  if (!state.focus) {
    // Settings is only offered to users who can save the channel config; DA enforces it on save too.
    state.backend.canWrite?.(CHANNELS_PATH).then((ok) => {
      state.canConfigure = ok;
      render();
    }).catch(() => {});
  }
  await refresh(state.message);
  if (state.focus) {
    if (await loadSiteConfig()) render(); // panel: only for the channel doc links
  } else await checkEntries();
  // #/<org>/<site>/setup (link from the omni-setup skill): add the missing site-config rows right away.
  const setup = window.location.hash.split('/')[3] === 'setup';
  const { entries } = state;
  if (setup && entries && state.backend.writeConfig && !(entries.apps && entries.library && entries.editor)) {
    await SETTINGS.addEntries();
  }
}

boot();
