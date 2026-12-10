import { QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { getAccessToken } from './api/auth';
import { reportError, startErrorReporting } from './api/errorReporter';
import { queryClient } from './api/queryClient';
import App from './App';
import { ErrorBoundary } from './components';
import './index.scss';

// Hosting also serves the app file at `/index.html`. Show the homepage route
// `/` instead, keeping the query and hash.
if (window.location.pathname === '/index.html') {
  const { search, hash } = window.location;
  window.history.replaceState(window.history.state, '', `/${search}${hash}`);
}

startErrorReporting({ getToken: getAccessToken });

// Setting these replaces React's own console logging, so each logs first.
ReactDOM.createRoot(document.getElementById('root')!, {
  onUncaughtError: (error, info) => {
    console.error('Uncaught render error:', error);
    reportError(error, 'react-uncaught', { componentStack: info.componentStack ?? undefined });
  },
  onCaughtError: (error, info) => {
    console.error('Render error shown by an error boundary:', error);
    reportError(error, 'react-caught', { componentStack: info.componentStack ?? undefined });
  },
  onRecoverableError: (error, info) => {
    console.warn('React recovered from an error:', error);
    reportError(error, 'react-recoverable', { componentStack: info.componentStack ?? undefined });
  },
}).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
