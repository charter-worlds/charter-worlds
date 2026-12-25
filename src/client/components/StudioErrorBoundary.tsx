// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/StudioErrorBoundary.tsx
// Top-level React ErrorBoundary preventing malformed project data or panel crashes from blanking the Studio.

import React from 'react';

interface StudioErrorBoundaryProps {
  children: React.ReactNode;
}

interface StudioErrorBoundaryState {
  error: Error | null;
}

export class StudioErrorBoundary extends React.Component<
  StudioErrorBoundaryProps,
  StudioErrorBoundaryState
> {
  override state: StudioErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): StudioErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // Surface crash details to devtools while rendering the recovery UI.
    console.error('Charter Worlds Studio render error:', error, info.componentStack);
  }

  private readonly handleReset = (): void => {
    this.setState({ error: null });
  };

  private readonly handleReload = (): void => {
    window.location.reload();
  };

  override render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <main style={{ padding: 32, maxWidth: 680 }}>
        <h1>Charter Worlds Studio encountered a rendering error</h1>
        <p role="alert" style={{ color: 'var(--danger)', marginBottom: 12 }}>
          {this.state.error.message || 'An unexpected UI error occurred.'}
        </p>
        <p style={{ color: 'var(--text-secondary)', marginBottom: 16 }}>
          Your saved project files on disk are unaffected. You can retry rendering or reload the
          Studio window.
        </p>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="primary" onClick={this.handleReset}>
            Try Again
          </button>
          <button type="button" onClick={this.handleReload}>
            Reload Studio
          </button>
        </div>
      </main>
    );
  }
}
