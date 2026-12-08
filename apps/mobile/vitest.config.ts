import { defineConfig } from "vitest/config";

// Pure view-model tests only (src/model): no React Native runtime here.
export default defineConfig({
	test: { environment: "node", include: ["test/**/*.test.ts"] },
});
