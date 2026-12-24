/** Words that several parts of the page use: an amount, a moment, a refusal, and the name a person may have meant. */

import { formatDate, formatDecimal, formatTime } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { ChangeRefused } from '../lib/stellar/change.ts';
import { MONEY_REFUSALS, NAME_REFUSALS, SEND_STOPS, isName } from '../lib/stellar/names.ts';
import { formatTestMoney } from '../lib/stellar/network.ts';

export function amountWords(amount: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: formatDecimal(formatTestMoney(amount), locale) });
}

/** A second of the network's clock as a day and a time. */
export function momentWords(second: number, locale: Locale): string {
  const moment = new Date(second * 1_000);
  return `${formatDate(moment, locale)}, ${formatTime(moment, locale)}`;
}

/**
 * The app's words for a change that the contract, the money or this page
 * stopped; `undefined` leaves the kit's words for the reason. `taking` is a
 * claim: the money refuses that one for too little test XLM, and any other for
 * a wallet with no room for the deposit.
 */
export function refusalWords(end: ChangeRefused, taking: boolean, locale: Locale): string | undefined {
  if (end.reason !== 'call-refused') return undefined;
  switch (end.code) {
    case NAME_REFUSALS.notAName:
      return t('name.rule', locale);
    case NAME_REFUSALS.nameNotFree:
      return t('name.refused.nameNotFree', locale);
    case NAME_REFUSALS.alreadyHasName:
      return t('name.refused.alreadyHasName', locale);
    case NAME_REFUSALS.hasNoName:
      return t('name.refused.hasNoName', locale);
    case NAME_REFUSALS.tooLateToRenew:
      return t('name.refused.tooLateToRenew', locale);
    case NAME_REFUSALS.nameEnded:
      return t('name.refused.nameEnded', locale);
    case NAME_REFUSALS.otherHasName:
      return t('name.refused.otherHasName', locale);
    case NAME_REFUSALS.nothingWaiting:
      return t('name.refused.nothingWaiting', locale);
    case NAME_REFUSALS.handedToBook:
      return t('name.refused.handedToBook', locale);
    case MONEY_REFUSALS.balance:
      return taking ? t('name.refused.tooLittle', locale) : t('name.refused.noRoom', locale);
    case SEND_STOPS.holderChanged:
      return t('name.refused.holderChanged', locale);
    case SEND_STOPS.nobodyHolds:
      return t('name.refused.nobodyHolds', locale);
    case SEND_STOPS.heldByContract:
      return t('name.heldByContract', locale);
    default:
      // Others changed the book after the trial run, so this change needs a record that the trial run did not name:
      // most often the next page of the book's list. No number comes with that, and a second press works.
      return t('name.refused.changed', locale);
  }
}

/**
 * The name a person may have meant: small letters a to z in place of capitals
 * and accented letters, a dash in place of spaces. Only ever offered, never
 * looked up unasked. `null` when that is no name either.
 */
export function nearestName(typed: string): string | null {
  const plain = typed
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .replaceAll('ı', 'i')
    .toLowerCase()
    .replaceAll(/[\s_.]/gu, '-')
    .replaceAll(/[^a-z0-9-]/gu, '')
    .replaceAll(/-+/gu, '-')
    .replaceAll(/^-|-$/gu, '');
  return isName(plain) ? plain : null;
}
