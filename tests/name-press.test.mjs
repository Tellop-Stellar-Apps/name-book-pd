/**
 * The page's working part, pressed as a person presses it, on the stand-in
 * network: each change goes through once however slow the network is, the page
 * reads the book again after it, a payment goes only to the address on the
 * page, and a button that could only be refused is not there.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { times } from './fixtures/press/answers.mjs';
import { DEPOSIT, bookOf } from './fixtures/press/book.mjs';
import { browser, leaveAll, openPage, standInNetwork } from './fixtures/press/page.mjs';
import { connected, goesThroughOnce, words } from './fixtures/press/twice.mjs';
import { CONTRACT_ID, FRIEND, WALLET, invocationOf, readBack, simulationError, testAccount } from './fixtures/stellar/fake-network.mjs';

const { createElement } = await import('react');
const { t } = await import('../lib/i18n/index.js');
const { MyName } = await import('../app/my-name.tsx');
const { NameArea } = await import('../app/name-area.tsx');
const { NameResult } = await import('../app/name-result.tsx');
const { shortAddress } = await import('../app/short-address.ts');

const ME = WALLET.publicKey();
const ADA = FRIEND.publicKey();
const BO = testAccount(4).publicKey();
const LOOK = words('name.searchAction');
const area = () => createElement(NameArea, { contractId: CONTRACT_ID, locale: 'en' });
const said = (page, key, params) => page.text().includes(t(key, 'en', params));
const there = (page, key) => page.button(words(key)) !== undefined;

async function withPage(answer, check, { holds, open = (tabs) => connected(tabs, area, 'name.searchAction') } = {}) {
  const network = standInNetwork(answer, holds);
  try {
    const page = await open(browser());
    await check(page, network);
    page.leave();
  } finally {
    leaveAll();
    network.restore();
  }
}

async function look(page, name) {
  page.type(LOOK, name);
  page.press(LOOK);
  await page.settle();
}

/** Presses the button when it is there; answers whether the page let it be pressed. */
const press = (page, key) => there(page, key) && page.press(words(key));

/* ---- Each change goes through once ---- */

/** A book that a change never alters: only the page itself can keep the same change from being sent twice. */
const still = (names, waiting) => bookOf(names, { waiting, remembers: false });
/** One that remembers, of its own for each stand-in network: the book itself refuses to give the same name or deposit a second time. */
const remembering = (names, waiting) => {
  const books = new WeakMap();
  return (call, state) => {
    if (!books.has(state)) books.set(state, bookOf(names, { waiting }));
    return books.get(state)(call, state);
  };
};
const once = (what, call, answer, holds, left, start, more) => goesThroughOnce({ what, call, answer, holds, left, element: area, ready: 'name.searchAction', start, ...more });

once('taking a name', 'claim', remembering({}), (state) => 10_000 - 5 * times(state, 'claim'), '9,995 test XLM', async (page) => {
  await look(page, 'ada');
  // Once the name is the wallet's own there is nothing left to take: the next change is a renewal.
  return there(page, 'name.takeAction') ? press(page, 'name.takeAction') : press(page, 'name.renewAction');
});

once('a payment to a name', 'payment', still({ ada: { holder: ADA } }), (state) => 10_000 - 2 * times(state, 'payment'), '9,998 test XLM', async (page) => {
  await look(page, 'ada');
  page.type(words('name.sendAction'), '2');
  return press(page, 'name.sendAction');
});

// "Renew" stands for one more: a second renewal gives the same days again and moves no deposit.
once('renewing a name', 'renew', still({ mine: { holder: ME } }), () => 9_000, '9,000 test XLM', async (page) => press(page, 'name.renewAction'), { stays: true });

once('giving a name back', 'give_back', still({ mine: { holder: ME } }), (state) => 9_000 + 5 * times(state, 'give_back'), '9,005 test XLM', async (page) => {
  if (!there(page, 'name.giveBackAction') && !press(page, 'name.giveBack')) return false;
  return press(page, 'name.giveBackAction');
});

once(
  'handing a name over',
  'hand_over',
  still({ mine: { holder: ME } }),
  () => 9_000,
  '9,000 test XLM',
  async (page) => {
    if (!there(page, 'name.handOverAction') && !press(page, 'name.handOver')) return false;
    page.type(words('name.handOverAction'), ADA);
    return press(page, 'name.handOverAction');
  },
  // The name is gone, and the form with it.
  { goes: true },
);

once('collecting a deposit', 'collect', remembering({ mine: { holder: ME } }, { [ME]: 5 }), (state) => 9_000 + 5 * times(state, 'collect'), '9,005 test XLM', async (page) =>
  // Once it is collected nothing waits any more: the next change is a renewal.
  there(page, 'name.collectAction') ? press(page, 'name.collectAction') : press(page, 'name.renewAction'),
);

test('an address written for handing a name over is still there after a renewal, at once or told late', async () => {
  await withPage(bookOf({ mine: { holder: ME } }), async (page, network) => {
    const action = words('name.handOverAction');
    page.press(words('name.handOver'));
    page.type(action, ADA);
    page.press(words('name.renewAction'));
    await page.until(() => said(page, 'name.renewed'), 'it is renewed');
    assert.equal(page.fields(action)[0].value, ADA);
    network.state.slow = true;
    page.press(words('name.renewAction'));
    await page.until(() => page.lineButton() !== undefined, 'it may still go through');
    network.land();
    page.lineButton().onClick();
    await page.until(() => said(page, 'wallet.confirmed'), 'it went through');
    await page.settle();
    assert.equal(page.fields(action)[0].value, ADA);
  });
});

test('while a change may still go through, every other change rests and looking up still works', async () => {
  await withPage(bookOf({ mine: { holder: ME }, ada: { holder: ADA } }), async (page, network) => {
    network.state.slow = true;
    page.press(words('name.renewAction'));
    await page.until(() => said(page, 'error.stellarStillPending'), 'it may still go through');
    await look(page, 'ada');
    page.type(words('name.sendAction'), '1');
    const rest = () => ['name.renewAction', 'name.handOver', 'name.giveBack', 'name.sendAction'].map((key) => page.button(words(key)).disabled === true);
    assert.deepEqual(rest(), [true, true, true, true]);
    network.land();
    page.lineButton().onClick();
    await page.until(() => said(page, 'wallet.confirmed'), 'it went through');
    await page.settle();
    assert.deepEqual(rest(), [false, false, false, false]);
  });
});

/* ---- The page after a change ---- */

test('a taken name is the wallet’s own everywhere on the page, and goes through its whole life', async () => {
  await withPage(bookOf({ bob: { holder: BO } }), async (page, network) => {
    assert.ok(said(page, 'name.mineNone') && !said(page, 'name.handedToYou'));
    await look(page, 'ada');
    assert.ok(said(page, 'name.stateFree') && said(page, 'name.takeDeposit', { amount: '5 test XLM' }) && said(page, 'name.takeDays', { days: '30' }));
    page.press(words('name.takeAction'));
    await page.until(() => said(page, 'name.taken'), 'it is taken');
    assert.ok(said(page, 'name.stateYours') && said(page, 'name.yoursLine') && said(page, 'name.daysLeft', { days: '30', more: '3' }));
    assert.ok(said(page, 'name.handedToYou'));
    // Its own name and the book's list were read again: the line, the letter's list, the page's first name and the wallet's own.
    assert.equal(page.text().split('\n').filter((line) => line === 'ada').length, 4);
    assert.ok(!there(page, 'name.takeAction') && !there(page, 'name.sendAction'));

    page.press(words('name.renewAction'));
    await page.until(() => said(page, 'name.renewed'), 'it is renewed');
    page.press(words('name.giveBack'));
    assert.ok(said(page, 'name.giveBackLine'));
    page.press(words('name.giveBackAction'));
    await page.until(() => said(page, 'name.givenBack'), 'it is given back');
    assert.ok(said(page, 'name.mineNone') && said(page, 'name.stateFree') && there(page, 'name.takeAction'));
    assert.deepEqual(network.state.landed, ['claim', 'renew', 'give_back']);
  });
});

test('handing over says what it means, takes only another wallet’s address, and the name is gone', async () => {
  await withPage(bookOf({ mine: { holder: ME }, bob: { holder: BO } }), async (page, network) => {
    page.press(words('name.handOver'));
    assert.ok(said(page, 'name.handOverLine'));
    const action = words('name.handOverAction');
    const rests = (to) => {
      page.type(action, to);
      return page.button(action).disabled;
    };
    assert.deepEqual(['', 'ada', CONTRACT_ID, ME, ` ${ADA} `].map(rests), [true, true, true, true, false]);
    page.type(action, ME);
    assert.ok(said(page, 'name.ownWallet'));
    // A wallet that has a name already: the contract says so before Varial opens.
    page.type(action, BO);
    page.press(action);
    await page.until(() => said(page, 'name.refused.otherHasName'), 'that wallet has a name');
    assert.equal(network.state.approvals, 0);
    page.type(action, ADA);
    page.press(action);
    await page.until(() => said(page, 'name.handedOver', { wallet: `${ADA.slice(0, 4)}…${ADA.slice(-4)}` }), 'it is handed over');
    assert.ok(said(page, 'name.mineNone'));
    assert.deepEqual(network.state.landed, ['hand_over']);
  });
});

test('a waiting deposit is shown beside a name and is collected', async () => {
  await withPage(bookOf({ mine: { holder: ME } }, { waiting: { [ME]: 5 } }), async (page) => {
    assert.ok(said(page, 'name.waitingLine', { amount: '5 test XLM' }) && there(page, 'name.renewAction'));
    page.press(words('name.collectAction'));
    await page.until(() => said(page, 'name.collected'), 'it is collected');
    assert.ok(!there(page, 'name.collectAction'));
  });
});

test('an ended name can be renewed or given back, not handed over; a free one only looked up or given back', async () => {
  await withPage(bookOf({ mine: { holder: ME, days: -1 } }), async (page) => {
    assert.ok(said(page, 'name.daysToRenew', { days: '2' }) && said(page, 'name.handedToYou'));
    assert.deepEqual(['name.renewAction', 'name.giveBack', 'name.handOver'].map((key) => there(page, key)), [true, true, false]);
    await look(page, 'other');
    assert.ok(said(page, 'name.haveName', { name: 'mine' }) && !there(page, 'name.takeAction'));
  });
  await withPage(bookOf({ mine: { holder: ME, days: -3 } }), async (page, network) => {
    assert.ok(said(page, 'name.ownFree') && said(page, 'name.handedToYou'));
    assert.deepEqual(['name.renewAction', 'name.giveBack', 'name.handOver'].map((key) => there(page, key)), [false, true, false]);
    // Another name says that the old deposit comes back; the same name says it once, in its own line.
    await look(page, 'other');
    assert.ok(said(page, 'name.oldComesBack', { name: 'mine' }));
    page.press(words('name.takeAgain'));
    await page.settle();
    assert.ok(said(page, 'name.freeAgainYours') && !said(page, 'name.oldComesBack', { name: 'mine' }));
    page.press(words('name.takeAction'));
    await page.until(() => said(page, 'name.taken'), 'it is taken again');
    assert.deepEqual(network.state.landed, ['claim']);
  });
});

/* ---- What the page refuses, and in which words ---- */

test('a name that moved between the look and the press gets nothing', async () => {
  const names = bookOf({ ada: { holder: ADA } });
  for (const [now, key] of [
    [bookOf({ ada: { holder: BO } }), 'name.refused.holderChanged'],
    [bookOf(), 'name.refused.nobodyHolds'],
  ]) {
    let moved = false;
    const answer = (call, state) => {
      if (call.name === 'look_up') moved = true;
      return (moved ? now : names)(call, state);
    };
    await withPage(answer, async (page, network) => {
      await look(page, 'ada');
      assert.ok(page.text().includes(ADA));
      page.type(words('name.sendAction'), '1');
      page.press(words('name.sendAction'));
      await page.until(() => said(page, key), key);
      assert.deepEqual([network.state.approvals, network.state.sent], [0, 0]);
      // The book was read again: the page shows where the name is now.
      assert.ok(!page.text().includes(ADA));
      assert.equal(page.text().includes(BO), key === 'name.refused.holderChanged');
    });
  }
});

test('a name that moves while the wallet is open: the payment goes to the address on the page, and the words say so', async () => {
  let moved = false;
  const answer = (call, state) => bookOf({ ada: { holder: moved ? BO : ADA } })(call, state);
  await withPage(answer, async (page, network) => {
    await look(page, 'ada');
    assert.match(page.text(), /After that, the test XLM goes to the address shown here\./u);
    const varial = globalThis.standInVarial;
    const sign = varial.sign.bind(varial);
    varial.sign = (change) => {
      moved = true;
      return sign(change);
    };
    page.type(words('name.sendAction'), '1');
    page.press(words('name.sendAction'));
    await page.until(() => page.text().includes(BO), 'the book was read again');
    await page.settle();
    assert.equal(network.state.changes[0].operations[0].destination, ADA);
    // The name shows its new wallet now, so the line names the one that was paid.
    assert.ok(page.text().includes(shortAddress(ADA)), page.text());
  });
});

test('an answer that comes late never stands under the name asked after it', async () => {
  await withPage(bookOf({ ada: { holder: ADA }, bob: { holder: BO } }), async (page) => {
    const answered = globalThis.fetch;
    let arrive;
    const late = new Promise((resolve) => {
      arrive = resolve;
    });
    globalThis.fetch = async (...asked) => {
      await late;
      return answered(...asked);
    };
    await look(page, 'ada');
    assert.ok(said(page, 'name.looking'));
    globalThis.fetch = answered;
    await look(page, 'bob');
    assert.ok(page.text().includes(BO));
    arrive();
    await page.settle();
    assert.ok(page.text().includes(BO) && !page.text().includes(ADA));
  });
});

test('someone else was faster: the page says so and shows who holds the name', async () => {
  let faster = false;
  const answer = (call, state) => {
    if (call.name === 'claim') faster = true;
    return bookOf(faster ? { ada: { holder: BO } } : {})(call, state);
  };
  await withPage(answer, async (page, network) => {
    await look(page, 'ada');
    page.press(words('name.takeAction'));
    await page.until(() => said(page, 'name.refused.nameNotFree'), 'the name is taken');
    assert.ok(said(page, 'name.stateTaken') && page.text().includes(BO));
    assert.equal(network.state.approvals, 0);
  });
});

test('no Send for the wallet’s own name or a contract’s, and none before the amount is right', async () => {
  await withPage(bookOf({ mine: { holder: ME }, shop: { holder: CONTRACT_ID }, ada: { holder: ADA } }), async (page) => {
    await look(page, 'mine');
    assert.ok(said(page, 'name.yoursLine') && !there(page, 'name.sendAction'));
    await look(page, 'shop');
    assert.ok(said(page, 'name.heldByContract') && said(page, 'name.contract') && !there(page, 'name.sendAction'));
    await look(page, 'ada');
    const action = words('name.sendAction');
    const rests = (amount) => {
      page.type(action, amount);
      return page.button(action).disabled;
    };
    assert.deepEqual(['', '0', '-1', 'five', '1,000', '10001', '10000', '0.0000001'].map(rests), [true, true, true, true, true, true, false, false]);
  });
});

test('the deposit and 1 test XLM that stays are asked for; an old free name brings its deposit itself', async () => {
  const canTake = async (names, has) => {
    let can;
    await withPage(bookOf(names), async (page) => {
      await look(page, 'new-name');
      can = there(page, 'name.takeAction');
      assert.equal(said(page, has === 0 ? 'name.needsTestMoney' : 'name.refused.tooLittle'), !can);
    }, { holds: () => has });
    return can;
  };
  assert.equal(DEPOSIT, BigInt(50_000_000));
  assert.deepEqual([await canTake({}, 0), await canTake({}, 5), await canTake({}, 6)], [false, false, true]);
  assert.equal(await canTake({ mine: { holder: ME, days: -5 } }, 1), true);
});

test('each way a wallet can be missing has the words that help there, and no button that could only refuse', async () => {
  const network = standInNetwork(bookOf({ ada: { holder: ADA } }));
  const first = { preview: 'error.stellarOpenInBrowser', missing: 'error.stellarWalletMissing', 'wrong-network': 'wallet.wrongNetwork', 'not-connected': null };
  try {
    browser().openTab();
    for (const [kind, key] of Object.entries(first)) {
      const desk = { wallet: { kind }, working: false, busy: false, onBusy() {}, holds: () => false, wentThrough: () => false, onChanged() {}, keepAsking: () => () => {}, book: null, mine: { kind: 'off' }, mineAgain() {} };
      for (const [part, props, own] of [
        [NameResult, { name: 'ada' }, 'name.connectToSend'],
        [NameResult, { name: 'free-one' }, 'name.connectToTake'],
        [MyName, { onLook() {} }, null],
      ]) {
        const page = openPage(createElement(part, { contractId: CONTRACT_ID, desk, locale: 'en', ...props }));
        await page.settle();
        // The wallet card right above the wallet's own name says what stands in the way.
        assert.ok(said(page, own === null ? 'name.mineWaits' : (key ?? own)), `${kind} ${own}`);
        assert.deepEqual(page.buttons().filter((button) => button !== words('wallet.copyAddress')), [], `${kind} ${own}`);
        page.leave();
      }
    }
    assert.equal(network.state.approvals, 0);
  } finally {
    leaveAll();
    network.restore();
  }
});

/* ---- The search line and the book ---- */

const noWallet = {
  open: async (tabs) => {
    tabs.openTab();
    const page = openPage(area());
    await page.settle();
    return page;
  },
};

test('looking up needs no wallet, and what cannot be a name is never asked for', async () => {
  const asked = [];
  const book = bookOf({ 'ada-lovelace': { holder: ADA }, 'old-one': { holder: BO, days: -1 }, 'older-one': { holder: BO, days: -4 } });
  const answer = (call, state) => {
    if (call.name === 'entry') asked.push(call.args[0].str().toString());
    return book(call, state);
  };
  await withPage(answer, async (page, network) => {
    assert.ok(said(page, 'name.restCounts', { count: '3', amount: '5 test XLM' }));
    assert.equal(page.press(LOOK), false);
    await look(page, ' Ada Lovelace ');
    assert.ok(said(page, 'name.stateNotAName') && said(page, 'name.rule') && said(page, 'name.nearest'));
    assert.deepEqual(asked, []);
    page.press('ada-lovelace');
    await page.settle();
    assert.ok(page.text().includes(ADA) && said(page, 'name.connectToSend'));
    await look(page, 'ş');
    assert.ok(said(page, 'name.stateNotAName') && !said(page, 'name.nearest'));
    await look(page, 'old-one');
    assert.ok(said(page, 'name.stateEnded') && !page.text().includes(BO) && !there(page, 'name.takeAction'));
    await look(page, 'older-one');
    assert.ok(said(page, 'name.stateFree') && said(page, 'name.freeAgain') && said(page, 'name.connectToTake'));
    // The same name asked again is read again.
    await look(page, 'older-one');
    assert.deepEqual(asked, ['ada-lovelace', 'old-one', 'older-one', 'older-one']);
    assert.equal(network.state.approvals, 0);
  }, noWallet);
});

test('the book shows twenty names at a time from the newest on, in the order of letters, and a pressed name is looked up', async () => {
  const names = Object.fromEntries(Array.from({ length: 23 }, (_, at) => [`${'cab'[at % 3]}-${at + 1}`, { holder: ADA }]));
  await withPage(bookOf(names), async (page) => {
    const listed = () => page.buttons().filter((name) => /^[abc]-\d+$/u.test(name));
    assert.equal(listed().length, 20);
    assert.deepEqual(listed(), [...listed()].sort());
    assert.ok(!listed().includes('c-1') && listed().includes('a-23'));
    page.press(words('name.olderAction'));
    await page.settle();
    assert.deepEqual(listed(), ['a-2', 'b-3', 'c-1']);
    assert.ok(!there(page, 'name.olderAction'));
    page.press('b-3');
    await page.settle();
    assert.ok(said(page, 'name.stateTaken') && page.text().includes(ADA));
    page.press(words('name.newestAction'));
    await page.settle();
    assert.equal(listed().length, 20);
  }, noWallet);
});

test('an empty book, and a page whose names were all given back, are two different things', async () => {
  await withPage(bookOf(), async (page) => {
    assert.ok(said(page, 'name.emptyBook') && !there(page, 'name.olderAction'));
  }, noWallet);
  const { list, record, u32 } = await import('./fixtures/press/answers.mjs');
  let place = 1_000;
  const gaps = (call, state) => (call.name === 'latest' ? record({ entries: list([]), next_before: u32((place -= 40)) }) : bookOf()(call, state));
  await withPage(gaps, async (page) => {
    assert.ok(said(page, 'name.emptyPage') && there(page, 'name.olderAction'));
  }, noWallet);
});

test('while the network is away each part says so, and “Try again” brings the book back', async () => {
  const everything = ['overview', 'holding', 'entry', 'latest'];
  // All at once, where the first button asks for all of it; then each part alone, with its own button.
  for (const calls of [everything, ...everything.map((call) => [call])]) {
    await withPage(bookOf({ mine: { holder: ME }, ada: { holder: ADA } }), async (first) => {
      first.leave();
      const answered = globalThis.fetch;
      const away = new Set(calls);
      globalThis.fetch = async (input, init) => {
        const body = String(init?.body ?? (typeof input === 'object' ? await input.clone?.().text() : ''));
        const asked = body.startsWith('{') ? JSON.parse(body) : null;
        if (asked?.method === 'simulateTransaction' && away.has(invocationOf(readBack(asked.params.transaction)).name)) throw new TypeError('fetch failed');
        return answered(input, init);
      };
      const page = openPage(area());
      await page.settle();
      await look(page, 'ada');
      const told = () => [
        page.text().split('\n').filter((line) => line === words('error.stellarUnreachable')).length,
        page.buttons().filter((button) => button === words('wallet.tryAgain')).length,
      ];
      assert.deepEqual(told(), [calls.length, calls.length], calls.join());
      assert.equal(page.button(LOOK).disabled, false);
      // No part takes silence for an answer.
      for (const key of ['name.gone', 'name.mineNone', 'name.emptyBook', 'name.stateFree']) assert.ok(!said(page, key), `${calls} ${key}`);
      away.clear();
      page.press(words('wallet.tryAgain'));
      await page.settle();
      assert.deepEqual(told(), [0, 0], calls.join());
      assert.ok(page.text().includes(ADA) && said(page, 'name.handedToYou') && page.button('ada') !== undefined);
      page.leave();
    });
  }
});

test('a cleared test network leaves only the wallet and what to do', async () => {
  const network = standInNetwork(bookOf());
  const fetched = globalThis.fetch;
  try {
    globalThis.fetch = async (input, init) => {
      const body = init?.body ?? (await input.text?.());
      const asked = typeof body === 'string' && body.startsWith('{') ? JSON.parse(body) : null;
      if (asked?.method !== 'simulateTransaction') return fetched(input, init);
      return Response.json({ jsonrpc: '2.0', id: asked.id, result: simulationError('Error(Storage, MissingValue)') });
    };
    browser().openTab();
    const page = openPage(area());
    await page.until(() => said(page, 'name.gone'), 'the page says that the book is gone');
    assert.equal(page.button(LOOK), undefined);
    assert.ok(!said(page, 'name.mineTitle') && !said(page, 'name.newestTitle'));
    assert.equal(page.button(words('wallet.tryAgain'))?.disabled, undefined);
    page.leave();
  } finally {
    leaveAll();
    network.restore();
  }
});
