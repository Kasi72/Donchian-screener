import nextVitals from "eslint-config-next/core-web-vitals";

const config = [...nextVitals, { ignores: [".next-e2e/**", "**/*.d.mts"] }];

export default config;
