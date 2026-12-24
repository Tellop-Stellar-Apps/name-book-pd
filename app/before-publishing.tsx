'use client';

/** The page before its contract is published: a page of the book with eight made-up names that the search line finds, and what goes into each value. No network. */

import { Badge } from '@/components/ui/badge';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import { DAYS_TO_RENEW, isName } from '../lib/stellar/names.ts';
import type { NameEntry } from '../lib/stellar/names.ts';

import { BookPage } from './book-page.tsx';
import { Listing } from './name-result.tsx';
import { NotAName, SearchLine, useSearch } from './name-search.tsx';
import { PublishGuide } from './publish-guide.tsx';

const DAY = 86_400;

/** Made-up names, and how many days each still has. The addresses say what they are and could never be real. */
const EXAMPLES: readonly (readonly [name: string, days: number])[] = [
  ['ada-lovelace', 24],
  ['book-club', 9],
  ['cem', 30],
  ['chess-team', 17],
  ['karagoz', 3],
  ['moon-base-7', 28],
  ['tea-house', -1],
  ['zeynep', 12],
];

function exampleEntries(now: number): readonly NameEntry[] {
  return EXAMPLES.map(([name, days], at) => {
    const endsAt = now + days * DAY;
    return { name, holder: `G${'EXAMPLE'.repeat(8).slice(0, 51)}000${at + 1}`, place: at + 1, endsAt, freeAt: endsAt + DAYS_TO_RENEW * DAY, state: days > 0 ? 'running' : 'ended' };
  });
}

/** `now` comes from the server with the page, so that both draw the same days. */
export function BeforePublishing({ now, locale }: { readonly now: number; readonly locale: Locale }) {
  const search = useSearch('ada-lovelace');
  const entries = exampleEntries(now);
  const asked = search.asked ?? '';
  return (
    <>
      <div className="book-ask">
        <SearchLine locale={locale} search={search} />
        <div aria-live="polite">
          {isName(asked) ? (
            <Listing asked={search.turn > 0} entry={entries.find(({ name }) => name === asked) ?? null} key={search.turn} locale={locale} name={asked} yours={false}>
              <Badge variant="outline">{t('name.exampleBadge', locale)}</Badge>
              <p>{t('name.exampleNote', locale)}</p>
            </Listing>
          ) : (
            <NotAName asked={asked} locale={locale} onLook={search.look} />
          )}
        </div>
      </div>
      <div className="book-open" data-first="paper">
        <div className="book-paper">
          <section className="book-latest">
            <header>
              <h2>{t('name.exampleTitle', locale)}</h2>
              <Badge variant="outline">{t('name.exampleBadge', locale)}</Badge>
            </header>
            <BookPage entries={entries} locale={locale} onLook={search.look} wallet={null} />
          </section>
        </div>
        <aside className="book-side">
          <PublishGuide
            locale={locale}
            values={[
              { input: 'money_contract', words: t('stellarValue.names.money_contract', locale), copy: { address: TEST_MONEY_CONTRACT } },
              { input: 'deposit', words: t('name.valueDeposit', locale) },
              { input: 'days_kept', words: t('name.valueDays', locale) },
            ]}
            wallet={{ kind: 'checking' }}
          />
        </aside>
      </div>
    </>
  );
}
