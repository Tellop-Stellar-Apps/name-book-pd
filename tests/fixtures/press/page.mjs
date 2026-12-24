/**
 * Runs this app's own components without a browser. Their state is kept
 * between drawings, their effects run, and a check types and presses through
 * the props the page itself gave. Varial is a stand-in that approves with the
 * test wallet. The network is a stand-in test network that takes a sent change
 * at once, but may tell only later how it ended. Nothing reaches a network.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

export { standInNetwork } from './network.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../../../', import.meta.url);
const swc = require('next/dist/build/swc/index.js');
await swc.loadBindings();

const asModule = (code) => `data:text/javascript,${encodeURIComponent(code)}`;

/** The project's language, set here to English whatever the project says. */
const LANGUAGE = asModule(
  `export { readWords } from ${JSON.stringify(new URL('lib/i18n/language.node.js', root).href)};
   export function readLanguage() { return JSON.stringify({ language: 'en' }); }`,
);

const VARIAL = asModule(`
  const wallet = () => globalThis.standInVarial;
  const api = {
    isConnected: async () => ({ isConnected: true }),
    isAllowed: async () => ({ isAllowed: wallet().allowed === true }),
    getAddress: async () => ({ address: wallet().address }),
    requestAccess: async () => {
      wallet().allowed = true;
      return { address: wallet().address };
    },
    getNetwork: async () => ({ network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015' }),
    signTransaction: async (change) => wallet().sign(change),
  };
  export default api;
  export const { isConnected, isAllowed, getAddress, requestAccess, getNetwork, signTransaction } = api;
`);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '#project-language') return { url: LANGUAGE, shortCircuit: true };
    if (specifier === '@stellar/freighter-api') return { url: VARIAL, shortCircuit: true };
    if (specifier.startsWith('@/')) {
      for (const ending of ['.jsx', '.js', '/index.js']) {
        const candidate = new URL(`${specifier.slice(2)}${ending}`, root);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const typed = url.endsWith('.tsx');
    if (!typed && !url.endsWith('.jsx')) return nextLoad(url, context);
    const { code } = swc.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: typed ? { syntax: 'typescript', tsx: true } : { syntax: 'ecmascript', jsx: true },
        transform: { react: { runtime: 'automatic' } },
        target: 'es2022',
      },
      module: { type: 'es6' },
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

const React = await import('react');
const inside = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
const realTimeout = globalThis.setTimeout;
/** The kit's pieces that are not opened up: a check works with the props the page gave them. */
const PIECES = new Set(['Button', 'Input', 'Textarea', 'Spinner', 'DateField', 'Slider', 'Checkbox']);

const same = (a, b) => a !== undefined && b !== undefined && a.length === b.length && a.every((value, at) => Object.is(value, b[at]));

const openPages = new Set();

/** Leaves every page still open. A check that failed half way would otherwise leave a page's clock running. */
export function leaveAll() {
  for (const page of [...openPages]) page.leave();
}

/** Draws `element` and keeps it drawn until `leave`, as one open page. */
export function openPage(element) {
  const places = new Map();
  const due = [];
  let drawn = [];
  let stale = true;
  /** The form being drawn, so that a field and a button know which form is theirs. */
  let within = null;
  /** Whether what is drawn stands in the line about a change that may still go through. */
  let inLine = false;
  /** The button that a person pressed last, and its place: what a form holds is kept by its place, also when its button changes its words. */
  let pressed = null;

  const hooksFor = (cells, here) => {
    let at = 0;
    const cell = (start) => {
      if (cells.length === at) cells.push(start());
      at += 1;
      return cells[at - 1];
    };
    const kept = (make, needs) => {
      const held = cell(() => ({ needs: undefined }));
      if (!same(held.needs, needs)) Object.assign(held, { needs, value: make() });
      return held.value;
    };
    const effect = (work, needs) => {
      const held = cell(() => ({ effect: true, needs: undefined, stop: undefined }));
      if (same(held.needs, needs)) return;
      held.needs = needs ?? [NaN];
      due.push(() => {
        held.stop?.();
        held.stop = work() ?? undefined;
      });
    };
    const state = (start) => {
      const held = cell(() => {
        const made = { value: typeof start === 'function' ? start() : start };
        made.set = (next) => {
          const value = typeof next === 'function' ? next(made.value) : next;
          if (Object.is(value, made.value)) return;
          made.value = value;
          stale = true;
        };
        return made;
      });
      return [held.value, held.set];
    };
    return {
      useState: state,
      useRef: (start) => cell(() => ({ current: start })),
      useId: () => `${here}:${cell(() => ({ id: at })).id}`,
      useMemo: kept,
      useCallback: (work, needs) => kept(() => work, needs),
      useContext: (context) => context._currentValue,
      useEffect: effect,
      useLayoutEffect: effect,
      useSyncExternalStore(subscribe, read) {
        const [, again] = state(0);
        const held = cell(() => ({ value: undefined }));
        held.value = read();
        effect(() => {
          const look = () => {
            if (!Object.is(read(), held.value)) again((turn) => turn + 1);
          };
          look();
          return subscribe(look);
        }, [subscribe]);
        return held.value;
      },
    };
  };

  const open = (node, path, seen) => {
    if (node === null || node === undefined || typeof node === 'boolean') return;
    if (Array.isArray(node)) {
      node.forEach((child, at) => open(child, `${path}/${child?.key ?? at}`, seen));
      return;
    }
    if (typeof node !== 'object') {
      drawn.push({ text: String(node) });
      return;
    }
    const { type, props, key } = node;
    const name = typeof type === 'string' ? type : (type?.displayName ?? type?.name ?? 'piece');
    const here = `${path}>${name}${key === null ? '' : `#${key}`}`;
    if (typeof type !== 'function' || PIECES.has(name)) {
      const before = { within, inLine };
      if (name === 'form') within = props;
      if (props?.['data-held-change'] !== undefined || props?.['data-arcade-state'] === 'pending') inLine = true;
      drawn.push({ name, props, form: within, inLine, place: here });
      open(props?.children, here, seen);
      ({ within, inLine } = before);
      return;
    }
    seen.add(here);
    if (!places.has(here)) places.set(here, []);
    const before = inside.H;
    inside.H = hooksFor(places.get(here), here);
    let made;
    try {
      made = type(props);
    } finally {
      inside.H = before;
    }
    open(made, here, seen);
  };

  const stop = (cells) => {
    for (const held of cells) if (held.effect) held.stop?.();
  };

  const again = () => {
    for (let turn = 0; stale || due.length > 0; turn += 1) {
      if (turn > 100) throw new Error('the page never came to rest');
      stale = false;
      drawn = [];
      const seen = new Set();
      open(element, '', seen);
      for (const [path, cells] of places) {
        if (seen.has(path)) continue;
        stop(cells);
        places.delete(path);
      }
      for (const run of due.splice(0)) run();
    }
    return drawn;
  };

  const wordsIn = (node) => {
    if (Array.isArray(node)) return node.map(wordsIn).join('');
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    return node !== null && typeof node === 'object' ? wordsIn(node.props?.children) : '';
  };

  const buttonPart = (words) => again().find((part) => part.name === 'Button' && wordsIn(part.props.children).trim() === words);

  const pressPart = (part) => {
    if (part.props.disabled) return false;
    pressed = part;
    if (part.props.type === 'submit') part.form.onSubmit({ preventDefault() {} });
    else part.props.onClick();
    again();
    return true;
  };

  const page = {
    text: () => again().filter((part) => part.text !== undefined).map((part) => part.text).join('\n'),
    /** The button with these words on it, as the page gave it, or `undefined`. */
    button: (words) => buttonPart(words)?.props,
    buttons: () => again().filter((part) => part.name === 'Button').map((part) => `${wordsIn(part.props.children).trim()}${part.props.disabled ? ' (rests)' : ''}`),
    /** What the page gave the first piece of the kit with this name, or `undefined`. */
    piece: (name) => again().find((part) => part.name === name)?.props,
    /** The fields of the form that the button with these words sends. */
    fields(words) {
      const form = buttonPart(words)?.form;
      return again().filter((part) => (part.name === 'Input' || part.name === 'Textarea') && part.form === form).map((part) => part.props);
    },
    /** What the page gave every piece of the kit with this name, in order. */
    pieces: (name) => again().filter((part) => part.name === name).map((part) => part.props),
    /** The form that the button with these words sends, as the page gave it. */
    form: (words) => buttonPart(words)?.form,
    /** Types into the fields of the form that the button with these words sends, in order. */
    type(words, ...values) {
      values.forEach((value, at) => {
        const field = page.fields(words)[at];
        if (field === undefined || field.disabled) throw new Error(`no field ${at} to type in for ${words}\n${page.buttons().join(' | ')}`);
        field.onChange({ target: { value } });
        again();
      });
    },
    /** Hands a file to the page's drop place number `at` (0 is the first), as the computer's own window does. */
    choose(at, file) {
      const place = again().filter((part) => part.name === 'input' && part.props.type === 'file')[at];
      if (place === undefined) throw new Error(`no drop place ${at}\n${page.text()}`);
      place.props.onChange({ target: { files: [file], value: '' } });
      again();
    },
    /** The "Check again" that stands with the sentence about a change that may still go through. */
    lineButton: () => again().find((part) => part.name === 'Button' && part.inLine)?.props,
    /** Presses a button as a person can: a resting one does nothing, and the answer says so. */
    press(words) {
      const part = buttonPart(words);
      if (part === undefined) throw new Error(`no such button: ${words}\n${page.buttons().join(' | ')}\n${page.text()}`);
      return pressPart(part);
    },
    lastPressed: () => wordsIn(pressed.props.children).trim(),
    /** Presses what now stands in the place of the button pressed last, as `press` does; `false` too when nothing stands there. */
    pressInPlace() {
      const part = again().find(({ name, place }) => name === 'Button' && place === pressed.place);
      return part !== undefined && pressPart(part);
    },
    /** Lets everything underway end: the page has said the same thing for a while. */
    async settle() {
      for (let quiet = 0, last = ''; quiet < 60; quiet += 1) {
        await new Promise((done) => realTimeout(done, 2));
        const now = `${page.buttons().join('|')}\n${page.text()}`;
        if (now !== last) quiet = 0;
        last = now;
      }
    },
    async until(wanted, label) {
      const start = Date.now();
      while (!wanted()) {
        if (Date.now() - start > 5_000) throw new Error(`never happened: ${label}\n${page.buttons().join(' | ')}\n${page.text()}`);
        await new Promise((done) => realTimeout(done, 2));
        again();
      }
    },
    leave() {
      for (const cells of places.values()) stop(cells);
      places.clear();
      openPages.delete(page);
    },
  };
  openPages.add(page);
  again();
  return page;
}

/** One browser: what its tabs share. `openTab` makes the next page drawn belong to a new tab of it. */
export function browser() {
  const kept = new Map();
  const locked = new Set();
  const tabs = new Set();
  // As a browser does, every other tab is told of a change to what is kept.
  const tell = (key, oldValue, newValue) => {
    for (const tab of tabs) if (tab !== globalThis.window) tab.dispatchEvent(Object.assign(new Event('storage'), { key, oldValue, newValue }));
  };
  const localStorage = {
    getItem: (key) => kept.get(key) ?? null,
    setItem(key, value) {
      const oldValue = kept.get(key) ?? null;
      kept.set(key, String(value));
      tell(key, oldValue, String(value));
    },
    removeItem(key) {
      const oldValue = kept.get(key) ?? null;
      kept.delete(key);
      tell(key, oldValue, null);
    },
  };
  const locks = {
    async request(name, options, work) {
      if (locked.has(name)) return work(null);
      locked.add(name);
      try {
        return await work({ name });
      } finally {
        locked.delete(name);
      }
    },
  };
  return {
    kept,
    openTab() {
      const tab = Object.assign(new EventTarget(), { localStorage, navigator: { locks }, location: { protocol: 'http:', origin: 'http://localhost:3000', href: 'http://localhost:3000/', reload() {} } });
      for (const name of ['window', 'self', 'top', 'parent']) tab[name] = tab;
      tabs.add(tab);
      globalThis.window = tab;
      return tab;
    },
  };
}
