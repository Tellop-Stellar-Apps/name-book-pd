/**
 * `app/use-change.ts`: a form that is emptied once its change went through is
 * emptied also when that is told late, here or in another tab. Left as it was,
 * it would send the same thing again with one more press.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { browser, leaveAll, openPage, standInNetwork } from './fixtures/press/page.mjs';
import { words } from './fixtures/press/twice.mjs';
import { ENDPOINTS, WALLET, signAs } from './fixtures/stellar/fake-network.mjs';

const { createElement, useState } = await import('react');
const { Asset, Operation } = await import('@stellar/stellar-sdk');
const { Button } = await import('../components/ui/button.jsx');
const { Input } = await import('../components/ui/input.jsx');
const { HeldChangeLine, useHeldChange } = await import('../app/held-change.tsx');
const { useChange } = await import('../app/use-change.ts');
const { OutcomeLine } = await import('../app/wallet-card.tsx');
const { changeAccount } = await import('../lib/stellar/change.ts');
const { heldText, readHeld, sendHeld } = await import('../lib/stellar/held-change.ts');
const { buildPayment } = await import('../lib/stellar/horizon.ts');

const ME = WALLET.publicKey();

const payment = (amount) => (onStage) => changeAccount(ME, () => [Operation.payment({ destination: ME, asset: Asset.native(), amount })], onStage);

/** The smallest form that sends an amount. `emptied` notes each time it is emptied because its change went through. */
function PayForm({ emptied, work }) {
  const [typed, setTyped] = useState('');
  const [working, setWorking] = useState(false);
  const held = useHeldChange(ME, () => {});
  const desk = { busy: working || held.hash !== null, onBusy: setWorking, holds: held.holds, wentThrough: held.wentThrough, onChanged() {} };
  const change = useChange(desk, () => undefined);
  const pay = (event) => {
    event.preventDefault();
    if (typed === '') return;
    void change.start(work(typed), () => `Paid ${typed}`, () => {
      emptied.push(typed);
      setTyped('');
    });
  };
  const write = (event) => {
    change.clear();
    setTyped(event.target.value);
  };
  return createElement(
    'form',
    { onSubmit: pay },
    createElement(Input, { onChange: write, value: typed }),
    createElement(Button, { disabled: desk.busy, type: 'submit' }, 'Pay'),
    createElement(OutcomeLine, { locale: 'en', outcome: change.outcome }),
    createElement(HeldChangeLine, { busy: working, held, locale: 'en' }),
  );
}

async function withForm(check) {
  const network = standInNetwork(() => {
    throw new Error('no contract is asked here');
  });
  try {
    const tabs = browser();
    const openForm = (work = payment) => {
      const emptied = [];
      const window = tabs.openTab();
      const page = openPage(createElement(PayForm, { emptied, work }));
      return Object.assign(page, { emptied, window, amount: () => page.fields('Pay')[0].value });
    };
    /** Pays `amount` on a network that does not tell the end. */
    const payLate = async (page, amount) => {
      network.state.slow = true;
      page.type('Pay', amount);
      page.press('Pay');
      await page.until(() => page.lineButton() !== undefined, 'it may still go through');
    };
    /** Presses “Check again” and waits for the end. */
    const checkAgain = async (page) => {
      page.lineButton().onClick();
      await page.until(() => page.lineButton() === undefined, 'its end is told');
      await page.settle();
    };
    await check({ network, state: network.state, openForm, payLate, checkAgain });
  } finally {
    leaveAll();
    network.restore();
  }
}

/** The network’s clock passes the last second of whatever was sent: it can no longer go through. */
const tooLate = (state) => Object.assign(state, { closeTime: Math.floor(Date.now() / 1000) + 3_600, oldestCloseTime: 1 });

test('told at once, the form is emptied once and the line says what was paid', async () => {
  await withForm(async ({ state, openForm }) => {
    const page = openForm();
    page.type('Pay', '5');
    page.press('Pay');
    await page.until(() => page.text().includes('Paid 5'), 'it is paid');
    await page.settle();
    assert.deepEqual([page.emptied, page.amount(), state.landed], [['5'], '', ['payment']]);
  });
});

test('told late, the form is emptied once, and one more press sends nothing', async () => {
  await withForm(async ({ network, state, openForm, payLate, checkAgain }) => {
    const page = openForm();
    await payLate(page, '5');
    assert.deepEqual([page.emptied, page.amount()], [[], '5'], 'until the end is known, what was typed stays');
    network.land();
    await checkAgain(page);
    assert.ok(page.text().includes(words('wallet.confirmed')));
    page.press('Pay');
    await page.settle();
    assert.deepEqual([page.emptied, page.amount(), state.approvals], [['5'], '', 1]);
  });
});

test('told in another tab, the form of this one is emptied once, and the network is not asked again', async () => {
  await withForm(async ({ network, state, openForm, payLate, checkAgain }) => {
    const page = openForm();
    await payLate(page, '5');
    const other = openForm();
    other.type('Pay', '7');
    network.land();
    await checkAgain(other);
    const asked = state.asked.length;
    globalThis.window = page.window;
    await page.settle();
    assert.ok(page.text().includes(words('wallet.confirmed')), 'this tab says it in the same line');
    page.press('Pay');
    await page.settle();
    assert.deepEqual([page.emptied, page.amount(), state.approvals, state.asked.length], [['5'], '', 1, asked]);
    globalThis.window = other.window;
    assert.deepEqual([other.emptied, other.amount()], [[], '7'], 'what the other tab wrote for itself stays');
  });
});

test('told in another tab while this one’s button still waits, the form is emptied once and the end is said once', async () => {
  for (const [last, line, label] of [
    [{ ok: false, reason: 'still-pending', hash: null }, true, 'the network never told this tab'],
    [{ ok: true, hash: 'a'.repeat(64) }, false, 'the network told this tab too'],
  ]) {
    await withForm(async ({ state, openForm, checkAgain }) => {
      const built = await buildPayment({ from: ME, to: ME, amount: '5' }, ENDPOINTS);
      let answer;
      const waits = new Promise((resolve) => {
        answer = resolve;
      });
      const page = openForm(() => () => sendHeld(ME, async () => ({ ok: true, signedXdr: signAs(WALLET, built.xdr) }), () => waits));
      page.type('Pay', '5');
      page.press('Pay');
      await page.until(() => heldText(ME) !== null, 'it is sent');
      const { hash } = readHeld(heldText(ME));
      const other = openForm();
      state.answerAs = { hash, status: 'SUCCESS' };
      await checkAgain(other);
      globalThis.window = page.window;
      answer(last.ok ? { ok: true, hash } : last);
      await page.settle();
      assert.deepEqual([page.emptied, page.amount()], [['5'], ''], label);
      assert.deepEqual([page.text().includes(words('wallet.confirmed')), page.text().includes('Paid 5')], [line, !line], label);
      assert.equal(page.text().includes(words('error.stellarStillPending')), false, label);
    });
  }
});

test('one that can no longer go through leaves the form as it was, here and in another tab', async () => {
  await withForm(async ({ state, openForm, payLate, checkAgain }) => {
    const page = openForm();
    await payLate(page, '5');
    const other = openForm();
    tooLate(state);
    await checkAgain(other);
    globalThis.window = page.window;
    await page.settle();
    assert.ok(page.text().includes(words('error.stellarExpired')));
    assert.deepEqual([page.emptied, page.amount(), page.button('Pay').disabled], [[], '5', false]);
    await payLate(page, '6');
    await checkAgain(page);
    assert.deepEqual([page.emptied, page.amount()], [[], '6']);
  });
});

test('what was typed for something new since then stays, also when the end is told while the button waits', async () => {
  await withForm(async ({ network, state, openForm, payLate, checkAgain }) => {
    const page = openForm();
    await payLate(page, '5');
    page.type('Pay', '6');
    network.land();
    await checkAgain(page);
    assert.deepEqual([page.emptied, page.amount(), page.button('Pay').disabled], [[], '6', false]);
    state.slow = false;
    page.press('Pay');
    page.type('Pay', '7');
    await page.until(() => state.landed.length === 2, 'the second one goes through');
    await page.settle();
    assert.deepEqual([page.emptied, page.amount()], [[], '7']);
  });
});

test('a press that another tab’s change holds up sends nothing, and that change’s end does not empty this form', async () => {
  await withForm(async ({ network, state, openForm, payLate, checkAgain }) => {
    const page = openForm();
    page.type('Pay', '9');
    const { disabled, onClick, type } = page.button('Pay');
    assert.deepEqual([disabled, onClick, type], [false, undefined, 'submit']);
    // Drawn before the other tab's change, so its button does not rest yet.
    const { onSubmit } = page.form('Pay');
    const other = openForm();
    await payLate(other, '5');
    globalThis.window = page.window;
    onSubmit({ preventDefault() {} });
    await page.settle();
    assert.equal(state.approvals, 1, 'the wallet is not asked');
    network.land();
    await checkAgain(page);
    assert.deepEqual([page.emptied, page.amount()], [[], '9']);
    globalThis.window = other.window;
    await other.settle();
    assert.deepEqual([other.emptied, other.amount()], [['5'], '']);
  });
});
