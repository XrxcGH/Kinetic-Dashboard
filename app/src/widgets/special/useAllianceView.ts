// A dashboard Field card follows the match-wide alliance (robot/alliance.ts): the field turns to that alliance's driver
// side unless the card is pinned to a fixed view (its settings' View, or a rotate or mirror from its tools, which pins
// the view it turns to).  The rules are pure in fieldConfig.ts (fieldViewMode, withAllianceView, pinViewPatch).
import { useCallback, useMemo } from 'react';
import { useMatchAlliance } from '../../robot/alliance';
import { pinViewPatch, withAllianceView, type FieldConfig } from './fieldConfig';

/** The card's config as shown (the alliance's view while it follows) and a setConfig that pins a turned view. */
export function useAllianceView(config: FieldConfig, setConfig: (p: Partial<FieldConfig>) => void): [FieldConfig, (p: Partial<FieldConfig>) => void] {
  const alliance = useMatchAlliance();
  // memoized: a new object every render would rebuild everything the field view derives from its config
  const shown = useMemo(() => withAllianceView(config, alliance), [config, alliance]);
  const set = useCallback((p: Partial<FieldConfig>) => setConfig(pinViewPatch(config, shown, p)), [config, shown, setConfig]);
  return [shown, set];
}
