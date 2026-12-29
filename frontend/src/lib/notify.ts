export async function notifyDesktop(
  title: string,
  body: string,
  opts?: { onlyWhenUnfocused?: boolean }
): Promise<void> {
  const onlyBg = opts?.onlyWhenUnfocused ?? true;
  if (
    onlyBg &&
    typeof document !== "undefined" &&
    document.hasFocus() &&
    document.visibilityState === "visible"
  ) {
    return;
  }
  if (typeof window === "undefined" || !("Notification" in window)) return;
  try {
    if (Notification.permission === "granted") {
      new Notification(title, { body });
    } else if (Notification.permission !== "denied") {
      const res = await Notification.requestPermission();
      if (res === "granted") new Notification(title, { body });
    }
  } catch {
    // Ignore unsupported browser notification contexts
  }
}
