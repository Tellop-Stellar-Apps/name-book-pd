'use client';

/**
 * An address shown whole, with a button that copies it.
 *
 * Used where a person must carry an address to Tellop's Stellar page: the test
 * money's address and their own wallet's. A browser that does not allow
 * copying says so in words, and the address stays on the page to select by
 * hand.
 */

import { Copy } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

export function CopyLine({ label, value, locale }: { readonly label: string; readonly value: string; readonly locale: Locale }) {
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null);

  const copy = async () => {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(value);
      setCopied('copied');
    } catch {
      // A browser that does not allow copying here: the address stays on the page to select by hand.
      setCopied('failed');
    }
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <p className="st-quiet">{label}</p>
      <p className="st-address">{value}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void copy()} size="sm" variant="outline">
          <Copy aria-hidden="true" data-icon="inline-start" />
          {t('wallet.copyAddress', locale)}
        </Button>
        <span className="st-copied" role="status">
          {copied === 'copied' ? t('wallet.copied', locale) : null}
          {copied === 'failed' ? t('wallet.copyFailed', locale) : null}
        </span>
      </div>
    </div>
  );
}
