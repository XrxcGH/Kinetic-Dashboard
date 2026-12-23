// The field's tool chips: a bar over the field or a rail beside it (fieldToolbar.ts splitTools plans which).
import type { RefObject } from 'react';
import { Tool } from '../../components/panelKit';
import { CHIP, type splitTools } from './fieldToolbar';

export function FieldToolChips({ direct, plan, moreRef, moreOpen, layersRef, layersOpen, editOpen }: Pick<ReturnType<typeof splitTools>, 'direct' | 'plan'> & {
  /** The "More tools" and "Overlays" chips, which open menus. */
  moreRef: RefObject<HTMLButtonElement>;
  moreOpen: boolean;
  layersRef: RefObject<HTMLButtonElement>;
  layersOpen: boolean;
  /** The Edit chip is on. */
  editOpen: boolean;
}) {
  return (
    <div
      className={`sp-tools ${plan.side ? 'rail' : ''}`}
      role="group"
      aria-label="Field tools"
      style={plan.side ? { gridTemplateRows: `repeat(${plan.rows}, ${CHIP}px)` } : undefined}
    >
      {direct.map((t) =>
        t.key === 'more' ? (
          <Tool
            key={t.key}
            ref={moreRef}
            icon={t.icon}
            label={t.label}
            title={t.title}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            on={moreOpen}
            iconOnly={plan.iconOnly}
            onClick={t.onClick}
          />
        ) : t.key === 'layers' ? (
          <Tool
            key={t.key}
            ref={layersRef}
            icon={t.icon}
            label={t.label}
            title={t.title}
            aria-haspopup="menu"
            aria-expanded={layersOpen}
            on={layersOpen}
            iconOnly={plan.iconOnly}
            onClick={t.onClick}
          />
        ) : (
          <Tool
            key={t.key}
            icon={t.icon}
            label={t.label}
            title={t.title}
            note={t.note}
            aria-label={t.ariaLabel}
            aria-pressed={t.key === 'edit' ? undefined : t.pressed}
            aria-expanded={t.key === 'edit' ? editOpen : undefined}
            on={!!t.pressed}
            iconOnly={plan.iconOnly}
            disabled={t.disabled}
            onClick={t.onClick}
          />
        ),
      )}
    </div>
  );
}
