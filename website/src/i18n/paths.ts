export type Locale = "en" | "so";
export const isLocale = (value: string): value is Locale =>
  value === "en" || value === "so";
export function stripLocale(path: string) {
  return path.replace(/^\/(en|so)(?=\/|\?|#|$)/, "") || "/";
}
export function localePath(path: string, locale: Locale) {
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    /^\/(api|_next)(\/|$)/.test(path)
  )
    return path;
  const clean = stripLocale(path);
  return `/${locale}${clean === "/" ? "" : clean}`;
}
