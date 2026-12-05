import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './panel.css'; // Tailwind is scoped to the panel entry only
import { App } from './App';

const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><App /></StrictMode>);
