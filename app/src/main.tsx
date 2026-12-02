import React from 'react';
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

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
