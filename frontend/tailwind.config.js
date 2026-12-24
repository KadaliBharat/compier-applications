/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', "Inter", "ui-sans-serif", "system-ui", "-apple-system", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "SFMono-Regular", "monospace"],
      },
      colors: {
        background: "rgb(var(--c-background) / <alpha-value>)",
        nav: "rgb(var(--c-nav) / <alpha-value>)",
        foreground: "rgb(var(--c-foreground) / <alpha-value>)",
        card: {
          DEFAULT: "rgb(var(--c-card) / <alpha-value>)",
          foreground: "rgb(var(--c-card-foreground) / <alpha-value>)",
        },
        popover: {
          DEFAULT: "rgb(var(--c-popover) / <alpha-value>)",
          foreground: "rgb(var(--c-popover-foreground) / <alpha-value>)",
        },
        primary: {
          DEFAULT: "rgb(var(--c-primary) / <alpha-value>)",
          hover: "rgb(var(--c-primary-hover) / <alpha-value>)",
          foreground: "rgb(var(--c-primary-foreground) / <alpha-value>)",
        },
        secondary: {
          DEFAULT: "rgb(var(--c-secondary) / <alpha-value>)",
          foreground: "rgb(var(--c-secondary-foreground) / <alpha-value>)",
        },
        muted: {
          DEFAULT: "rgb(var(--c-muted) / <alpha-value>)",
          foreground: "rgb(var(--c-muted-foreground) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "rgb(var(--c-accent) / <alpha-value>)",
          foreground: "rgb(var(--c-accent-foreground) / <alpha-value>)",
        },
        destructive: {
          DEFAULT: "rgb(var(--c-destructive) / <alpha-value>)",
          foreground: "rgb(var(--c-destructive-foreground) / <alpha-value>)",
        },
        border: "rgb(var(--c-border) / <alpha-value>)",
        input: "rgb(var(--c-input) / <alpha-value>)",
        ring: "rgb(var(--c-ring) / <alpha-value>)",
        success: {
          DEFAULT: "rgb(var(--c-success) / <alpha-value>)",
          foreground: "rgb(var(--c-success-foreground) / <alpha-value>)",
        },
        warning: {
          DEFAULT: "rgb(var(--c-warning) / <alpha-value>)",
          foreground: "rgb(var(--c-warning-foreground) / <alpha-value>)",
        },
        info: {
          DEFAULT: "rgb(var(--c-info) / <alpha-value>)",
          foreground: "rgb(var(--c-info-foreground) / <alpha-value>)",
        },
        editor: {
          DEFAULT: "rgb(var(--c-editor) / <alpha-value>)",
          foreground: "rgb(var(--c-editor-foreground) / <alpha-value>)",
        },
        panel: {
          DEFAULT: "rgb(var(--c-panel) / <alpha-value>)",
          foreground: "rgb(var(--c-panel-foreground) / <alpha-value>)",
        },
        obsidian: {
          950: "#07090e",
          900: "#0b0e15",
          850: "#0f131d",
          800: "#141a26",
          750: "#1a2130",
        },
      },
      boxShadow: {
        glow: "var(--shadow-glow-val)",
        "emerald-glow": "var(--shadow-emerald-glow-val)",
      },
      keyframes: {
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "scale-in": {
          "0%": { opacity: "0", transform: "translateY(6px) scale(0.985)" },
          "100%": { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "slide-up": {
          "0%": { opacity: "0", transform: "translate(-50%, 8px)" },
          "100%": { opacity: "1", transform: "translate(-50%, 0)" },
        },
      },
      animation: {
        "fade-in": "fade-in 160ms ease-out",
        "scale-in": "scale-in 180ms ease-out",
        "slide-up": "slide-up 200ms ease-out",
      },
    },
  },
  plugins: [],
};
