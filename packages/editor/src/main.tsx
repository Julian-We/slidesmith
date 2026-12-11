import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { initAppearance } from './ui/appearance';
import { installTooltips } from './ui/tooltip';

// Before the first render, so a forced dark editor doesn't flash light.
initAppearance();
installTooltips();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
