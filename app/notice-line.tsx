/**
 * A line that tells a person how something ended, or what stands in the way:
 * an icon, an edge of its own colour, and the words on a pale ground, so it is
 * not missed under a large button.
 *
 *  - `done`: a change went through (a status, read out politely);
 *  - `refused`: a change or a reading did not go through, with its reason (an
 *    alert, read out at once);
 *  - `flag`: something the person has to put right first (an alert too).
 *
 * The look is in `globals.css` (`.st-note`).
 */

import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import type { ReactNode } from 'react';

export function NoticeLine(props: { readonly kind: 'done' | 'refused' | 'flag'; readonly children: ReactNode }) {
  if (props.kind === 'done') {
    return (
      <div className="st-note" data-kind="done">
        <CircleCheck aria-hidden="true" />
        <p className="st-done" role="status">
          {props.children}
        </p>
      </div>
    );
  }
  if (props.kind === 'flag') {
    return (
      <div className="st-note" data-kind="flag">
        <Info aria-hidden="true" />
        <p className="st-flag" role="alert">
          {props.children}
        </p>
      </div>
    );
  }
  return (
    <div className="st-note" data-kind="refused">
      <CircleAlert aria-hidden="true" />
      <p className="st-alert" role="alert">
        {props.children}
      </p>
    </div>
  );
}
