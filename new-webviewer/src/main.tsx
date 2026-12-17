import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/app.css';

// viewer.html?building=ID walks through a building made in the Super Editor
const BuildingVisitor = lazy(() => import('./building/BuildingVisitor'));
const inBuilding = new URLSearchParams(location.search).has('building');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {inBuilding ? <Suspense><BuildingVisitor /></Suspense> : <App />}
  </StrictMode>,
);
