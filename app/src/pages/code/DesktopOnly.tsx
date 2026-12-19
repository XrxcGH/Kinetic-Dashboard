// The browser build's placeholder for the desktop-only pages (Code & Deploy, Code Editor, and Help): one centered
// panel that says why the page needs the desktop app and links to the download.
import type { ReactNode } from 'react';
import { openExternal } from '../../lib/ipc';
import { notify } from '../../components/toast';
import { Icon, type IconName } from '../../components/icons';
import { EmptyState } from '../../components/pageKit';
import { RELEASES_URL } from '@shared/names';
import './code.css';

/** The guides Help shows, as they read on GitHub. */
export const DOCS_URL = 'https://github.com/XrxcGH/Kinetic-Dashboard/tree/main/docs';

const open = (url: string) => openExternal(url, (e) => notify(String(e), 'err'));

export function DesktopOnly({ icon = 'desktop', title, children, docsLink }: { icon?: IconName; title: string; children: ReactNode; docsLink?: boolean }) {
  return (
    <div className="panel cd-desktop-only">
      <EmptyState
        icon={icon}
        title={title}
        actions={
          <>
            <button type="button" className="btn primary" onClick={() => open(RELEASES_URL)}>
              <Icon name="download" size={15} /> Get the desktop app
            </button>
            {docsLink && (
              <button type="button" className="btn" onClick={() => open(DOCS_URL)}>
                <Icon name="external" size={15} /> Docs on GitHub
              </button>
            )}
          </>
        }
      >
        {children}
      </EmptyState>
    </div>
  );
}
