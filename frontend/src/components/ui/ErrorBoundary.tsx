import { Component, type ReactNode } from "react";
import { AlertTriangle, Copy, Download, RotateCcw } from "lucide-react";
import { downloadProjectJson } from "../../lib/api";
import { hasAutosavedDraft, loadAutosavedProject } from "../../lib/studioPersistence";

interface ErrorBoundaryProps {
  scope?: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  copied: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error, copied: false };
  }

  private handleReset = () => {
    this.setState({ error: null, copied: false });
  };

  private handleCopyDiag = async () => {
    const err = this.state.error;
    const text = [
      `Ámbito: ${this.props.scope ?? "Dory"}`,
      `Error: ${err?.message ?? "Error desconocido"}`,
      err?.stack ? `\nStack:\n${err.stack.slice(0, 1200)}` : "",
      `Navegador: ${navigator.userAgent}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  private handleDownloadDraft = () => {
    try {
      const proj = loadAutosavedProject();
      downloadProjectJson(JSON.stringify(proj, null, 2), proj.name || "Respaldo_Dory");
    } catch {
      // Ignore
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    const scope = this.props.scope ?? "Dory";
    const hasDraft = hasAutosavedDraft();
    return (
      <div
        role="alert"
        className="h-full w-full min-h-[240px] flex flex-col items-center justify-center p-6 bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      >
        <div className="w-full max-w-[480px] aura-card p-6 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-[9px] flex items-center justify-center bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
              <AlertTriangle className="w-4.5 h-4.5" strokeWidth={1.85} />
            </span>
            <div>
              <h1 className="text-[15px] font-semibold tracking-[-0.015em]">
                Error inesperado en {scope}
              </h1>
              <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                La interfaz se detuvo para evitar pérdida de estado.
              </p>
            </div>
          </div>
          <pre className="select-text font-mono text-[11.5px] leading-relaxed p-3 rounded-[8px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] overflow-auto max-h-[160px] whitespace-pre-wrap break-words">
            {this.state.error.message || "Error desconocido"}
          </pre>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => void this.handleCopyDiag()}
              className="aura-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              {this.state.copied ? "Copiado" : "Copiar diagnóstico"}
            </button>
            {hasDraft && (
              <button
                type="button"
                onClick={this.handleDownloadDraft}
                className="aura-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar borrador
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="aura-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
            >
              Recargar
            </button>
            <button
              type="button"
              onClick={this.handleReset}
              className="aura-btn-primary px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reintentar
            </button>
          </div>
        </div>
      </div>
    );
  }
}
