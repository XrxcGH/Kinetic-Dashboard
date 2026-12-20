// The alliance badge (FRC plan P17; FRC-SPEC FR22): every red or blue alliance mark in the app combines the alliance
// color, a glyph that differs in shape (a circle for red, a square for blue), and the word.  The connection bar's
// alliance chip, the Autos page's route chip, the Auto Builder's preview alliance, and the Practice alliance picker all
// draw it, so the marks look and read the same everywhere.
//
// data-alliance names the mark and data-alliance-glyph its shape; the UI audit's alliance-color-only rule
// (scripts/ui-audit/checks.js) fails a mark that shows color alone.  A host that is itself the mark (a button with
// data-alliance, or an "alliance" class plus a red or blue class) passes `inMark`, so the badge leaves data-alliance
// to the host and each mark is named once.
import type { ReactNode } from 'react';
import { allianceWord, type Alliance } from '../robot/allianceRule';
import './AllianceBadge.css';

export interface AllianceBadgeProps {
  alliance: Alliance;
  /** The word shown next to the glyph; default "Red" or "Blue". */
  children?: ReactNode;
  /** The glyph alone.  The word then belongs in the host's accessible name (or, with no host mark, the badge's). */
  iconOnly?: boolean;
  /** The host element is the alliance mark (it carries data-alliance or an alliance class). */
  inMark?: boolean;
  /** Host classes (a chip's own look); the badge's layout rules have zero specificity, so these win. */
  className?: string;
}

export function AllianceBadge({ alliance, children, iconOnly = false, inMark = false, className }: AllianceBadgeProps) {
  const word = allianceWord(alliance);
  const named = iconOnly && !inMark;
  return (
    <span
      className={`alliance-badge ${alliance}${className ? ` ${className}` : ''}`}
      data-alliance={inMark ? undefined : alliance}
      role={named ? 'img' : undefined}
      aria-label={named ? `${word} alliance` : undefined}
    >
      <span className="alliance-badge-glyph" data-alliance-glyph aria-hidden />
      {!iconOnly && <span className="alliance-badge-word">{children ?? word}</span>}
    </span>
  );
}
