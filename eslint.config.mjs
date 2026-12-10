import next from "eslint-config-next";

const config = [
  ...next,
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "e2e/.work/**",
      "next-env.d.ts",
      // the extracted tiwizi-server snapshot used only by the acceptance tests, and vendored artifacts
      ".server/**",
      "vendor/**",
    ],
  },
];

export default config;
