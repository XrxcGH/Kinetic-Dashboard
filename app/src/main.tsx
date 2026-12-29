// First: it puts back what a storage that could not be read has lost.
import './lib/storageCopyStart';
// Second: it checks whether Kinetic has ever run in this profile, before anything below saves a setting.
import './lib/firstRun';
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
import App from './App';
// After App, so it follows every page and widget stylesheet App loads.  It only applies in Windows high contrast.
import './styles/forcedColors.css';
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
