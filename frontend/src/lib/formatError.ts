/** Maps technical JS / Tauri IPC / OS errors into plain, actionable Spanish messages. */
export function formatUiError(err: unknown, fallback = "No se pudo completar la operación."): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
      ? err
      : String(err ?? "");
  const clean = raw.replace(/^Error:\s*/i, "").trim();
  if (!clean) return fallback;

  const lower = clean.toLowerCase();
  if (lower.includes("__tauri_internals__") || lower.includes("reading 'invoke'") || lower.includes("undefined (reading 'metadata')")) {
    return "Esta acción requiere ejecutar Dory en su ventana nativa de Windows.";
  }
  if (lower.includes("access is denied") || lower.includes("acceso denegado") || lower.includes("os error 5") || lower.includes("elevation")) {
    return "Se requieren privilegios de Administrador. Elévala desde Ajustes e inténtalo de nuevo.";
  }
  if (lower.includes("not found") || lower.includes("os error 2") || lower.includes("no such file")) {
    return "No se encontró el archivo o herramienta necesaria en el equipo.";
  }
  if (lower.includes("ffmpeg")) {
    return "No se pudo procesar el video. Comprueba que el archivo sea válido y no esté abierto en otro programa.";
  }
  if (clean.length > 160) return `${clean.slice(0, 157)}…`;
  return clean;
}
