/**
 * The wallet card on a page, pressed as a person presses it: the wallet is
 * asked only by a press, and a page opened later finds the wallet it was allowed.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { browser, leaveAll, openPage, standInNetwork } from './fixtures/press/page.mjs';
import { words } from './fixtures/press/twice.mjs';
import { WALLET } from './fixtures/stellar/fake-network.mjs';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { HeldChangeLine } = await import('../app/held-change.tsx');
const { WaitButton, WalletCard } = await import('../app/wallet-card.tsx');

test('the first page connects on a press, and the next one is connected as it opens', async () => {
  const network = standInNetwork(() => {
    throw new Error('the wallet card asks no contract');
  });
  try {
    const tabs = browser();
    const seen = [];
    const card = () => createElement(WalletCard, { locale: 'en', onWallet: (wallet) => seen.push(wallet) });

    tabs.openTab();
    const first = openPage(card());
    await first.until(() => first.button(words('wallet.connect'))?.disabled === false, 'the wallet can be connected');
    await first.settle();
    assert.ok(!seen.some((wallet) => wallet.kind === 'connected'), 'nothing is connected before the press');
    first.press(words('wallet.connect'));
    await first.until(() => first.text().includes('10,000 test XLM'), 'the wallet’s test XLM is read');
    assert.deepEqual(seen.at(-1), { kind: 'connected', address: WALLET.publicKey(), testMoney: BigInt(100_000_000_000) });
    first.leave();

    tabs.openTab();
    const second = openPage(card());
    await second.until(() => second.text().includes('10,000 test XLM'), 'the page opened later finds the wallet');
    assert.equal(second.button(words('wallet.connect')), undefined);
    assert.equal(network.state.approvals, 0);
    second.leave();
  } finally {
    leaveAll();
    network.restore();
  }
});

test('inside a form, only a button that says so sends the form', () => {
  const button = (type) => renderToStaticMarkup(createElement(WaitButton, { busy: false, locale: 'en', onClick() {}, wait: null, ...type }, 'Get it'));
  assert.match(button({}), /<button[^>]* type="button"/u);
  assert.match(button({ type: 'submit' }), /<button[^>]* type="submit"/u);
  // The line about a change that may still go through can stand inside a form too.
  const held = { hash: 'a'.repeat(64), checking: false, ended: null, check() {}, holds: () => true, wentThrough: () => false };
  assert.match(renderToStaticMarkup(createElement(HeldChangeLine, { busy: false, held, locale: 'en' })), /<button[^>]* type="button"/u);
});
