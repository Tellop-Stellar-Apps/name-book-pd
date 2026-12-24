/**
 * The page as it is drawn, before and after publishing, and its words: nothing
 * is asked of the network, in English and in Turkish.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { leaveAll, openPage } from './fixtures/press/page.mjs';
import { CONTRACT_ID, WALLET, captureConsole, installFakeNetwork } from './fixtures/stellar/fake-network.mjs';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { t } = await import('../lib/i18n/index.js');
const { MONEY_REFUSALS, NAME_REFUSALS, SEND_STOPS, isName } = await import('../lib/stellar/names.ts');
const { BeforePublishing } = await import('../app/before-publishing.tsx');
const { MyName } = await import('../app/my-name.tsx');
const { nearestName, refusalWords } = await import('../app/name-words.ts');
const { default: Page } = await import('../app/page.tsx');

const root = fileURLToPath(new URL('../', import.meta.url));
const NOW = 1_798_100_000;
const DAY = 86_400;
const wordsOf = (locale) => JSON.parse(readFileSync(`${root}lib/i18n/locales/${locale}.json`, 'utf8'));
const plain = (html) => html.replaceAll(/<!--.*?-->/gu, '').replaceAll('&#x27;', "'");
const times = (page, words) => page.split(words).length - 1;

/** Draws as the server does, and holds that nothing was asked or written to the console meanwhile. */
function drawn(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return plain(renderToString(element));
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual([network.requests, quiet.seen], [[], []]);
  }
}

test('before publishing: a page of eight names marked as an example, and what goes into each value', () => {
  for (const locale of ['en', 'tr']) {
    const page = drawn(createElement(BeforePublishing, { locale, now: NOW }));
    assert.equal(times(page, t('name.exampleBadge', locale)) >= 2, true);
    assert.equal(times(page, 'class="book-letter"'), 7);
    assert.equal(times(page, '<li data-state='), 8);
    for (const key of ['name.exampleNote', 'name.stateTaken', 'name.markEnded', 'stellarValue.names.money_contract', 'name.valueDeposit', 'name.valueDays']) {
      assert.ok(page.includes(t(key, locale)), `${locale} ${key}`);
    }
    for (const label of ['Money contract', 'Deposit', 'Days kept']) assert.ok(page.includes(`>${label}</h3>`), label);
    // Nothing here can take a name or send to a made-up address.
    for (const key of ['name.takeAction', 'name.sendAction']) assert.ok(!page.includes(`>${t(key, locale)}<`), `${locale} ${key}`);
  }
});

test('the example’s search line works: a name in it, one that is free, one whose time is over, and no name at all', () => {
  try {
    const page = openPage(createElement(BeforePublishing, { locale: 'en', now: NOW }));
    const look = (name) => {
      page.type(t('name.searchAction', 'en'), name);
      page.press(t('name.searchAction', 'en'));
      return page.text();
    };
    assert.match(page.text(), /GEXAMPLE\w{44}0001/u);
    page.press('zeynep');
    assert.match(page.text(), /GEXAMPLE\w{44}0008/u);
    assert.ok(look('nobody-yet').includes(t('name.freeLine', 'en')));
    assert.ok(look('tea-house').includes(t('name.stateEnded', 'en')));
    assert.ok(look('Tea House').includes(t('name.rule', 'en')));
    page.press('tea-house');
    assert.ok(page.text().includes(t('name.stateEnded', 'en')));
  } finally {
    leaveAll();
  }
});

test('the first page shows the example with no record, and the book itself once Tellop has written one', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'name-book-'));
  const here = process.cwd();
  try {
    process.chdir(folder);
    const before = drawn(await Page());
    for (const key of ['app.title', 'app.tagline', 'stellar.testNetwork', 'name.exampleNote', 'name.knowWho', 'name.knowCleared']) assert.ok(before.includes(t(key, 'en')), key);
    assert.ok(before.includes('data-tellop-app-marker="ok"') && !before.includes(t('name.mineTitle', 'en')));
    mkdirSync('stellar/contracts', { recursive: true });
    writeFileSync('stellar/contracts/names.json', JSON.stringify({ contractId: CONTRACT_ID, publishedAt: '2026-12-01T09:00:00Z', wasmSha256: 'ab'.repeat(32), checked: false }));
    const after = drawn(await Page());
    for (const key of ['name.searchLabel', 'name.restHint', 'name.mineTitle', 'name.newestTitle', 'name.bookAddress', 'name.knowWho']) assert.ok(after.includes(t(key, 'en')), key);
    assert.ok(after.includes(CONTRACT_ID) && !after.includes(t('name.exampleBadge', 'en')));
  } finally {
    process.chdir(here);
    rmSync(folder, { recursive: true, force: true });
  }
});

test('the wallet’s own name: one mark for each day, and under every name what to do with one it never took', () => {
  const book = { moneyContract: CONTRACT_ID, deposit: BigInt(50_000_000), daysKept: 30, names: 1, waiting: BigInt(0), now: NOW };
  const own = (left, state, locale = 'en') => {
    const endsAt = NOW + left;
    const entry = { name: 'ada', holder: WALLET.publicKey(), place: 1, endsAt, freeAt: endsAt + 3 * DAY, state };
    const desk = { wallet: { kind: 'connected', address: WALLET.publicKey(), testMoney: BigInt(0) }, working: false, busy: false, onBusy() {}, holds: () => false, wentThrough: () => false, onChanged() {}, keepAsking: () => () => {}, book, mine: { kind: 'read', value: { ok: true, entry, waiting: BigInt(0) }, missed: null }, mineAgain() {} };
    const page = drawn(createElement(MyName, { contractId: CONTRACT_ID, desk, locale, onLook() {} }));
    assert.ok(page.includes(t('name.handedToYou', locale)), `${state} ${locale}`);
    return { page, marks: ['gone', 'kept', 'last'].map((day) => times(page, `data-day="${day}"`)) };
  };
  assert.deepEqual(own(30 * DAY, 'running').marks, [0, 30, 3]);
  assert.deepEqual(own(12 * DAY + 1, 'running').marks, [17, 13, 3]);
  // Just renewed, on a page whose clock was read five days ago: never more days than the book gives.
  assert.ok(own(35 * DAY, 'running').page.includes(t('name.daysLeft', 'en', { days: '30', more: '3' })));
  const last = own(1, 'running', 'tr');
  assert.deepEqual(last.marks, [29, 1, 3]);
  assert.ok(last.page.includes(t('name.daysLeft', 'tr', { days: '1', more: '3' })));
  assert.deepEqual(own(0, 'ended').marks, [30, 0, 3]);
  const almost = own(-3 * DAY + 1, 'ended');
  assert.deepEqual(almost.marks, [32, 0, 1]);
  assert.ok(almost.page.includes(t('name.daysToRenew', 'en', { days: '1' })));
  assert.deepEqual(own(-3 * DAY, 'free').marks, [0, 0, 0]);
});

test('the name a person may have meant is offered only when it is one', () => {
  const near = { 'Ada Lovelace': 'ada-lovelace', 'IŞIK_Çiğdem': 'isik-cigdem', 'İstanbul': 'istanbul', '@bob!': 'bob', 'tea  -  house-': 'tea-house', 'Zoë.7': 'zoe-7' };
  for (const [typed, name] of Object.entries(near)) assert.equal(nearestName(typed), name, typed);
  for (const typed of ['', 'ab', '7up', '日本', 'a'.repeat(21), '--']) assert.equal(nearestName(typed), null, typed);
  assert.ok(Object.values(near).every(isName));
});

test('every number the contract, the money or the page stops with has words of its own, and so has a stop with none', () => {
  const codes = [...Object.values(NAME_REFUSALS), ...Object.values(MONEY_REFUSALS), ...Object.values(SEND_STOPS), undefined];
  for (const locale of ['en', 'tr']) {
    const said = (code, taking) => refusalWords({ ok: false, reason: 'call-refused', hash: null, code }, taking, locale);
    assert.equal(new Set(codes.map((code) => said(code, true))).size, codes.length);
    assert.notEqual(said(MONEY_REFUSALS.balance, true), said(MONEY_REFUSALS.balance, false));
    assert.equal(said(MONEY_REFUSALS.balance, false), t('name.refused.noRoom', locale));
  }
  assert.equal(refusalWords({ ok: false, reason: 'unreachable', hash: null }, true, 'en'), undefined);
});

test('the app’s own words: the same names in both languages, each used, each with the same places to fill', () => {
  const [en, tr] = [wordsOf('en'), wordsOf('tr')];
  const own = Object.keys(en).filter((key) => key.startsWith('name.'));
  assert.deepEqual(Object.keys(tr).filter((key) => key.startsWith('name.')).sort(), [...own].sort());
  const code = readdirSync(`${root}app`).filter((name) => /\.tsx?$/u.test(name)).map((name) => readFileSync(`${root}app/${name}`, 'utf8')).join('\n');
  const places = (words) => (words.match(/\{\w+\}/gu) ?? []).sort();
  for (const key of own) {
    assert.ok(code.includes(`t('${key}'`), `${key} is used`);
    assert.deepEqual(places(tr[key]), places(en[key]), key);
    // The one placeholder is a name, and names have no language.
    if (key !== 'name.searchPlaceholder') assert.notEqual(tr[key], en[key], `${key} is written in Turkish`);
  }
  for (const key of ['app.title', 'app.tagline', 'wallet.introStart']) assert.notEqual(tr[key], en[key]);
});
