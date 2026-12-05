// Code Editor: edit the project's code inside Kinetic (Java, Gradle, Markdown, JSON, XML, and images), so Android
// Studio is not needed.  The editor itself loads on first visit (CodeMirror is large).  Desktop app only: it reads and
// writes the project folder chosen on Code & Deploy.
import { lazy, Suspense } from 'react';
import { isElectron } from '../lib/ipc';
import { PRODUCT } from '@shared/names';
import { EmptyState } from '../components/pageKit';

/** The page is full-bleed (App.tsx FILL_PAGES), so the fallbacks pad themselves. */
const PAD = { height: '100%', overflow: 'auto', padding: 'var(--page-pad)' } as const;

const EditorWorkbench = lazy(() => import('./editor/EditorWorkbench'));

export default function EditorPage() {
  if (!isElectron) {
    return (
      <div className="fade-in" style={PAD}>
        <header className="page-header">
          <h1>Code Editor</h1>
          <span className="page-sub">Edit, check, and build your robot code</span>
        </header>
        <div className="panel">
          <EmptyState icon="desktop" title="Desktop app only">
            The editor reads and writes your project folder, so it needs the {PRODUCT} desktop app.
          </EmptyState>
        </div>
      </div>
    );
  }
  return (
    <Suspense
      fallback={
        <div className="page-loading" role="status" style={PAD}>
          <span className="spinner" aria-hidden /> Loading the editor…
        </div>
      }
    >
      <EditorWorkbench />
    </Suspense>
  );
}
