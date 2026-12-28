import { defineConfig } from "vitest/config";
import base from "./vitest.config";

export default defineConfig({
  resolve: base.resolve,
  test: { include: ["scripts/verify-manufacturing.test.ts"], testTimeout: 180_000 },
});
