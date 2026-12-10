import React from 'react';
import Button from '../ui/Button';
import './ErrorBoundary.scss';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** A new value clears the error, such as the page path after navigation. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  failed: boolean;
  resetKey: unknown;
}

function reloadPage(): void {
  window.location.reload();
}

/**
 * Shows a short message with Try again and Reload in place of children that
 * threw while rendering. The React root's `onCaughtError` reports the error,
 * so this does not. Clearing on `resetKey` keeps the children mounted, unlike
 * a changing `key`, so pages do not remount on every navigation.
 */
class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private readonly retry = () => {
    this.setState({ failed: false });
  };

  state: ErrorBoundaryState = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    if (Object.is(props.resetKey, state.resetKey)) return null;
    return { failed: false, resetKey: props.resetKey };
  }

  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page error-boundary" role="alert">
        <h2>Something went wrong</h2>
        <p>This part of the app hit an error. Try again, or reload the page.</p>
        <div className="error-boundary__actions">
          <Button onClick={this.retry}>Try again</Button>
          <Button variant="secondary" onClick={reloadPage}>Reload</Button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
