/**
 * The first page of Name Book. The book lives in the `names` contract; its
 * address comes from the record that Tellop writes when the person publishes
 * it, read here on every request. This server code asks no network: every
 * question to Stellar goes out from the browser.
 */

import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { BeforePublishing } from './before-publishing.tsx';
import { NameArea } from './name-area.tsx';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('names');

  return (
    <main className="book" data-tellop-app-marker="ok">
      <header className="book-head">
        <h1>{t('app.title', locale)}</h1>
        <p>{t('app.tagline', locale)}</p>
        <Badge variant="outline">{t('stellar.testNetwork', locale)}</Badge>
      </header>

      {/* A contract published again is a new, empty book: the working part starts afresh for it. */}
      {record.published ? <NameArea contractId={record.contractId} key={record.contractId} locale={locale} /> : <BeforePublishing locale={locale} now={Math.floor(Date.now() / 1_000)} />}

      <section className="book-know">
        <h2>{t('name.knowTitle', locale)}</h2>
        <ul>
          <li>{t('name.knowWho', locale)}</li>
          <li>{t('name.knowDeposit', locale)}</li>
          <li>{t('name.knowPublic', locale)}</li>
          <li>{t('name.knowCleared', locale)}</li>
        </ul>
      </section>
    </main>
  );
}
