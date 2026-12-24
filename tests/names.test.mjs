/**
 * The app's calls to its names contract (`lib/stellar/names.ts`), against the
 * kit's stand-in networks. Nothing reaches the network.
 *
 * Held here: the page and the contract agree on what a name is; each reading is
 * read-only and its answer is checked part by part; a payment to a name goes
 * only to the address the page showed, asked for once more before the wallet
 * opens; refusals keep their numbers; a slow network never takes a second
 * deposit or a second payment.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';

import { XLM, record, list, text, times, u32 } from './fixtures/press/answers.mjs';
import { browser, standInNetwork } from './fixtures/press/page.mjs';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scBool,
  scI128,
  scU64,
  simulationError,
  simulationSuccess,
} from './fixtures/stellar/fake-network.mjs';

const {
  DAYS_KEPT_MOST,
  DAYS_TO_RENEW,
  LISTED_MOST,
  MONEY_REFUSALS,
  NAME_LONGEST,
  NAME_REFUSALS,
  NAME_SHORTEST,
  SEND_STOPS,
  claimName,
  collectDeposit,
  giveBackName,
  handOverName,
  isName,
  lookUp,
  readEntry,
  readLatest,
  readMine,
  readNameOf,
  readOverview,
  renewName,
  sendToName,
} = await import('../lib/stellar/names.ts');

const ME = WALLET.publicKey();
const ADA = FRIEND.publicKey();
const MONEY = StrKey.encodeContract(Buffer.alloc(32, 5));
const NOW = 1_798_100_000;
const ENDS = NOW + 30 * 86_400;
const FREE = ENDS + 3 * 86_400;
const DEPOSIT = BigInt(5) * XLM;
const NOBODY = xdr.ScVal.scvVoid();

const overviewAnswer = (changed = {}) =>
  record({ money_contract: scAddress(MONEY), deposit: scI128(DEPOSIT), days_kept: u32(30), names: u32(2), waiting: scI128(0), now: scU64(NOW), ...changed });

const entryAnswer = (changed = {}) =>
  record({ name: text('ada'), holder: scAddress(ADA), place: u32(7), ends_at: scU64(ENDS), free_at: scU64(FREE), running: scBool(true), free: scBool(false), ...changed });

const ENTRY = { name: 'ada', holder: ADA, place: 7, endsAt: ENDS, freeAt: FREE, state: 'running' };

const latestAnswer = (places, next = 0) => record({ entries: list(places.map((place) => entryAnswer({ place: u32(place) }))), next_before: u32(next) });

/** Every part of an entry that is not one the contract gives. */
const WRONG_ENTRIES = Object.entries({
  name: [text('Ada'), text(''), u32(1)],
  holder: [text('a wallet')],
  place: [u32(0)],
  ends_at: [u32(NOW), scU64(ENDS + 1), scU64('18446744073709551615')],
  free_at: [scU64(ENDS), scU64(FREE + 1)],
  running: [u32(1)],
  free: [scBool(true), u32(0)],
}).flatMap(([name, values]) => values.map((value, at) => [`${name} ${at}`, entryAnswer({ [name]: value })]));

/** Runs `check` on a network that answers every trial run by `answer(call)`, and gives the calls it was asked. */
async function onNetwork(answer, check) {
  const network = installFakeNetwork();
  const asked = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(WALLET));
  network.rpc('simulateTransaction', ({ transaction }) => {
    const call = invocationOf(readBack(transaction));
    asked.push({ name: call.name, args: call.args.map(scValToNative) });
    const value = answer(call);
    return value instanceof xdr.ScVal ? simulationSuccess(value) : value;
  });
  try {
    await check(network);
  } finally {
    network.restore();
  }
  assert.deepEqual(network.unexpected, []);
  return asked;
}

const UNEXPECTED = { ok: false, reason: 'unexpected-answer' };

/** `read` answers `unexpected-answer` for each of these answers. */
async function refusesEach(read, answers) {
  for (const [what, answer] of answers) {
    await onNetwork(() => answer, async () => assert.deepEqual(await read(), UNEXPECTED, what));
  }
}

/* ---- The contract and this file ---- */

test('the contract and this file agree on every limit and every refusal number', () => {
  const source = readFileSync(new URL('../contracts/names/src/lib.rs', import.meta.url), 'utf8');
  const limit = (name) => Number(new RegExp(`const ${name}: \\w+ = (\\d+);`, 'u').exec(source)[1]);
  assert.deepEqual(
    ['SHORTEST_NAME', 'LONGEST_NAME', 'MOST_DAYS_KEPT', 'DAYS_TO_RENEW', 'MOST_LISTED'].map(limit),
    [NAME_SHORTEST, NAME_LONGEST, DAYS_KEPT_MOST, DAYS_TO_RENEW, LISTED_MOST],
  );
  const refusals = [...source.matchAll(/^ {4}([A-Z]\w+) = (9\d\d),$/gmu)].map(([, name, number]) => [name[0].toLowerCase() + name.slice(1), Number(number)]);
  assert.equal(refusals.length, 11);
  assert.deepEqual(Object.fromEntries(refusals.filter(([, number]) => number >= 902)), { ...NAME_REFUSALS });
  for (const stop of Object.values(SEND_STOPS)) assert.ok(stop < 900 && stop > 15);
});

test('what this file takes as a name is what the contract’s own tests take', () => {
  const source = readFileSync(new URL('../contracts/names/src/test.rs', import.meta.url), 'utf8');
  const from = source.indexOf('fn a_name_has_only_small_letters_digits_and_single_dashes');
  const [good, bad] = source.slice(from).split('for name in [', 2);
  const plain = (word) => word.replace(/\\u\{(\w+)\}/gu, (_, number) => String.fromCodePoint(parseInt(number, 16))).replace('\\n', '\n').replace('\\0', '\0');
  const names = (rust) => [...rust.slice(0, rust.indexOf(']')).matchAll(/"((?:[^"\\]|\\.)*)"/gu)].map(([, word]) => plain(word));
  const lists = [names(good.slice(good.indexOf('let good = ['))), names(bad)];
  assert.ok(lists[0].length >= 6 && lists[1].length >= 20, 'both lists were found');
  for (const name of lists[0]) assert.equal(isName(name), true, name);
  for (const name of [...lists[1], 'a'.repeat(300), null, 7]) assert.equal(isName(name), false, String(name));
  assert.equal(isName('a'.repeat(NAME_LONGEST)) && isName('a'.repeat(NAME_SHORTEST)), true);
  assert.equal(isName('a'.repeat(NAME_LONGEST + 1)) || isName('a'.repeat(NAME_SHORTEST - 1)), false);
});

/* ---- Readings ---- */

test('the overview is one reading, and any wrong part is an unexpected answer', async () => {
  const asked = await onNetwork(() => overviewAnswer(), async () => {
    assert.deepEqual(await readOverview(CONTRACT_ID, ENDPOINTS), {
      ok: true,
      overview: { moneyContract: MONEY, deposit: DEPOSIT, daysKept: 30, names: 2, waiting: BigInt(0), now: NOW },
    });
  });
  assert.deepEqual(asked, [{ name: 'overview', args: [] }]);
  const wrong = {
    money_contract: [scAddress(ADA)],
    deposit: [scI128(0), u32(5)],
    days_kept: [u32(0), u32(DAYS_KEPT_MOST + 1)],
    names: [scBool(true)],
    waiting: [scI128(-1), u32(0)],
    now: [u32(NOW)],
  };
  const answers = Object.entries(wrong).flatMap(([name, values]) => values.map((value, at) => [`${name} ${at}`, overviewAnswer({ [name]: value })]));
  await refusesEach(() => readOverview(CONTRACT_ID, ENDPOINTS), [['nothing', NOBODY], ...answers]);
});

test('a name gives its wallet and a wallet its name, or nobody and nothing', async () => {
  const asked = await onNetwork(({ name }) => (name === 'look_up' ? scAddress(ADA) : text('ada')), async () => {
    assert.deepEqual(await lookUp(CONTRACT_ID, 'ada', ENDPOINTS), { ok: true, holder: ADA });
    assert.deepEqual(await readNameOf(CONTRACT_ID, ADA, ENDPOINTS), { ok: true, name: 'ada' });
  });
  assert.deepEqual(asked, [
    { name: 'look_up', args: ['ada'] },
    { name: 'name_of', args: [ADA] },
  ]);
  await onNetwork(() => NOBODY, async () => {
    assert.deepEqual(await lookUp(CONTRACT_ID, 'ada', ENDPOINTS), { ok: true, holder: null });
    assert.deepEqual(await readNameOf(CONTRACT_ID, ADA, ENDPOINTS), { ok: true, name: null });
  });
  await refusesEach(() => lookUp(CONTRACT_ID, 'ada', ENDPOINTS), [['no address', text('ada')], ['a yes', scBool(true)]]);
  await refusesEach(() => readNameOf(CONTRACT_ID, ADA, ENDPOINTS), [['no name', text('ADA')], ['an address', scAddress(ADA)]]);
});

test('an entry says where the name stands', async () => {
  const read = () => readEntry(CONTRACT_ID, 'ada', ENDPOINTS);
  const asked = await onNetwork(() => entryAnswer(), async () => assert.deepEqual(await read(), { ok: true, entry: ENTRY }));
  assert.deepEqual(asked, [{ name: 'entry', args: ['ada'] }]);
  for (const [running, free, state] of [[true, false, 'running'], [false, false, 'ended'], [false, true, 'free']]) {
    await onNetwork(() => entryAnswer({ running: scBool(running), free: scBool(free) }), async () => assert.equal((await read()).entry.state, state));
  }
  await onNetwork(() => entryAnswer({ holder: scAddress(MONEY) }), async () => assert.equal((await read()).entry.holder, MONEY));
  await onNetwork(() => NOBODY, async () => assert.deepEqual(await read(), { ok: true, entry: null }));
  await refusesEach(read, [['another name', entryAnswer({ name: text('bob') })], ['a list', list([])], ...WRONG_ENTRIES]);
});

test('a wallet’s own page is its name and what waits for it', async () => {
  const answer = (holding, waiting) => ({ name }) => (name === 'holding' ? holding : waiting);
  const read = () => readMine(CONTRACT_ID, ADA, ENDPOINTS);
  const asked = await onNetwork(answer(entryAnswer(), scI128(DEPOSIT)), async () => {
    assert.deepEqual(await read(), { ok: true, entry: ENTRY, waiting: DEPOSIT });
  });
  assert.deepEqual(asked.map(({ name, args }) => [name, ...args]).sort(), [['holding', ADA], ['waiting', ADA]]);
  await onNetwork(answer(NOBODY, scI128(0)), async () => assert.deepEqual(await read(), { ok: true, entry: null, waiting: BigInt(0) }));
  for (const wrong of [answer(entryAnswer({ holder: scAddress(ME) }), scI128(0)), answer(NOBODY, scI128(-1)), answer(NOBODY, NOBODY), answer(text('ada'), scI128(0))]) {
    await onNetwork(wrong, async () => assert.deepEqual(await read(), UNEXPECTED));
  }
});

test('the latest names come newest first, and a page of gaps is passed over', async () => {
  const read = (before) => readLatest(CONTRACT_ID, before, ENDPOINTS);
  let asked = await onNetwork(() => latestAnswer([9, 4], 4), async () => {
    const reading = await read(10);
    assert.deepEqual(reading.entries.map(({ place }) => place), [9, 4]);
    assert.equal(reading.nextBefore, 4);
    assert.equal((await read()).ok, true);
  });
  assert.deepEqual(asked.map(({ args }) => args), [[10, LISTED_MOST], [0, LISTED_MOST]]);
  await onNetwork(() => latestAnswer([]), async () => assert.deepEqual(await read(1), { ok: true, entries: [], nextBefore: 0 }));

  asked = await onNetwork(({ args }) => (scValToNative(args[0]) === 0 ? latestAnswer([], 81) : latestAnswer([80], 80)), async () => {
    const reading = await read();
    assert.deepEqual([reading.entries.length, reading.nextBefore], [1, 80]);
  });
  assert.deepEqual(asked.map(({ args }) => args[0]), [0, 81]);
  // Nothing but gaps: it stops after five questions, and says where to go on.
  let next = 1_000;
  asked = await onNetwork(() => latestAnswer([], (next -= 40)), async () => assert.deepEqual(await read(), { ok: true, entries: [], nextBefore: 800 }));
  assert.equal(asked.length, 5);
});

test('a list that repeats, climbs or never ends is an unexpected answer', async () => {
  const many = Array.from({ length: LISTED_MOST + 1 }, (_, at) => 100 - at);
  await onNetwork(() => latestAnswer(many.slice(1)), async () => assert.equal((await readLatest(CONTRACT_ID, 0, ENDPOINTS)).entries.length, LISTED_MOST));
  await refusesEach(() => readLatest(CONTRACT_ID, 10, ENDPOINTS), [
    ['too many', latestAnswer(many)],
    ['the place asked for itself', latestAnswer([10])],
    ['the same place twice', latestAnswer([9, 9])],
    ['oldest first', latestAnswer([4, 9])],
    ['the next page starts above this one', latestAnswer([9, 4], 5)],
    ['the same empty page again', latestAnswer([], 10)],
    ['not a list', record({ entries: u32(1), next_before: u32(0) })],
    ['no next', record({ entries: list([]) })],
    ...WRONG_ENTRIES.map(([what, entry]) => [what, record({ entries: list([entry]), next_before: u32(0) })]),
  ]);
});

test('what is no name, no address or no place is never asked of the network', async () => {
  const asked = await onNetwork(() => NOBODY, async () => {
    const invalid = (reason) => ({ ok: false, reason });
    for (const read of [lookUp, readEntry]) assert.deepEqual(await read(CONTRACT_ID, 'Ada', ENDPOINTS), invalid('invalid-value'));
    for (const read of [readNameOf, readMine]) assert.deepEqual(await read(CONTRACT_ID, 'ada', ENDPOINTS), invalid('invalid-address'));
    for (const before of [-1, 1.5, '3']) assert.deepEqual(await readLatest(CONTRACT_ID, before, ENDPOINTS), invalid('invalid-value'));
    assert.deepEqual(await claimName(CONTRACT_ID, ME, 'Ada', undefined, ENDPOINTS), { ...invalid('invalid-value'), hash: null });
    for (const to of ['ada', MONEY]) {
      assert.deepEqual(await handOverName(CONTRACT_ID, ME, to, undefined, ENDPOINTS), { ...invalid('invalid-address'), hash: null });
    }
    assert.deepEqual(await sendToName(CONTRACT_ID, ME, 'ada', ADA, BigInt(0), undefined, ENDPOINTS), { ...invalid('invalid-amount'), hash: null });
  });
  assert.deepEqual(asked, []);
});

/* ---- Changes ---- */

const CHANGES = [
  ['claim', [ME, 'ada'], (...rest) => claimName(CONTRACT_ID, ME, 'ada', ...rest)],
  ['renew', [ME], (...rest) => renewName(CONTRACT_ID, ME, ...rest)],
  ['give_back', [ME], (...rest) => giveBackName(CONTRACT_ID, ME, ...rest)],
  ['hand_over', [ME, ADA], (...rest) => handOverName(CONTRACT_ID, ME, ADA, ...rest)],
  ['collect', [ME], (...rest) => collectDeposit(CONTRACT_ID, ME, ...rest)],
];
const send = (...rest) => sendToName(CONTRACT_ID, ME, 'ada', ADA, BigInt(25_000_000), ...rest);

/** The connected wallet on the stand-in network of the press tests; `calls` are the trial runs' calls in order. */
async function inBrowser(check, holder = scAddress(ADA)) {
  const calls = [];
  const network = standInNetwork(({ name, args }) => {
    calls.push([name, args.map(scValToNative)]);
    return name === 'look_up' ? holder : NOBODY;
  });
  try {
    browser().openTab();
    await check(network, calls);
  } finally {
    network.restore();
  }
}

test('each change is one call of the contract with one approval', async () => {
  for (const [name, args, change] of CHANGES) {
    await inBrowser(async ({ state }, calls) => {
      const stages = [];
      assert.equal((await change((stage) => stages.push(stage))).ok, true);
      assert.deepEqual(calls, [[name, args]]);
      assert.deepEqual(state.landed, [name]);
      assert.deepEqual([...new Set(stages)], ['preparing', 'approving', 'sending']);
      assert.equal(state.approvals, 1);
    });
  }
});

test('a payment to a name asks the book first, then pays the wallet the page showed', async () => {
  await inBrowser(async ({ state }, calls) => {
    assert.equal((await send()).ok, true);
    assert.deepEqual(calls, [['look_up', ['ada']]]);
    assert.deepEqual(state.landed, ['payment']);
    const [payment] = state.changes[0].operations;
    assert.deepEqual([payment.destination, payment.amount, payment.asset.isNative()], [ADA, '2.5000000', true]);
    assert.equal(state.approvals, 1);
  });
});

test('a name that changed hands since the page showed it is not paid, and the wallet is not asked', async () => {
  const contract = StrKey.encodeContract(Buffer.alloc(32, 9));
  for (const [holder, shown, code] of [
    [scAddress(ME), ADA, SEND_STOPS.holderChanged],
    [NOBODY, ADA, SEND_STOPS.nobodyHolds],
    [scAddress(contract), contract, SEND_STOPS.heldByContract],
  ]) {
    await inBrowser(async ({ state }) => {
      const end = await sendToName(CONTRACT_ID, ME, 'ada', shown, XLM);
      assert.deepEqual(end, { ok: false, reason: 'call-refused', code, hash: null });
      assert.deepEqual([state.approvals, state.sent], [0, 0]);
    }, holder);
  }
  await onNetwork(() => simulationError('no such thing'), async () => assert.equal((await send(undefined, ENDPOINTS)).ok, false));
});

for (const [name, change] of [...CHANGES.map(([name, , change]) => [name, change]), ['payment', send]]) {
  test(`${name}: on a slow network a second press sends nothing more`, async () => {
    await inBrowser(async (network) => {
      network.state.slow = true;
      const first = await change();
      const second = await change();
      assert.deepEqual([first.reason, second.reason], ['still-pending', 'another-change']);
      assert.equal(second.hash, first.hash);
      network.land();
      assert.equal(times(network.state, name), 1);
      assert.equal(network.state.approvals, 1);
    });
  });
}

test('a refusal keeps its number, the contract’s own or the money’s', async () => {
  for (const [name, , change] of CHANGES) {
    for (const code of [...Object.values(NAME_REFUSALS), ...Object.values(MONEY_REFUSALS)]) {
      const answer = () => simulationError(`Error(Contract, #${code})`);
      await onNetwork(answer, async () => assert.deepEqual(await change(undefined, ENDPOINTS), { ok: false, reason: 'call-refused', code, hash: null }, `${name} ${code}`));
    }
  }
});
