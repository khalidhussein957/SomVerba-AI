const key = "somverba:landing-draft:v1";
export function readLandingDraft(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(key)?.slice(0, 4000) ?? "";
  } catch {
    return "";
  }
}
export function saveLandingDraft(value: string): boolean {
  try {
    window.sessionStorage.setItem(key, value.slice(0, 4000));
    return true;
  } catch {
    return false;
  }
}
export function clearLandingDraft() {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    /* Keep the draft if storage becomes unavailable. */
  }
}
