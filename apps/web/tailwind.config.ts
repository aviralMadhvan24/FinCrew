import type { Config } from "tailwindcss";

/**
 * Colours are semantic tokens defined as RGB channels in globals.css, so the
 * same class works in both themes and `bg-surface/80` style opacity modifiers
 * keep working. Nothing here is a literal colour except pure white and black,
 * which belong to the always-dark 3D stage.
 */
const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ["./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        canvas: token("canvas"),
        surface: {
          DEFAULT: token("surface"),
          subtle: token("surface-subtle"),
          muted: token("surface-muted"),
          inverse: token("surface-inverse"),
        },
        line: {
          DEFAULT: token("line"),
          strong: token("line-strong"),
        },
        /** Scrim behind modals and drawers — dark in light mode, black in dark. */
        overlay: token("overlay"),
        ink: {
          900: token("ink-900"),
          700: token("ink-700"),
          600: token("ink-600"),
          500: token("ink-500"),
          400: token("ink-400"),
          300: token("ink-300"),
        },
        brand: {
          50: token("brand-50"),
          100: token("brand-100"),
          200: token("brand-200"),
          500: token("brand-500"),
          600: token("brand-600"),
          700: token("brand-700"),
          800: token("brand-800"),
        },
        success: {
          50: token("success-50"),
          200: token("success-200"),
          600: token("success-600"),
          700: token("success-700"),
        },
        warning: {
          50: token("warning-50"),
          200: token("warning-200"),
          600: token("warning-600"),
          700: token("warning-700"),
        },
        danger: {
          50: token("danger-50"),
          200: token("danger-200"),
          600: token("danger-600"),
          700: token("danger-700"),
        },
        info: {
          50: token("info-50"),
          200: token("info-200"),
          600: token("info-600"),
          700: token("info-700"),
        },
        accent: {
          50: token("accent-50"),
          200: token("accent-200"),
          600: token("accent-600"),
          700: token("accent-700"),
        },
      },
      fontFamily: {
        sans: [
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Inter",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem" }],
      },
      boxShadow: {
        card: "var(--shadow-card)",
        raised: "var(--shadow-raised)",
        pop: "var(--shadow-pop)",
      },
      borderRadius: {
        card: "0.625rem",
      },
    },
  },
  plugins: [],
} satisfies Config;
