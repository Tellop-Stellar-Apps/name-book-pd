'use client';

/** The page's search line: a person types a name and asks the book. */

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { nearestName } from './name-words.ts';

export type Search = {
  readonly typed: string;
  readonly type: (typed: string) => void;
  /** What was asked last, or `null` before the first question. */
  readonly asked: string | null;
  /** Counts the questions, so that the same name asked again is read again. */
  readonly turn: number;
  /** Puts `name` on the line and asks for it. */
  readonly look: (name: string) => void;
};

export function useSearch(start: string | null = null): Search {
  const [typed, type] = useState(start ?? '');
  const [asked, setAsked] = useState({ name: start, turn: 0 });
  const look = (name: string) => {
    type(name);
    setAsked((last) => ({ name: name.trim(), turn: last.turn + 1 }));
  };
  return { typed, type, asked: asked.name, turn: asked.turn, look };
}

/** `resting`: a change is under way, and what it speaks of stays on the page. */
export function SearchLine({ search, resting = false, locale }: { readonly search: Search; readonly resting?: boolean; readonly locale: Locale }) {
  const empty = search.typed.trim() === '';
  return (
    <form
      className="book-search"
      onSubmit={(event) => {
        event.preventDefault();
        if (!empty && !resting) search.look(search.typed);
      }}
      role="search"
    >
      <label htmlFor="book-search-name">{t('name.searchLabel', locale)}</label>
      <div className="book-search-line">
        <Input
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          id="book-search-name"
          maxLength={60}
          onChange={(event: { target: { value: string } }) => search.type(event.target.value)}
          placeholder={t('name.searchPlaceholder', locale)}
          spellCheck={false}
          type="text"
          value={search.typed}
        />
        <Button className="book-main-button" disabled={empty || resting} type="submit">
          {t('name.searchAction', locale)}
        </Button>
      </div>
    </form>
  );
}

/** What was asked for cannot be a name: the rule, and the nearest name to press instead. */
export function NotAName({ asked, resting = false, onLook, locale }: { readonly asked: string; readonly resting?: boolean; readonly onLook: (name: string) => void; readonly locale: Locale }) {
  const nearest = nearestName(asked);
  return (
    <section className="book-listing" data-state="not-a-name">
      <div className="book-listing-main">
        <h2>{asked}</h2>
        <p className="book-state">{t('name.stateNotAName', locale)}</p>
        <p>{t('name.rule', locale)}</p>
      </div>
      {nearest === null ? null : (
        <div className="book-listing-act">
          <p>{t('name.nearest', locale)}</p>
          <Button className="book-main-button" disabled={resting} onClick={() => onLook(nearest)}>
            {nearest}
          </Button>
        </div>
      )}
    </section>
  );
}
