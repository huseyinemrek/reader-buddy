// React entry point: loads styles, applies saved reading settings, and mounts <App />.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { apply } from '../../reader-core/settings.js';
import './styles/app.css';
import { App } from './App.jsx';

apply();

createRoot(document.getElementById('root')).render(
    <StrictMode>
        <App />
    </StrictMode>
);
