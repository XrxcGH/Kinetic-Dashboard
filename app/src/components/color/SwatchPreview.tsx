// Preview chips for the color picker (THEME-SPEC 3.6): each chip shows "Aa" in the foreground on the background, the
// mode and what it is ("Dark title bar"), and the contrast ratio as text ("5.12:1") with a check and "AA" when it
// meets the minimum (never color alone).  Presentational only: the caller computes the colors and ratios (Settings
// uses the theme engine's previewSwatches and swatchItems() from ./colorPickerMath to build the items).
// Chips wrap; text never clips.
import { Icon } from '../icons';
import { ratioText, type SwatchItem } from './colorPickerMath';
import './color.css';

export type { SwatchItem } from './colorPickerMath';

export interface SwatchPreviewProps {
  items: readonly SwatchItem[];
  /** The list's accessible name, for example "Primary contrast preview". */
  label?: string;
  className?: string;
}

export function SwatchPreview({ items, label, className }: SwatchPreviewProps) {
  if (!items.length) return null;
  return (
    <ul className={className ? `cp-preview ${className}` : 'cp-preview'} aria-label={label}>
      {items.map((it) => {
        const pass = it.ratio >= it.min;
        return (
          <li key={`${it.mode}-${it.label}`} className="cp-chip">
            <span className="cp-chip-sample" style={{ background: it.bg, color: it.fg }} aria-hidden="true">
              Aa
            </span>
            <span className="cp-chip-text">
              <span className="cp-chip-name">
                {it.mode} {it.label}
              </span>
              <span className="cp-chip-ratio">
                <span className="mono">{ratioText(it.ratio)}</span>
                {pass ? (
                  <span className="cp-chip-pass">
                    <Icon name="check" size={12} />
                    AA
                  </span>
                ) : (
                  <span className="cp-chip-fail">
                    <Icon name="alert" size={12} />
                    Below AA
                  </span>
                )}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
