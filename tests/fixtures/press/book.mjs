/** Stand-ins for the `names` contract, for the checks that press the page: what it answers, and a book that remembers. */

import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';

import { scAddress, scBool, scI128, scU64 } from '../stellar/fake-network.mjs';
import { XLM, list, record, text, u32 } from './answers.mjs';

export const DAY = 86_400;
export const NOW = 1_798_100_000;
export const DEPOSIT = BigInt(5) * XLM;
const MONEY = StrKey.encodeContract(Buffer.alloc(32, 5));
const NOTHING = xdr.ScVal.scvVoid();

/** `names`: `{ ada: { holder, days, place } }`, where `days` are left until the end (below 0: it ended; -3 and less: free). */
const entryAnswer = (name, { holder, days = 20, place = 1 }) => {
  const endsAt = NOW + days * DAY;
  return record({
    name: text(name),
    holder: scAddress(holder),
    place: u32(place),
    ends_at: scU64(endsAt),
    free_at: scU64(endsAt + 3 * DAY),
    running: scBool(days > 0),
    free: scBool(days <= -3),
  });
};

/**
 * Answers the calls of a book that holds `names` and the deposits in `waiting`
 * (whole test XLM for each wallet). While `remembers` is false a change never
 * alters it: such a page would let the same change be made again and again.
 */
export function bookOf(names = {}, { waiting = {}, remembers = true } = {}) {
  const kept = new Map(Object.entries(names).map(([name, entry], at) => [name, { place: at + 1, ...entry }]));
  const left = new Map(Object.entries(waiting));
  /** What the change now under way will do, once the network says it went through. */
  let next = null;
  let done = 0;
  const heldBy = (wallet) => [...kept].find(([, { holder }]) => holder === wallet);
  const changes = {
    claim(wallet, name) {
      const old = heldBy(wallet);
      if (old !== undefined && (old[1].days ?? 20) > -3) return { refused: 904 };
      if (kept.has(name) && (kept.get(name).days ?? 20) > -3) return { refused: 903 };
      return () => {
        if (old !== undefined) kept.delete(old[0]);
        kept.set(name, { holder: wallet, days: 30, place: Math.max(0, ...[...kept.values()].map(({ place }) => place)) + 1 });
      };
    },
    renew: (wallet) => () => Object.assign(heldBy(wallet)[1], { days: 30 }),
    give_back: (wallet) => () => kept.delete(heldBy(wallet)[0]),
    hand_over(wallet, to) {
      return heldBy(to) === undefined ? () => Object.assign(heldBy(wallet)[1], { holder: to }) : { refused: 908 };
    },
    collect: (wallet) => () => left.delete(wallet),
  };
  return ({ name: call, args }, state) => {
    if (state.landed.length > done) {
      if (remembers) next?.();
      next = null;
      done = state.landed.length;
    }
    const given = args.map(scValToNative);
    const shown = (name) => (kept.has(name) ? entryAnswer(name, kept.get(name)) : NOTHING);
    switch (call) {
      case 'overview':
        return record({ money_contract: scAddress(MONEY), deposit: scI128(DEPOSIT), days_kept: u32(30), names: u32(kept.size), waiting: scI128(0), now: scU64(NOW) });
      case 'entry':
        return shown(given[0]);
      case 'look_up':
        return (kept.get(given[0])?.days ?? 20) > 0 && kept.has(given[0]) ? scAddress(kept.get(given[0]).holder) : NOTHING;
      case 'holding':
        return shown(heldBy(given[0])?.[0]);
      case 'waiting':
        return scI128(BigInt(left.get(given[0]) ?? 0) * XLM);
      case 'latest': {
        const below = [...kept].filter(([, { place }]) => given[0] === 0 || place < given[0]).sort((one, other) => other[1].place - one[1].place);
        const page = below.slice(0, given[1]);
        return record({ entries: list(page.map(([name, entry]) => entryAnswer(name, entry))), next_before: u32(below.length > page.length ? page.at(-1)[1].place : 0) });
      }
      default: {
        const change = changes[call](...given);
        if (typeof change !== 'function') return change;
        next = change;
        return NOTHING;
      }
    }
  };
}
