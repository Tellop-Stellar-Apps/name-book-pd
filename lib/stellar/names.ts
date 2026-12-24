/**
 * The app's calls to its `names` contract (`contracts/names/`): one shared book
 * of short names, each held by a wallet for some days with a deposit.
 *
 *  - Readings, nothing signed: {@link lookUp}, {@link readNameOf},
 *    {@link readEntry}, {@link readMine}, {@link readLatest} and {@link readOverview}.
 *  - Changes, signed in the connected wallet: {@link claimName},
 *    {@link renewName}, {@link giveBackName}, {@link handOverName} and
 *    {@link collectDeposit}. {@link sendToName} pays whoever holds a name.
 *    Each goes through `lib/stellar/change.ts`, so a slow network never makes a
 *    person pay twice.
 *
 * Every answer from the network is checked for its shape; any other shape is
 * `unexpected-answer`. Money is a `bigint` of the test money's smallest units,
 * a time is the network's own clock in seconds. The contract's address comes
 * from `loadContractRecord('names')` on the server; never written here.
 */

import { Asset, Operation } from '@stellar/stellar-sdk';

import { changeAccount, changeContract } from './change.ts';
import type { ChangeEnd, OnStage } from './change.ts';
import { readContract } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { isRecord } from './http.ts';
import { formatTestMoney, isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/* The contract's own limits (`contracts/names/src/lib.rs`). */
export const NAME_SHORTEST = 3;
export const NAME_LONGEST = 20;
export const DAYS_KEPT_MOST = 30;
/** For these days after the end only the holder can renew the name, and nobody can take it. */
export const DAYS_TO_RENEW = 3;
export const LISTED_MOST = 20;

/** Why the contract said no: the `code` beside `call-refused`. 900 and 901 can only meet the one who publishes. */
export const NAME_REFUSALS = Object.freeze({
  notAName: 902,
  nameNotFree: 903,
  alreadyHasName: 904,
  hasNoName: 905,
  tooLateToRenew: 906,
  nameEnded: 907,
  otherHasName: 908,
  nothingWaiting: 909,
  /** Not met from here: {@link handOverName} takes only a wallet. */
  handedToBook: 910,
});

/** Why the test money's own contract said no: its number reaches the same `code`. */
export const MONEY_REFUSALS = Object.freeze({
  /** On a claim: less than the deposit and the 1 test XLM or so that the network keeps in a wallet. On `giveBackName` and `collectDeposit`: the wallet has no room, because its own open offers would buy too much test XLM. */
  balance: 10,
});

/** Why {@link sendToName} stopped before it asked the wallet: in the same `code`, below every number of the contract. */
export const SEND_STOPS = Object.freeze({
  /** Another wallet holds the name now than the one the page showed. */
  holderChanged: 800,
  /** Nobody holds the name now. */
  nobodyHolds: 801,
  /** A contract holds the name: a wallet's plain payment cannot reach it. */
  heldByContract: 802,
});

/** A reading that did not go ahead, and why. `code` is the contract's own number when it refused. */
export type NameProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

/** The book, as the contract's `overview` gives it. */
export type BookOverview = {
  readonly moneyContract: string;
  /** What a wallet leaves for a name, and gets back. */
  readonly deposit: bigint;
  readonly daysKept: number;
  /** How many names are in the book, with those whose time ended and that nobody has taken since. */
  readonly names: number;
  /** The deposits that wait to be collected, in all. */
  readonly waiting: bigint;
  /** The network's time at this reading. */
  readonly now: number;
};

/** One name of the book, as the contract gives it. */
export type NameEntry = {
  readonly name: string;
  /** The wallet that took it, or a contract that was handed it. */
  readonly holder: string;
  /** Its place in the book, from 1: a name taken later has a higher one. */
  readonly place: number;
  /** The first second in which the name no longer answers. */
  readonly endsAt: number;
  /** The first second in which anyone may take it. */
  readonly freeAt: number;
  /** Where the name stands at this reading: {@link NameState}. */
  readonly state: NameState;
};

/**
 *  - `running`: the name answers;
 *  - `ended`: it no longer answers, and only its holder can renew it;
 *  - `free`: anyone may take it; until then its holder may still give it back.
 */
export type NameState = 'running' | 'ended' | 'free';

export type OverviewReading = { readonly ok: true; readonly overview: BookOverview } | NameProblem;
/** `holder` is `null` when nobody holds the name now. */
export type LookUpReading = { readonly ok: true; readonly holder: string | null } | NameProblem;
export type NameOfReading = { readonly ok: true; readonly name: string | null } | NameProblem;
/** `entry` is `null` for a name that is not in the book. */
export type EntryReading = { readonly ok: true; readonly entry: NameEntry | null } | NameProblem;
/** What the book holds for one wallet: its name, also after its end, and the deposits that wait for it. */
export type MineReading = { readonly ok: true; readonly entry: NameEntry | null; readonly waiting: bigint } | NameProblem;
/** `nextBefore` goes on with the next page; 0 at the end of the book. */
export type LatestReading = { readonly ok: true; readonly entries: readonly NameEntry[]; readonly nextBefore: number } | NameProblem;

const UNEXPECTED: NameProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });
const INVALID_VALUE: NameProblem = Object.freeze({ ok: false, reason: 'invalid-value' });
const INVALID_ADDRESS: NameProblem = Object.freeze({ ok: false, reason: 'invalid-address' });

function problemOf(answer: { readonly reason: StellarProblem; readonly code?: number }): NameProblem {
  return answer.code === undefined ? { ok: false, reason: answer.reason } : { ok: false, reason: answer.reason, code: answer.code };
}

/* ------------------------------------------------------------------------ */
/* What a name is                                                           */
/* ------------------------------------------------------------------------ */

/**
 * Whether the contract takes `text` as a name: 3 to 20 of the letters a to z,
 * the digits 0 to 9 and `-`, starting with a letter, with no `-` at the end and
 * no two together. Nothing is corrected here: a capital or an accented letter is not a name.
 */
export function isName(text: unknown): text is string {
  return typeof text === 'string' && text.length >= NAME_SHORTEST && text.length <= NAME_LONGEST && /^[a-z](?:-?[a-z0-9])*$/u.test(text);
}

/* ------------------------------------------------------------------------ */
/* Shapes                                                                   */
/* ------------------------------------------------------------------------ */

const NOTHING = BigInt(0);

/** A whole number as the network gives a 32-bit one. */
function isWhole(value: unknown, least = 0, most = 4_294_967_295): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most;
}

/** A second as a number: the network gives a `bigint`. The largest is the last one a date can show. */
function secondOf(value: unknown): number | null {
  return typeof value === 'bigint' && value >= NOTHING && value <= BigInt(8_640_000_000_000) ? Number(value) : null;
}

function isAddress(value: unknown): value is string {
  return isAccountAddress(value) || isContractAddress(value);
}

/** An answer that may be nothing, which the network gives as `null`. */
function isNothing(value: unknown): value is null | undefined {
  return value === null || value === undefined;
}

function overviewFrom(value: unknown): BookOverview | null {
  if (!isRecord(value)) return null;
  const { deposit, names, waiting, money_contract: moneyContract, days_kept: daysKept } = value;
  const now = secondOf(value.now);
  if (!isContractAddress(moneyContract) || now === null) return null;
  if (typeof deposit !== 'bigint' || deposit <= NOTHING || typeof waiting !== 'bigint' || waiting < NOTHING) return null;
  if (!isWhole(daysKept, 1, DAYS_KEPT_MOST) || !isWhole(names)) return null;
  return { moneyContract, deposit, daysKept, names, waiting, now };
}

function entryFrom(value: unknown): NameEntry | null {
  if (!isRecord(value)) return null;
  const { name, holder, place, running, free } = value;
  const endsAt = secondOf(value.ends_at);
  const freeAt = secondOf(value.free_at);
  if (!isName(name) || !isAddress(holder) || !isWhole(place, 1)) return null;
  if (endsAt === null || freeAt !== endsAt + DAYS_TO_RENEW * 86_400) return null;
  if (typeof running !== 'boolean' || typeof free !== 'boolean' || (running && free)) return null;
  return { name, holder, place, endsAt, freeAt, state: running ? 'running' : free ? 'free' : 'ended' };
}

const address = (value: string): ContractArgument => ({ type: 'address', value });
const text = (value: string): ContractArgument => ({ type: 'string', value });
const whole = (value: number): ContractArgument => ({ type: 'u32', value: BigInt(value) });

/* ------------------------------------------------------------------------ */
/* Readings                                                                 */
/* ------------------------------------------------------------------------ */

/** The book's values, how many names it holds, and the network's clock. */
export async function readOverview(contractId: string, endpoints?: Endpoints): Promise<OverviewReading> {
  const reading = await readContract(contractId, 'overview', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  const overview = overviewFrom(reading.value);
  return overview === null ? UNEXPECTED : { ok: true, overview };
}

/** The wallet that holds `name` now, or `null`: what any other app or contract would be told. */
export async function lookUp(contractId: string, name: string, endpoints?: Endpoints): Promise<LookUpReading> {
  if (!isName(name)) return INVALID_VALUE;
  const reading = await readContract(contractId, 'look_up', [text(name)], endpoints);
  if (!reading.ok) return problemOf(reading);
  if (isNothing(reading.value)) return { ok: true, holder: null };
  return isAddress(reading.value) ? { ok: true, holder: reading.value } : UNEXPECTED;
}

/** The name that `wallet` holds now, or `null`: the other direction of {@link lookUp}. */
export async function readNameOf(contractId: string, wallet: string, endpoints?: Endpoints): Promise<NameOfReading> {
  if (!isAddress(wallet)) return INVALID_ADDRESS;
  const reading = await readContract(contractId, 'name_of', [address(wallet)], endpoints);
  if (!reading.ok) return problemOf(reading);
  if (isNothing(reading.value)) return { ok: true, name: null };
  return isName(reading.value) ? { ok: true, name: reading.value } : UNEXPECTED;
}

/** What the book holds under `name`, also after its end. `null`: it is not in the book, so it is free. */
export async function readEntry(contractId: string, name: string, endpoints?: Endpoints): Promise<EntryReading> {
  if (!isName(name)) return INVALID_VALUE;
  const reading = await readContract(contractId, 'entry', [text(name)], endpoints);
  if (!reading.ok) return problemOf(reading);
  if (isNothing(reading.value)) return { ok: true, entry: null };
  const entry = entryFrom(reading.value);
  return entry === null || entry.name !== name ? UNEXPECTED : { ok: true, entry };
}

/** The name that `wallet` took, also after its end, and the deposits that wait for it. */
export async function readMine(contractId: string, wallet: string, endpoints?: Endpoints): Promise<MineReading> {
  if (!isAccountAddress(wallet)) return INVALID_ADDRESS;
  const [holding, waiting] = await Promise.all([
    readContract(contractId, 'holding', [address(wallet)], endpoints),
    readContract(contractId, 'waiting', [address(wallet)], endpoints),
  ]);
  if (!holding.ok) return problemOf(holding);
  if (!waiting.ok) return problemOf(waiting);
  if (typeof waiting.value !== 'bigint' || waiting.value < NOTHING) return UNEXPECTED;
  if (isNothing(holding.value)) return { ok: true, entry: null, waiting: waiting.value };
  const entry = entryFrom(holding.value);
  return entry === null || entry.holder !== wallet ? UNEXPECTED : { ok: true, entry, waiting: waiting.value };
}

/** One question looks at 40 places. Where every one of those names was given back, at most this many are asked in a row. */
const QUESTIONS_MOST = 5;

/**
 * Names from the newest on, at most {@link LISTED_MOST}. For the next ones, ask
 * again with `nextBefore`; a page can be shorter than the one before the end.
 */
export async function readLatest(contractId: string, before = 0, endpoints?: Endpoints): Promise<LatestReading> {
  if (!isWhole(before)) return INVALID_VALUE;
  let from = before;
  for (let question = 1; ; question += 1) {
    const reading = await readContract(contractId, 'latest', [whole(from), whole(LISTED_MOST)], endpoints);
    if (!reading.ok) return problemOf(reading);
    const page = pageFrom(reading.value, from);
    if (page === null) return UNEXPECTED;
    if (page.entries.length > 0 || page.nextBefore === 0 || question === QUESTIONS_MOST) return { ok: true, ...page };
    from = page.nextBefore;
  }
}

/** One answer of `latest`: each place below the one before it, and the next page below them all. */
function pageFrom(value: unknown, before: number): { readonly entries: readonly NameEntry[]; readonly nextBefore: number } | null {
  if (!isRecord(value) || !Array.isArray(value.entries) || value.entries.length > LISTED_MOST) return null;
  const entries: NameEntry[] = [];
  let below = before === 0 ? Infinity : before;
  for (const item of value.entries) {
    const entry = entryFrom(item);
    if (entry === null || entry.place >= below) return null;
    below = entry.place;
    entries.push(entry);
  }
  const nextBefore = value.next_before;
  if (!isWhole(nextBefore) || (entries.length > 0 ? nextBefore > below : nextBefore >= below)) return null;
  return { entries, nextBefore };
}

/* ------------------------------------------------------------------------ */
/* Changes                                                                  */
/* ------------------------------------------------------------------------ */

const NO_STAGES: OnStage = () => {};
const stopped = (reason: StellarProblem, code?: number): ChangeEnd =>
  code === undefined ? { ok: false, reason, hash: null } : { ok: false, reason, code, hash: null };

/** The connected wallet takes `name` and leaves the deposit. If its own old name is free, that deposit comes back in the same change. */
export async function claimName(contractId: string, wallet: string, name: string, onStage: OnStage = NO_STAGES, endpoints?: Endpoints): Promise<ChangeEnd> {
  if (!isName(name)) return stopped('invalid-value');
  return changeContract(contractId, 'claim', [address(wallet), text(name)], wallet, onStage, endpoints);
}

/** The connected wallet starts its name's time again from now. It pays only the network's fee. */
export async function renewName(contractId: string, wallet: string, onStage: OnStage = NO_STAGES, endpoints?: Endpoints): Promise<ChangeEnd> {
  return changeContract(contractId, 'renew', [address(wallet)], wallet, onStage, endpoints);
}

/** The connected wallet gives its name back: it is free at once, and the deposit returns to this wallet. */
export async function giveBackName(contractId: string, wallet: string, onStage: OnStage = NO_STAGES, endpoints?: Endpoints): Promise<ChangeEnd> {
  return changeContract(contractId, 'give_back', [address(wallet)], wallet, onStage, endpoints);
}

/** The connected wallet hands its name to the wallet `to`, with the deposit in it and the same end. `to` is not asked. */
export async function handOverName(contractId: string, wallet: string, to: string, onStage: OnStage = NO_STAGES, endpoints?: Endpoints): Promise<ChangeEnd> {
  // The contract would take a contract's address too, but most contracts could never give the name back.
  if (!isAccountAddress(to)) return stopped('invalid-address');
  return changeContract(contractId, 'hand_over', [address(wallet), address(to)], wallet, onStage, endpoints);
}

/** Sends the deposits that wait for the connected wallet to it. */
export async function collectDeposit(contractId: string, wallet: string, onStage: OnStage = NO_STAGES, endpoints?: Endpoints): Promise<ChangeEnd> {
  return changeContract(contractId, 'collect', [address(wallet)], wallet, onStage, endpoints);
}

/**
 * The connected wallet pays `amount` to whoever holds `name`. `shown` is the
 * address the page shows beside the name: the book is asked once more right
 * before the wallet opens, and any other answer stops it ({@link SEND_STOPS}).
 * The payment carries the address, not the name: while the wallet is open, the
 * name can still move, and the payment then reaches the wallet that was shown.
 */
export async function sendToName(
  contractId: string,
  wallet: string,
  name: string,
  shown: string,
  amount: bigint,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  if (amount <= NOTHING) return stopped('invalid-amount');
  onStage('preparing');
  const now = await lookUp(contractId, name, endpoints);
  if (!now.ok) return { ...problemOf(now), hash: null };
  const { holder } = now;
  if (holder === null) return stopped('call-refused', SEND_STOPS.nobodyHolds);
  if (holder !== shown) return stopped('call-refused', SEND_STOPS.holderChanged);
  if (!isAccountAddress(holder)) return stopped('call-refused', SEND_STOPS.heldByContract);
  const payment = () => [Operation.payment({ destination: holder, asset: Asset.native(), amount: formatTestMoney(amount) })];
  return changeAccount(wallet, payment, onStage, undefined, endpoints);
}
