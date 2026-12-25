// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { StudioErrorBoundary } from './components/StudioErrorBoundary.js';
import './styles.css';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Missing #root element');
createRoot(rootEl).render(
  <React.StrictMode>
    <StudioErrorBoundary>
      <App />
    </StudioErrorBoundary>
  </React.StrictMode>,
);
