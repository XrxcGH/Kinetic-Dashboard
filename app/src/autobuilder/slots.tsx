// The shell loads the canvas and panel components lazily (each in its own chunk), behind an error boundary: a calm
// placeholder shows in their place while they load and when one fails to load.
import { Component, Suspense, lazy, type ComponentType, type ReactNode } from 'react';
import type { FieldEditorProps } from './canvas/FieldEditor';
import type { ProjectSettingsDialogProps } from './panels/ProjectSettingsDialog';

const FieldEditorLazy = lazy(() => import('./canvas/FieldEditor').then((m) => ({ default: m.FieldEditor })));
const InspectorLazy = lazy(() => import('./panels/Inspector').then((m) => ({ default: m.Inspector })));
const ProjectSettingsDialogLazy = lazy(() => import('./panels/ProjectSettingsDialog').then((m) => ({ default: m.ProjectSettingsDialog })));
const ImportHostLazy = lazy(() => import('./panels/ImportDialog').then((m) => ({ default: m.ImportHost })));
const ExportHostLazy = lazy(() => import('./panels/ImportDialog').then((m) => ({ default: m.ExportHost })));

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

/** Renders a lazily loaded component, or the fallback when it fails (`loading` while it loads). */
function Slot<P extends object>({ C, props, fallback, loading }: { C: ComponentType<P>; props: P; fallback: ReactNode; loading?: ReactNode }) {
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
  return <Slot C={InspectorLazy} props={{}} fallback={fallback} />;
}
export function ProjectSettingsDialogSlot(props: ProjectSettingsDialogProps) {
  return <Slot C={ProjectSettingsDialogLazy} props={props} fallback={null} />;
}
/** The PathPlanner import dialog (files/importFiles.ts useImportRequest); mount it only while an import waits. */
export function ImportDialogSlot() {
  return <Slot C={ImportHostLazy} props={{}} fallback={null} />;
}
/** The "Export for PathPlanner" dialog (files/exportFiles.ts useExportRequest); mount it only while it is open. */
export function ExportDialogSlot() {
  return <Slot C={ExportHostLazy} props={{}} fallback={null} />;
}
