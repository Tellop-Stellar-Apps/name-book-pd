/**
 * One change of this app, from a press to its end: prepared, approved in the
 * connected wallet, sent once and followed until the network tells how it
 * ended or stops telling.
 *
 *  - {@link changeContract}: a call to one of the app's own contracts.
 *  - {@link changeAccount}: Stellar's own built-in steps (a payment, a gift with
 *    a date, a new currency in the wallet), which need no contract. Every step
 *    in one change goes through together, or none does.
 *
 * Both go through `held-change.ts`: a change that may still go through is kept,
 * and nothing else is sent from that wallet until its end is known. So a slow
 * network never makes a person pay twice.
 *
 * Every answer is `{ ok: true, hash }` or `{ ok: false, reason, code?, hash }`:
 * `reason` is one of `STELLAR_PROBLEMS`, `code` is the contract's own number
 * when it said no (`call-refused`), and `codes` are the network's own names for
 * a built-in step it refused.
 */

import { Account, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Memo, xdr } from '@stellar/stellar-sdk';

import { prepareCall, sendCall } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { signWithWallet } from './freighter.ts';
import { sendHeld } from './held-change.ts';
import { submitSigned } from './horizon.ts';
import type { ResultCodes } from './horizon.ts';
import { isRecord, joinUrl, requestJson } from './http.ts';
import { TESTNET_PASSPHRASE, isAccountAddress, resolveEndpoints } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/** The steps of a change, in order. */
export type ChangeStage = 'preparing' | 'approving' | 'sending';

export type ChangeRefused = {
  readonly ok: false;
  readonly reason: StellarProblem;
  /** The contract's own number for its refusal. */
  readonly code?: number;
  /** The network's own names for a refused built-in step. */
  readonly codes?: ResultCodes;
  /** The change's reference, when it is or may be on the network. */
  readonly hash: string | null;
};

export type ChangeEnd = { readonly ok: true; readonly hash: string } | ChangeRefused;

export type OnStage = (stage: ChangeStage) => void;

const NO_STAGES: OnStage = () => {};

type Prepared = { readonly ok: true; readonly xdr: string } | { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

async function approved(wallet: string, prepare: () => Promise<Prepared>, onStage: OnStage) {
  onStage('preparing');
  const change = await prepare();
  if (!change.ok) return { ...change, hash: null };
  onStage('approving');
  const signed = await signWithWallet(change.xdr, wallet);
  return signed.ok ? signed : ({ ok: false, reason: signed.reason, hash: null } as const);
}

/** Calls `method` of the contract at `contractId` from `wallet`, which signs it and pays the network's small fee. */
export function changeContract(
  contractId: string,
  method: string,
  args: readonly ContractArgument[],
  wallet: string,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  return sendHeld<ChangeEnd>(
    wallet,
    () => approved(wallet, () => prepareCall(contractId, method, args, wallet, endpoints), onStage),
    async (signedXdr) => {
      onStage('sending');
      const sent = await sendCall(signedXdr, endpoints);
      if (sent.ok) return { ok: true, hash: sent.hash };
      const hash = sent.hash ?? null;
      if (sent.status === 'pending') return { ok: false, reason: 'still-pending', hash };
      const refused = { ok: false, reason: sent.reason, hash: sent.status === 'failed' ? hash : null } as const;
      return sent.code === undefined ? refused : { ...refused, code: sent.code };
    },
  );
}

/** The most the network may charge for one built-in step, in stroops; normally it charges far less. */
const STEP_FEE = 10_000;
/** How long a built-in change may wait for the wallet and the network. The held change counts on at most 300. */
const VALID_SECONDS = 180;
/** The most steps the network takes in one change. */
export const STEPS_MOST = 100;

/**
 * Built-in steps from `wallet`, built for the test network and not yet signed.
 * `steps` come from the Stellar library's `Operation`; `note` travels with them.
 */
export async function buildSteps(
  wallet: string,
  steps: readonly xdr.Operation[],
  note?: Memo,
  endpoints?: Endpoints,
): Promise<Prepared> {
  if (!isAccountAddress(wallet)) return { ok: false, reason: 'invalid-address' };
  if (steps.length === 0 || steps.length > STEPS_MOST) return { ok: false, reason: 'invalid-value' };
  const { horizonUrl } = resolveEndpoints(endpoints);
  const answer = await requestJson(joinUrl(horizonUrl, `accounts/${wallet}`), { method: 'GET', timeoutMs: 15_000 });
  if (answer.kind === 'unreachable') return { ok: false, reason: 'unreachable' };
  if (answer.status === 404) return { ok: false, reason: 'not-funded' };
  if (answer.status === 429) return { ok: false, reason: 'busy' };
  if (answer.status >= 500) return { ok: false, reason: 'unreachable' };
  const sequence = answer.status === 200 && isRecord(answer.body) && answer.body.account_id === wallet ? answer.body.sequence : null;
  if (typeof sequence !== 'string' || !/^[0-9]{1,19}$/u.test(sequence)) return { ok: false, reason: 'unexpected-answer' };
  const builder = new TransactionBuilder(new Account(wallet, sequence), {
    fee: String(STEP_FEE),
    networkPassphrase: TESTNET_PASSPHRASE,
  });
  for (const step of steps) builder.addOperation(step);
  if (note !== undefined) builder.addMemo(note);
  return { ok: true, xdr: builder.setTimeout(VALID_SECONDS).build().toXDR() };
}

/** Sends `steps` from `wallet` in one change, which the wallet signs once. */
export function changeAccount(
  wallet: string,
  steps: () => readonly xdr.Operation[],
  onStage: OnStage = NO_STAGES,
  note?: Memo,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  return sendHeld<ChangeEnd>(
    wallet,
    () =>
      approved(
        wallet,
        async () => {
          let built: readonly xdr.Operation[];
          try {
            built = steps();
          } catch {
            // The Stellar library refuses a value it cannot write: a wrong address or amount.
            return { ok: false, reason: 'invalid-value' };
          }
          return buildSteps(wallet, built, note, endpoints);
        },
        onStage,
      ),
    async (signedXdr) => {
      onStage('sending');
      const sent = await submitSigned(signedXdr, endpoints);
      if (sent.ok) return { ok: true, hash: sent.hash };
      const refused = { ok: false, reason: sent.reason, hash: sent.hash ?? null } as const;
      return sent.codes === undefined ? refused : { ...refused, codes: sent.codes };
    },
    // These do not say what became of a change already handed over.
    ['still-pending', 'unreachable', 'unexpected-answer'],
  );
}
