import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "build",
      "node_modules",
      ".react-router",
      ".wrangler",
      "**/.cloudflare",
      "worker-configuration.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["app/**/*.{ts,tsx}"],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: [
      "functions/**/*.ts",
      "workers/**/*.ts",
      "db/**/*.ts",
      "shared/**/*.ts",
      "tests/**/*.ts",
      "scripts/**/*.mjs",
      "*.config.ts",
    ],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.worker,
      },
    },
  },
  {
    // React Router route modules legitimately export meta/loader/action
    // alongside the component; shadcn primitives export their variant maps.
    files: ["app/routes/**/*.tsx", "app/components/ui/**/*.tsx"],
    rules: {
      "react-refresh/only-export-components": "off",
    },
  },
  {
    files: ["public/sw.js"],
    languageOptions: {
      globals: globals.serviceworker,
    },
  },
  prettier,
);
