import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Runs before each test file: a database of its own, away from the real ./data/.
process.env.DATA_PATH = mkdtempSync(join(tmpdir(), "udbot-test-"));
