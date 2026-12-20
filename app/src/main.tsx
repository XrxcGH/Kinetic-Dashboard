import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import 'uplot/dist/uPlot.min.css';
// Order matters: fonts, then the shared component classes (theme.css), then the design tokens and base element
// look (brand.css).  Page and widget stylesheets are imported by their components and load after these.
import './styles/fonts.css';
import './styles/theme.css';
import './styles/brand.css';
// Before the app: it reads whether this install has run before (lib/groundworkNotice.ts).
import { showGroundworkNoticeOnce } from './lib/groundworkNotice';
import App from './App';
import { dismissBoot, holdBoot } from './lib/boot';

/** Fades out the startup screen (index.html #boot) once the shell has mounted. */
function BootDone() {
  useEffect(() => dismissBoot(), []);
  return null;
}

holdBoot();
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <BootDone />
  </React.StrictMode>,
);
void showGroundworkNoticeOnce();
