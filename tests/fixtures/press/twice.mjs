/**
 * The checks every change that moves something must pass on the real page,
 * pressed as a person presses it: a slow network never makes the same change
 * happen twice, whether the button is pressed again, the page is loaded again,
 * or the end is told late, here or in another tab.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { browser, leaveAll, openPage, standInNetwork } from './page.mjs';

const { t } = await import('../../../lib/i18n/index.js');

/** The app's own words for a key, as the page under check draws them. */
export const words = (key) => t(key, 'en');

/** The browser's notes of a change that may still go through. The app may keep other things there, such as an opening line. */
const heldNotes = (tabs) => [...tabs.kept.keys()].filter((name) => name.includes('.held.'));

/** Opens the page in a new tab with the wallet connected. `ready` is the button that is there once it is connected. */
export async function connected(tabs, element, ready) {
  tabs.openTab();
  const page = openPage(element());
  // A wallet that allowed this page before is there at once; only the first page asks.
  if (globalThis.standInVarial.allowed !== true) {
    await page.until(() => page.button(words('wallet.connect'))?.disabled === false, 'the wallet is there');
    page.press(words('wallet.connect'));
  }
  await page.until(() => page.button(words(ready)) !== undefined, `“${words(ready)}” is there`);
  await page.settle();
  return page;
}

/**
 * `what` is the change in words and `call` its name on the network (a
 * contract's call, or a built-in step like "payment"). `start`
 * does all a person does to make it, and answers whether the page let them:
 * a button that rests does not. `left` is what the wallet card says is left in
 * the wallet (`holds`) once the change went through. `read` answers questions to Horizon.
 * `stays` is only for a button that stands there for one more of the same by
 * design, such as one more copy: the page then has to say that the first went
 * through, and the button is not pressed as it stands. `goes` is for a form
 * that goes with its change, whatever stands in it, because the same thing
 * cannot be done again.
 */
export function goesThroughOnce({ what, call, answer, holds, read, left, element, ready, start, again = start, stays = false, goes = false }) {
  const slowly = async (check) => {
    const network = standInNetwork(answer, holds, read);
    try {
      const tabs = browser();
      const page = await connected(tabs, element, ready);
      network.state.slow = true;
      assert.equal(await start(page), true, 'the first press is taken');
      await page.until(() => page.text().includes(words('error.stellarStillPending')), 'the page says it may still go through');
      assert.equal(network.state.sent, 1);
      await check({ network, tabs, page });
      assert.deepEqual(network.state.unanswered, [], 'every question to the network had an answer written for it');
    } finally {
      leaveAll();
      network.restore();
    }
  };

  test(`${what}: pressed again while the network is slow, it still goes through once`, async () => {
    await slowly(async ({ network, page }) => {
      network.land();
      assert.deepEqual(network.state.landed, [call], 'the first one went through');
      await start(page);
      await page.settle();
      network.land();
      assert.deepEqual(network.state.landed, [call], 'and no second one did');
      assert.equal(network.state.approvals, 1, 'the wallet was asked once');
      page.leave();
    });
  });

  test(`${what}: after a reload the page still knows of it, and “Check again” says how it ended`, async () => {
    await slowly(async ({ network, tabs, page: first }) => {
      first.leave();
      const page = await connected(tabs, element, ready);
      network.land();
      await start(page);
      await page.settle();
      network.land();
      assert.deepEqual(network.state.landed, [call], 'it went through once');
      const check = page.lineButton();
      assert.equal(check?.disabled, false, 'the line about it has its own “Check again”');
      check.onClick();
      await page.until(() => page.text().includes(words('wallet.confirmed')), 'the page says that it went through');
      await page.until(() => page.text().includes(left), `the wallet's test XLM is read again: ${left}`);
      assert.equal(page.lineButton(), undefined, 'nothing is left to check');
      assert.equal(heldNotes(tabs).length, 0, 'and nothing is kept of it');
      page.leave();
    });
  });

  /** What stands in the place of the button that made the change, pressed as the page left it: nothing typed again, nothing opened again. */
  const nothingMore = async (network, page) => {
    assert.ok(page.text().includes(words('wallet.confirmed')), 'the page says that it went through');
    if (stays) return;
    page.pressInPlace();
    await page.settle();
    network.land();
    assert.equal(network.state.approvals, 1, `“${page.lastPressed()}”, pressed as it stands, asks the wallet nothing`);
    assert.deepEqual(network.state.landed, [call], 'and nothing more goes through');
  };

  test(`${what}: told late that it went through, the page holds nothing that sends it once more`, async () => {
    await slowly(async ({ network, page }) => {
      network.land();
      page.lineButton().onClick();
      await page.until(() => page.lineButton() === undefined, 'its end is known');
      await page.settle();
      await nothingMore(network, page);
      page.leave();
    });
  });

  test(`${what}: told in another tab that it went through, this one says so too and holds nothing that sends it once more`, async () => {
    await slowly(async ({ network, tabs, page }) => {
      const here = globalThis.window;
      const other = await connected(tabs, element, ready);
      network.land();
      other.lineButton().onClick();
      await other.until(() => other.text().includes(words('wallet.confirmed')), 'the other tab says that it went through');
      await other.settle();
      other.leave();
      globalThis.window = here;
      await page.settle();
      assert.equal(page.lineButton(), undefined, 'nothing is left to check');
      await nothingMore(network, page);
      page.leave();
    });
  });

  test(`${what}: what is written for another one before its end is told stays in the form`, async () => {
    await slowly(async ({ network, page }) => {
      const button = page.lastPressed();
      const fields = () => (page.form(button) ? page.fields(button) : []);
      // Fields that rest until the end is told, or a press with no form: nothing can be written meanwhile.
      const written = fields().some(({ disabled }) => disabled) ? [] : fields().map((_, at) => String(at + 2));
      if (written.length > 0) page.type(button, ...written);
      network.land();
      page.lineButton().onClick();
      await page.until(() => page.lineButton() === undefined, 'its end is known');
      await page.settle();
      if (written.length > 0) assert.deepEqual(fields().map(({ value }) => value), goes ? [] : written);
      page.leave();
    });
  });

  test(`${what}: a kept note this page cannot read is told in every tab and after a reload, and the press that meets it sends nothing`, async () => {
    await slowly(async ({ network, tabs, page: first }) => {
      network.land();
      const unreadable = words('wallet.heldUnreadable');
      const firstTab = globalThis.window;
      const [name] = heldNotes(tabs);
      tabs.openTab().localStorage.setItem(name, '{');
      globalThis.window = firstTab;
      await first.until(() => first.text().includes(unreadable), 'the open tab says so');
      const page = await connected(tabs, element, ready);
      assert.ok(page.text().includes(unreadable), 'the page opened again says so');
      assert.equal(heldNotes(tabs).length, 1, 'opening the page removes nothing');
      const secondTab = globalThis.window;
      await start(page);
      await page.settle();
      assert.equal(network.state.approvals, 1, 'that press asks the wallet nothing');
      assert.equal(network.state.sent, 1, 'and sends nothing');
      assert.equal(heldNotes(tabs).length, 0, 'it removes the note');
      assert.ok(page.text().includes(unreadable), 'the tab that pressed still says so');
      globalThis.window = firstTab;
      assert.ok(first.text().includes(unreadable), 'and so does the other tab');
      first.leave();
      globalThis.window = secondTab;
      await again(page);
      await page.settle();
      assert.equal(network.state.sent, 2, 'the next press sends');
      assert.ok(!page.text().includes(unreadable), 'and the line goes');
      page.leave();
    });
  });
}
