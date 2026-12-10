import { en, type Messages } from "./en";

export type { Messages };

// Adding a locale: create `src/i18n/<code>.ts` typed as `Messages`, register it below and, for a
// right-to-left language such as Arabic, set `dir: "rtl"`. Layout and CSS use logical properties.
export const locales = {
  en: { messages: en as Messages, dir: "ltr" as "ltr" | "rtl" },
} as const;
export type Locale = keyof typeof locales;
export const defaultLocale: Locale = "en";

export function getMessages(locale: Locale = defaultLocale): Messages {
  return locales[locale].messages;
}
export function getDirection(locale: Locale = defaultLocale): "ltr" | "rtl" {
  return locales[locale].dir;
}

export function format(
  template: string,
  values: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    String(values[key] ?? ""),
  );
}
