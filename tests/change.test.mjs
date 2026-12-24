/**
 * `lib/stellar/change.ts`: a change is approved once and sent once, whatever
 * the network tells. The network is the stand-in of `tests/fixtures/press/`.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Asset, Operation } from '@stellar/stellar-sdk';

import { browser, standInNetwork } from './fixtures/press/page.mjs';
import { CONTRACT_ID, FRIEND, WALLET, readBack, scBool } from './fixtures/stellar/fake-network.mjs';

const { buildSteps, changeAccount, changeContract } = await import('../lib/stellar/change.ts');
const { checkHeld, heldText } = await import('../lib/stellar/held-change.ts');

const ME = WALLET.publicKey();
const steps = () => [
  Operation.payment({ destination: FRIEND.publicKey(), asset: Asset.native(), amount: '1' }),
  Operation.payment({ destination: FRIEND.publicKey(), asset: Asset.native(), amount: '2' }),
];

async function inBrowser(check) {
  const network = standInNetwork(() => scBool(true));
  try {
    const tabs = browser();
    tabs.openTab();
    await check(network);
  } finally {
    network.restore();
  }
}

for (const [what, change] of [
  ['a contract call', (onStage) => changeContract(CONTRACT_ID, 'give', [{ type: 'address', value: ME }], ME, onStage)],
  ['built-in steps', (onStage) => changeAccount(ME, steps, onStage)],
]) {
  test(`${what}: prepared, approved and sent, one after another`, async () => {
    await inBrowser(async ({ state }) => {
      const stages = [];
      const end = await change((stage) => stages.push(stage));
      assert.equal(end.ok, true);
      assert.match(end.hash, /^[0-9a-f]{64}$/u);
      assert.deepEqual(stages, ['preparing', 'approving', 'sending']);
      assert.equal(state.approvals, 1);
      assert.equal(state.landed.length, 1);
      assert.equal(heldText(ME), null);
    });
  });

  test(`${what}: while the network is slow nothing more is sent, and Check again tells how it ended`, async () => {
    await inBrowser(async (network) => {
      network.state.slow = true;
      const first = await change();
      assert.equal(first.reason, 'still-pending');
      const second = await change();
      assert.equal(second.reason, 'another-change');
      assert.equal(second.hash, first.hash);
      assert.equal(network.state.approvals, 1);
      assert.equal(network.state.sent, 1);
      assert.equal(await checkHeld(ME), 'waiting');
      network.land();
      assert.equal(await checkHeld(ME), 'went-through');
      network.state.slow = false;
      assert.equal((await change()).ok, true);
      assert.equal(network.state.landed.length, 2);
    });
  });
}

test('built-in steps go in one change, signed for the test network, with a time limit the held change can count on', async () => {
  await inBrowser(async () => {
    const built = await buildSteps(ME, steps());
    assert.equal(built.ok, true);
    const change = readBack(built.xdr);
    assert.equal(change.operations.length, 2);
    const left = Number(change.timeBounds.maxTime) - Date.now() / 1000;
    assert.ok(left > 0 && left <= 300, String(left));
  });
});

test('steps the network could never take are refused before the wallet is asked', async () => {
  await inBrowser(async ({ state }) => {
    assert.equal((await changeAccount(ME, () => [])).reason, 'invalid-value');
    assert.equal((await changeAccount('G-not-a-wallet', steps)).reason, 'invalid-address');
    assert.equal((await changeAccount(ME, () => [Operation.payment({ destination: 'no', asset: Asset.native(), amount: '1' })])).reason, 'invalid-value');
    assert.equal(state.approvals, 0);
    assert.equal(state.sent, 0);
  });
});
