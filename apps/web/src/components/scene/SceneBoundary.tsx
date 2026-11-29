"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * Catches errors from the 3D scene.
 *
 * The 3D view is a presentation aid, so a WebGL or DOM-portal failure must not
 * take the page down with it — and the message belongs on screen rather than
 * only in the browser console, where it is easy to miss and hard to report.
 *
 * It also offers the accessible view, which shows the same data without WebGL.
 */
interface Props {
  children: ReactNode;
  onFallback?: () => void;
}

interface State {
  error: Error | null;
  info: string | null;
}

export class SceneBoundary extends Component<Props, State> {
  state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the component trail: for a removeChild-style failure it names the
    // component whose DOM node went missing, which is the whole diagnosis.
    this.setState({ info: (info.componentStack ?? "").split("\n").slice(0, 6).join("\n") });
    console.error("[scene] render failed", error, info.componentStack);
  }

  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-xl rounded-card border border-line bg-surface p-4 shadow-card">
          <h2 className="text-[13px] font-semibold text-ink-900">
            The 3D view could not render
          </h2>
          <p className="mt-1 text-xs text-ink-600">
            Everything else is unaffected — the ledger, approvals, risk and Meko all run in the
            API, not here. The accessible view below shows the same data without WebGL.
          </p>

          <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-surface-subtle p-2.5 font-mono text-2xs leading-relaxed text-danger-700">
            {error.name}: {error.message}
            {info ? `\n${info}` : ""}
          </pre>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => this.props.onFallback?.()}
            >
              Switch to the accessible view
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => this.setState({ error: null, info: null })}
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }
}
