// The canvas and panel components are written in parallel with the shell (AUTO-DESIGN.md 6.5).  The shell loads them
// through Vite's glob import (lazy, behind an error boundary), so the shell compiles (tsc) and runs whether or not
// those files exist or load yet; a calm placeholder shows in their place until they do.  Once canvas/FieldEditor.tsx,
// panels/Inspector.tsx, and panels/ProjectSettingsDialog.tsx are final, these can become plain imports.
import { Component, Suspense, lazy, type ComponentType, type ReactNode } from 'react';
import type { ProjectTab } from './store';

export interface FieldEditorProps {
  className?: string;
}
export interface ProjectSettingsDialogProps {
  open: boolean;
  tab: ProjectTab;
  onTab(t: ProjectTab): void;
  onClose(): void;
}

type Loader = () => Promise<Record<string, unknown>>;
const canvasMods = import.meta.glob('./canvas/FieldEditor.tsx') as Record<string, Loader>;
const inspectorMods = import.meta.glob('./panels/Inspector.tsx') as Record<string, Loader>;
const dialogMods = import.meta.glob('./panels/ProjectSettingsDialog.tsx') as Record<string, Loader>;

function lazySlot<P>(mods: Record<string, Loader>, name: string): ComponentType<P> | null {
  const load = Object.values(mods)[0];
  if (!load) return null;
  return lazy(async () => {
    const m = await load();
    const c = m[name] ?? m.default;
    if (typeof c !== 'function' && (typeof c !== 'object' || c === null)) throw new Error(`${name} is not exported`);
    return { default: c as ComponentType<P> };
  }) as unknown as ComponentType<P>;
}

const FieldEditorLazy = lazySlot<FieldEditorProps>(canvasMods, 'FieldEditor');
const InspectorLazy = lazySlot<Record<string, never>>(inspectorMods, 'Inspector');
const ProjectSettingsDialogLazy = lazySlot<ProjectSettingsDialogProps>(dialogMods, 'ProjectSettingsDialog');

class SlotBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error('[Auto Builder] a panel failed to load', e);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Renders a parallel-built component, or the fallback while it loads / when it is missing or fails. */
function Slot<P extends object>({ C, props, fallback, loading }: { C: ComponentType<P> | null; props: P; fallback: ReactNode; loading?: ReactNode }) {
  if (!C) return <>{fallback}</>;
  return (
    <SlotBoundary fallback={fallback}>
      <Suspense fallback={loading ?? null}>
        <C {...props} />
      </Suspense>
    </SlotBoundary>
  );
}

export function FieldEditorSlot({ fallback, ...props }: FieldEditorProps & { fallback: ReactNode }) {
  return <Slot C={FieldEditorLazy} props={props} fallback={fallback} />;
}
export function InspectorSlot({ fallback }: { fallback: ReactNode }) {
  return <Slot C={InspectorLazy} props={{} as Record<string, never>} fallback={fallback} />;
}
export function ProjectSettingsDialogSlot(props: ProjectSettingsDialogProps) {
  return <Slot C={ProjectSettingsDialogLazy} props={props} fallback={null} />;
}
