import {
  WALLET,
  horizonAccount,
  horizonNotFound,
  horizonTransaction,
  horizonTransactionFailed,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  transactionAnswer,
} from '../stellar/fake-network.mjs';

const realTimeout = globalThis.setTimeout.bind(globalThis);

/** `answer` gives a value, or `{ refused: 902 }` where the contract says no with its own number. */
const simulated = (value) => (typeof value?.refused === 'number' ? simulationError(`Error(Contract, #${value.refused})`) : simulationSuccess(value));

/** A change's name: the contract's call, or the network's names for its built-in steps ("changeTrust + payment"). */
const nameOf = (change) =>
  change.operations[0].type === 'invokeHostFunction' ? invocationOf(change).name : change.operations.map(({ type }) => type).join(' + ');

/**
 * The stand-in test network. `landed` names the changes that went through, in
 * order, and `changes` holds them whole. While `slow` is true, a sent change is
 * taken but nothing is told about it; `land()` lets it go through, as the real
 * network does a moment later.
 *
 *  - `answer(call, state)` gives the value of a contract's read.
 *  - `holds(state)` is the whole test XLM in the wallet (the network's small fees are left out).
 *  - `read(url, state)` answers a question to Horizon with a body or a
 *    `Response`. `undefined` leaves a wallet's account to this file; any other
 *    question is then "not found" and is noted in `unanswered`.
 *
 * While `refusing` holds the network's result codes, every built-in step is refused with them.
 */
export function standInNetwork(answer, holds = () => 10_000, read = () => undefined) {
  const before = { fetch: globalThis.fetch, timeout: globalThis.setTimeout, window: globalThis.window };
  const waiting = [];
  const ends = new Map();
  const state = { slow: false, sequence: BigInt(4_294_967_296), landed: [], changes: [], unanswered: [], refusing: null, sent: 0, approvals: 0, asked: [], closeTime: null, oldestCloseTime: null, answerAs: null };
  const land = () => {
    for (const change of waiting.splice(0)) {
      // The network takes a wallet's changes in order: a second one with the same number is never carried out.
      if (change.number !== state.sequence + BigInt(1)) continue;
      state.sequence = change.number;
      state.landed.push(nameOf(change.whole));
      state.changes.push(change.whole);
      ends.set(change.hash, 'SUCCESS');
    }
  };
  const take = (signed) => {
    const change = readBack(signed);
    const hash = change.hash().toString('hex');
    state.sent += 1;
    waiting.push({ hash, number: BigInt(change.sequence), whole: change });
    if (!state.slow) land();
    return hash;
  };
  const rpc = ({ method, params }) => {
    switch (method) {
      case 'getLedgerEntries':
        return ledgerEntriesForAccount(WALLET, String(state.sequence));
      case 'simulateTransaction':
        return simulated(answer(invocationOf(readBack(params.transaction)), state));
      case 'sendTransaction':
        return sendAnswer('PENDING', take(params.transaction));
      case 'getTransaction': {
        state.asked.push(params.hash);
        const window = {};
        if (state.closeTime !== null) window.latestLedgerCloseTime = String(state.closeTime);
        if (state.oldestCloseTime !== null) window.oldestLedgerCloseTime = String(state.oldestCloseTime);
        if (state.answerAs !== null) return transactionAnswer(state.answerAs.status, state.answerAs.hash, window);
        return transactionAnswer(ends.get(params.hash) ?? 'NOT_FOUND', params.hash, window);
      }
      default:
        throw new Error(`no answer written for ${method}`);
    }
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input.url ?? input.href);
    const body = init.body ?? (typeof input === 'object' && typeof input.text === 'function' ? await input.text() : '');
    if ((init.method ?? input.method ?? 'GET') === 'GET') {
      const found = read(new URL(url), state);
      if (found !== undefined) return found instanceof Response ? found : Response.json(found);
      if (url.includes('/accounts/')) return horizonAccount(WALLET, { sequence: String(state.sequence), testMoney: `${holds(state)}.0000000` });
      state.unanswered.push(url);
      return horizonNotFound();
    }
    if (/\/transactions$/u.test(url)) {
      if (state.refusing !== null) return horizonTransactionFailed(state.refusing);
      const hash = take(new URLSearchParams(String(body)).get('tx'));
      return state.slow ? new Response('{}', { status: 504 }) : horizonTransaction(hash);
    }
    const asked = JSON.parse(String(body));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: asked.id, result: rpc(asked) }), { headers: { 'content-type': 'application/json' } });
  };
  // The half minute a page waits for the network passes at once.
  globalThis.setTimeout = (work, ms, ...rest) => realTimeout(work, ms === 1_000 ? 0 : ms, ...rest);
  globalThis.standInVarial = {
    address: WALLET.publicKey(),
    async sign(change) {
      state.approvals += 1;
      return { signedTxXdr: signAs(WALLET, change), signerAddress: WALLET.publicKey() };
    },
  };
  return {
    state,
    land,
    restore() {
      globalThis.fetch = before.fetch;
      globalThis.setTimeout = before.timeout;
      globalThis.window = before.window;
      delete globalThis.standInVarial;
    },
  };
}
