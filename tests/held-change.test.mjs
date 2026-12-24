/**
 * `lib/stellar/held-change.ts`: a change that may still go through is held, in
 * every tab of the browser, until the network says how it ended. The network is
 * the stand-in of `tests/fixtures/press/page.mjs`.
 */

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';

import { browser, standInNetwork } from './fixtures/press/page.mjs';
import { ENDPOINTS, WALLET, readBack, signAs } from './fixtures/stellar/fake-network.mjs';

const { checkHeld, forgetUnreadable, heldEnded, heldText, readHeld, sendHeld, watchHeld } = await import('../lib/stellar/held-change.ts');
const { buildPayment } = await import('../lib/stellar/horizon.ts');

const ME = WALLET.publicKey();
const LAST_MOMENT = () => readHeld(heldText(ME)).lastMoment;

/** Runs `check` in a browser's first tab, on the stand-in network, with a change ready to be approved. */
async function inBrowser(check) {
  const network = standInNetwork(() => {
    throw new Error('nothing is read here');
  });
  try {
    const tabs = browser();
    tabs.openTab();
    const built = await buildPayment({ from: ME, to: ME, amount: '1' }, ENDPOINTS);
    assert.ok(built.ok);
    const signedXdr = signAs(WALLET, built.xdr);
    await check({ network, tabs, approve: async () => ({ ok: true, signedXdr }) });
  } finally {
    network.restore();
  }
}

const waits = async () => ({ ok: false, reason: 'still-pending', hash: null });

test('a change is held before it is sent, and only its reference and its last second are kept', async () => {
  await inBrowser(async ({ tabs, approve }) => {
    let keptWhileSending = null;
    const answer = await sendHeld(ME, approve, async () => {
      keptWhileSending = heldText(ME);
      return waits();
    });
    assert.deepEqual(Object.keys(JSON.parse(keptWhileSending)).sort(), ['hash', 'lastMoment']);
    assert.equal(answer.reason, 'still-pending');
    assert.equal(answer.hash, readHeld(keptWhileSending).hash);
    assert.equal(tabs.kept.size, 1);
  });
});

test('no key and no signature, and nothing else of the signed change, is ever kept in the browser', async () => {
  await inBrowser(async ({ network, tabs, approve }) => {
    const written = [];
    const { localStorage } = globalThis.window;
    const { setItem } = localStorage;
    localStorage.setItem = (name, value) => {
      written.push(`${name} ${value}`);
      setItem(name, value);
    };
    network.state.slow = true;
    await sendHeld(ME, approve, waits);
    await checkHeld(ME, ENDPOINTS);
    assert.equal(written.length, 1, 'one record is written');

    const { signedXdr } = await approve();
    const signed = readBack(signedXdr);
    const [signature] = signed.signatures;
    const record = written[0];
    for (const [what, bytes] of [['the signature', signature.signature()], ['the signed change', Buffer.from(signedXdr, 'base64')], ['the private key', WALLET.rawSecretKey()]]) {
      for (const form of ['base64', 'hex']) assert.ok(!record.includes(Buffer.from(bytes).toString(form)), `${what}, as ${form}`);
    }
    assert.ok(!record.includes(WALLET.secret()), 'the private key as a wallet writes it');
    assert.doesNotMatch(record, /S[A-Z2-7]{55}/u, 'nothing shaped like a private key');
    // All there is: where it is kept (with the wallet's public address), the public reference, and the last second.
    assert.match(record, new RegExp(`^[a-z-]+\\.testnet\\.held\\.v1\\.${ME} \\{"hash":"[0-9a-f]{64}","lastMoment":[0-9]+\\}$`, 'u'));
    assert.deepEqual([...tabs.kept.keys()].length, 1);
  });
});

test('while one is held, nothing else is approved or sent, in this tab or after it was closed and opened again', async () => {
  await inBrowser(async ({ tabs, approve }) => {
    const first = await sendHeld(ME, approve, waits);
    const never = () => assert.fail('nothing may start');
    // Its reference is the earlier change's, so the reason says that it is another one.
    const refused = { ok: false, reason: 'another-change', hash: first.hash };
    assert.deepEqual(await sendHeld(ME, never, never), refused);
    tabs.openTab();
    assert.deepEqual(await sendHeld(ME, never, never), refused);
  });
});

test('two tabs at the same moment: the second one is told that another change is under way', async () => {
  await inBrowser(async ({ approve }) => {
    let approved;
    const waiting = new Promise((resolve) => {
      approved = resolve;
    });
    const first = sendHeld(ME, () => waiting, async () => ({ ok: true, hash: 'a'.repeat(64) }));
    const second = await sendHeld(ME, () => assert.fail('Varial may not be asked twice'), waits);
    assert.deepEqual(second, { ok: false, reason: 'another-change', hash: null });
    approved(await approve());
    assert.equal((await first).ok, true);
    assert.equal(heldText(ME), null);
  });
});

test('one that went through, was declined or was refused leaves nothing behind', async () => {
  await inBrowser(async ({ approve }) => {
    for (const end of [{ ok: true, hash: 'a'.repeat(64) }, { ok: false, reason: 'rejected', hash: null }]) {
      assert.deepEqual(await sendHeld(ME, approve, async () => end), end);
      assert.equal(heldText(ME), null);
    }
    const declined = { ok: false, reason: 'declined', hash: null };
    assert.deepEqual(await sendHeld(ME, async () => declined, () => assert.fail('nothing was approved')), declined);
    assert.equal(heldText(ME), null);
  });
});

test('a busy network, and an answer that got lost, count as “may still go through”', async () => {
  for (const send of [async () => ({ ok: false, reason: 'busy', hash: null }), () => Promise.reject(new Error('lost'))]) {
    await inBrowser(async ({ approve }) => {
      const answer = await sendHeld(ME, approve, send);
      assert.equal(answer.reason, 'still-pending');
      assert.equal(answer.hash, readHeld(heldText(ME)).hash);
    });
  }
});

test('the network’s own word ends it, and only its word on this very change', async () => {
  await inBrowser(async ({ network, approve }) => {
    network.state.slow = true;
    const { hash } = await sendHeld(ME, approve, waits);
    assert.equal(await checkHeld(ME, ENDPOINTS), 'waiting');
    assert.deepEqual(network.state.asked, [hash]);
    assert.notEqual(heldText(ME), null);

    network.state.answerAs = { hash: 'b'.repeat(64), status: 'SUCCESS' };
    assert.equal(await checkHeld(ME, ENDPOINTS), 'waiting', 'an answer about another change says nothing');
    for (const [status, end] of [['SUCCESS', 'went-through'], ['FAILED', 'rejected']]) {
      await sendHeld(ME, approve, waits);
      network.state.answerAs = { hash, status };
      assert.equal(await checkHeld(ME, ENDPOINTS), end);
      assert.equal(heldText(ME), null);
    }
    assert.equal(await checkHeld(ME, ENDPOINTS), null, 'nothing is held, so nothing is asked');
  });
});

test('past its last second it can no longer go through, by the network’s clock and not this computer’s', async () => {
  for (const [oldest, end] of [[-301, 'expired'], [-10, 'record-gone']]) {
    await inBrowser(async ({ network, approve }) => {
      await sendHeld(ME, approve, waits);
      const last = LAST_MOMENT();
      network.state.oldestCloseTime = last + oldest;
      network.state.closeTime = last;
      assert.equal(await checkHeld(ME, ENDPOINTS), 'waiting');
      network.state.closeTime = last + 1;
      assert.equal(await checkHeld(ME, ENDPOINTS), end);
      assert.equal(heldText(ME), null);
    });
  }
});

test('a change with no last second is never called expired: it may go through at any time', async () => {
  await inBrowser(async ({ network, tabs, approve }) => {
    const { hash } = await sendHeld(ME, approve, waits);
    const [name] = tabs.kept.keys();
    globalThis.window.localStorage.setItem(name, JSON.stringify({ hash, lastMoment: 0 }));
    network.state.closeTime = 1_900_000_000;
    network.state.oldestCloseTime = 1;
    assert.equal(await checkHeld(ME, ENDPOINTS), 'waiting');
    assert.equal(readHeld(heldText(ME)).hash, hash);
  });
});

test('a browser that keeps nothing for this page still holds the change while the page is open', async () => {
  await inBrowser(async ({ approve }) => {
    globalThis.window.localStorage = {
      getItem() {
        throw new Error('refused');
      },
      setItem() {
        throw new Error('refused');
      },
      removeItem() {
        throw new Error('refused');
      },
    };
    const first = await sendHeld(ME, approve, waits);
    assert.deepEqual(await sendHeld(ME, () => assert.fail('nothing may start'), waits), { ok: false, reason: 'another-change', hash: first.hash });
    const last = LAST_MOMENT();
    assert.ok(last > 0);
  });
});

test('a tab is told when another one lets a change go', async () => {
  await inBrowser(async ({ network, tabs, approve }) => {
    const here = globalThis.window;
    let ended = 0;
    const stop = watchHeld(() => {}, () => {
      ended += 1;
    });
    tabs.openTab();
    const { hash } = await sendHeld(ME, approve, waits);
    network.state.answerAs = { hash, status: 'SUCCESS' };
    await checkHeld(ME, ENDPOINTS);
    assert.equal(ended, 1);
    globalThis.window = here;
    stop();
  });
});

/** Runs `end` in a second tab while a first one is open; answers how often the first was told, and what it knows then. */
async function endedElsewhere(end) {
  let found = null;
  await inBrowser(async (parts) => {
    const here = globalThis.window;
    let ended = 0;
    const stop = watchHeld(() => {}, () => {
      ended += 1;
    });
    parts.tabs.openTab();
    const { hash } = await end(parts);
    const there = heldEnded(ME);
    globalThis.window = here;
    assert.deepEqual(parts.network.state.asked.filter((asked) => asked !== hash), []);
    found = { ended, there, here: heldEnded(ME), hash, asked: parts.network.state.asked.length, kept: parts.tabs.kept.size };
    stop();
  });
  return found;
}

test('how a change ended is told in every tab, by the one that let it go, and the network is asked once', async () => {
  for (const [end, answer] of [
    ['went-through', ({ state }, hash) => Object.assign(state, { answerAs: { hash, status: 'SUCCESS' } })],
    ['rejected', ({ state }, hash) => Object.assign(state, { answerAs: { hash, status: 'FAILED' } })],
    ['expired', ({ state }) => Object.assign(state, { slow: true, closeTime: LAST_MOMENT() + 1, oldestCloseTime: LAST_MOMENT() - 301 })],
    ['record-gone', ({ state }) => Object.assign(state, { slow: true, closeTime: LAST_MOMENT() + 1, oldestCloseTime: LAST_MOMENT() - 10 })],
  ]) {
    const found = await endedElsewhere(async ({ network, approve }) => {
      const { hash } = await sendHeld(ME, approve, waits);
      answer(network, hash);
      await checkHeld(ME, ENDPOINTS);
      return { hash };
    });
    assert.deepEqual(found, { ended: 1, there: { hash: found.hash, end }, here: { hash: found.hash, end }, hash: found.hash, asked: 1, kept: 0 }, end);
  }
});

test('a change that ended while its own button waited is told in the other tabs, and not twice in its own', async () => {
  for (const [sent, end] of [[{ ok: true, hash: 'a'.repeat(64) }, 'went-through'], [{ ok: false, reason: 'rejected', hash: null }, 'rejected']]) {
    let hash = null;
    const found = await endedElsewhere(async ({ approve }) => {
      await sendHeld(ME, approve, async () => {
        ({ hash } = readHeld(heldText(ME)));
        return sent;
      });
      return { hash };
    });
    assert.deepEqual(found, { ended: 1, there: null, here: { hash, end }, hash, asked: 0, kept: 0 });
  }
});

test('a note that was taken away without a word about its end is told as not known, and the next change ends that', async () => {
  const found = await endedElsewhere(async ({ tabs, approve }) => {
    const { hash } = await sendHeld(ME, approve, waits);
    const [name] = tabs.kept.keys();
    const text = heldText(ME);
    globalThis.window.localStorage.setItem(name, JSON.stringify({ ...JSON.parse(text), end: 'something else' }));
    globalThis.window.localStorage.removeItem(name);
    return { hash };
  });
  assert.deepEqual(found.here, { hash: found.hash, end: 'record-gone' });

  await inBrowser(async ({ network, approve }) => {
    const { hash } = await sendHeld(ME, approve, waits);
    network.state.answerAs = { hash, status: 'SUCCESS' };
    await checkHeld(ME, ENDPOINTS);
    assert.equal(heldEnded(ME).end, 'went-through');
    await sendHeld(ME, approve, waits);
    assert.equal(heldEnded(ME), null);
  });
});

test('a browser with no room for the last words still lets the change go', async () => {
  await inBrowser(async ({ network, tabs, approve }) => {
    const { hash } = await sendHeld(ME, approve, waits);
    globalThis.window.localStorage.setItem = () => {
      throw new Error('full');
    };
    network.state.answerAs = { hash, status: 'SUCCESS' };
    assert.equal(await checkHeld(ME, ENDPOINTS), 'went-through');
    assert.equal(tabs.kept.size, 0);
  });
});

test('an answer that names no change is about the one asked for, and one that names another is still not believed', async () => {
  await inBrowser(async ({ network, approve }) => {
    network.state.slow = true;
    const { hash } = await sendHeld(ME, approve, waits);
    network.state.answerAs = { hash: 'b'.repeat(64), status: 'SUCCESS' };
    assert.equal(await checkHeld(ME, ENDPOINTS), 'waiting');
    network.state.answerAs = { hash: undefined, status: 'SUCCESS' };
    assert.equal(await checkHeld(ME, ENDPOINTS), 'went-through');
    assert.deepEqual(network.state.asked, [hash, hash]);
    assert.equal(heldText(ME), null);

    await sendHeld(ME, approve, waits);
    const last = LAST_MOMENT();
    network.state.answerAs = { hash: undefined, status: 'NOT_FOUND' };
    network.state.oldestCloseTime = last - 301;
    network.state.closeTime = last + 1;
    assert.equal(await checkHeld(ME, ENDPOINTS), 'expired');
    assert.equal(heldText(ME), null);
  });
});

test('a kept note this page cannot read is forgotten by a press that sends nothing, and the next press sends', async () => {
  const damaged = ['{', 'null', '[]', '"text"', '{"hash":"nope","lastMoment":1}', `{"hash":"${'a'.repeat(64)}"}`];
  for (const text of damaged) {
    await inBrowser(async ({ tabs, approve }) => {
      await sendHeld(ME, approve, waits);
      const [name] = tabs.kept.keys();
      globalThis.window.localStorage.setItem(name, text);
      const never = () => assert.fail('nothing may be approved or sent');
      assert.deepEqual(await sendHeld(ME, never, never), { ok: false, reason: 'record-gone', hash: null }, text);
      assert.equal(heldText(ME), null, text);
      let sent = 0;
      const answer = await sendHeld(ME, approve, async () => {
        sent += 1;
        return { ok: true, hash: 'a'.repeat(64) };
      });
      assert.equal(answer.ok, true, text);
      assert.equal(sent, 1, text);
    });
  }
});

test('only a note this page cannot read is forgotten, and Check again forgets it without asking the network', async () => {
  await inBrowser(async ({ network, tabs, approve }) => {
    const { hash } = await sendHeld(ME, approve, waits);
    const [name] = tabs.kept.keys();
    let told = 0;
    const stop = watchHeld(() => {
      told += 1;
    });
    assert.equal(forgetUnreadable(ME), false);
    assert.equal(readHeld(heldText(ME)).hash, hash);
    assert.equal(told, 0);

    globalThis.window.localStorage.setItem(name, '{');
    assert.equal(forgetUnreadable(ME), true);
    assert.equal(heldText(ME), null);
    assert.equal(told, 1);

    globalThis.window.localStorage.setItem(name, '{"lastMoment":1}');
    assert.equal(await checkHeld(ME, ENDPOINTS), 'record-gone');
    assert.equal(heldText(ME), null);
    assert.deepEqual(network.state.asked, []);
    stop();
  });
});
