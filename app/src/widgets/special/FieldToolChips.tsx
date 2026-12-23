// The field's tool chips: a bar over the field or a rail beside it (fieldToolbar.ts splitTools plans which).
import type { CSSProperties, RefObject } from 'react';
import { Tool } from '../../components/panelKit';
import type { splitTools } from './fieldToolbar';

export function FieldToolChips({ direct, plan, moreRef, moreOpen, layersRef, layersOpen, chipSize }: Pick<ReturnType<typeof splitTools>, 'direct' | 'plan'> & {
  /** The "Tools" (or "More tools") and "Overlays" chips, which open menus. */
  moreRef: RefObject<HTMLButtonElement>;
  moreOpen: boolean;
  layersRef: RefObject<HTMLButtonElement>;
  layersOpen: boolean;
  /** The size of a chip (fieldToolbar.ts chipPx). */
  chipSize: number;
}) {
  return (
    <div
      className={`sp-tools ${plan.side ? 'rail' : ''}`}
      role="group"
      aria-label="Field tools"
      style={{ '--chip': `${chipSize}px`, ...(plan.side ? { gridTemplateRows: `repeat(${plan.rows}, ${chipSize}px)` } : null) } as CSSProperties}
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
            aria-pressed={t.pressed}
            on={!!t.pressed}
            iconOnly={plan.iconOnly}
            disabled={t.disabled}
            onClick={() => {
              t.onClick();
              // Beside the Tools button only the active tool shows, and it goes away when it stops: keep the focus.
              if (direct[0].key === 'more') moreRef.current?.focus();
            }}
          />
        ),
      )}
    </div>
  );
}
