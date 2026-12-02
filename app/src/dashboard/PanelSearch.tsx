// The search box at the top of a side panel tab (Topics, Widgets): a search icon, the field, and a clear button.
// Escape clears the text; Down arrow moves into the list below.
import type { RefObject } from 'react';
import { DashIcon } from './icons';

export interface PanelSearchProps {
  inputRef: RefObject<HTMLInputElement>;
  /** The placeholder and the field's accessible name ("Search topics"). */
  label: string;
  value: string;
  onChange(value: string): void;
  /** Down arrow in the field: focus the list. */
  onArrowDown(): void;
  /** Enter in the field (optional). */
  onEnter?(): void;
}

export function PanelSearch({ inputRef, label, value, onChange, onArrowDown, onEnter }: PanelSearchProps) {
  return (
    <div className="sd-search">
      <DashIcon name="search" className="sd-search-icon" />
      <input
        ref={inputRef}
        className="input sd-search-input"
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            onArrowDown();
          } else if (e.key === 'Enter' && onEnter) {
            onEnter();
          } else if (e.key === 'Escape' && value) {
            e.stopPropagation();
            onChange('');
          }
        }}
      />
      {value && (
        <button className="sd-search-clear" onClick={() => onChange('')} aria-label="Clear the search" title="Clear the search">
          <DashIcon name="close" size={12} />
        </button>
      )}
    </div>
  );
}
