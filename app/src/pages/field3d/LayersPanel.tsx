// The 3D Field page's Layers panel (ROBOT3D-SPEC §3, the UI row "side panel with layers"; item 8 plan S14): one labeled
// checkbox per layer that has a builder (`field/3d/layers.ts`, in panel order; a reserved layer such as the expansion
// box is not listed until a later feature draws it). Each switch is a native checkbox, so Tab reaches it and Space
// toggles it, and screen readers read its label and state.
import type { Field3dPanelContext } from './panels';

export default function LayersPanel({ ctx }: { ctx: Field3dPanelContext }) {
  if (!ctx.layers.length) return <p className="hint">The layers appear once the 3D view starts.</p>;
  return (
    <fieldset className="f3-layers" data-f3-layers>
      <legend className="sp-sr-only">Show in the 3D view</legend>
      {ctx.layers.map((l) => (
        <label key={l.id} className="f3-layer">
          <input type="checkbox" checked={l.on} onChange={(e) => ctx.setLayer(l.id, e.currentTarget.checked)} data-f3-layer={l.id} />
          <span>{l.label}</span>
        </label>
      ))}
    </fieldset>
  );
}
