import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SuperEditor } from './building/SuperEditor';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SuperEditor />
  </StrictMode>,
);
