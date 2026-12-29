import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      BOT_TOKEN: "test-token",
      // Keeps the tests away from the real ./data/.
      DATA_PATH: mkdtempSync(join(tmpdir(), "udbot-test-")),
    },
  },
});
