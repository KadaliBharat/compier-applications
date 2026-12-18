import type { CSSProperties } from "react";

export function cssVariables(variables: Record<string, string>): CSSProperties {
  const style: CSSProperties = {};
  for (const [name, value] of Object.entries(variables)) {
    Object.defineProperty(style, name, { value, enumerable: true });
  }
  return style;
}
