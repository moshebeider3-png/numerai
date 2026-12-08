import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './SimpleStudio.js';
import './style.css';
import './simple.css';
import { RecoveryBoundary } from './RecoveryBoundary.js';

createRoot(document.getElementById('root')!).render(<React.StrictMode><RecoveryBoundary><App /></RecoveryBoundary></React.StrictMode>);
