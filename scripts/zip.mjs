import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const OUT_ZIP = path.join(ROOT, "twiggy-genie-mcp.zip");
const EXCLUDE_DIRS = new Set(["node_modules", ".git", "dist", "coverage", ".turbo"]);
const EXCLUDE_FILES = new Set(["twiggy-genie-mcp.zip", ".env"]);

const isExcluded = (name) =>
  EXCLUDE_DIRS.has(name) ||
  EXCLUDE_FILES.has(name) ||
  (/^.env./i.test(name) && name !== ".env.example");

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "twiggy-zip-"));
const stageRoot = path.join(stage, "twiggy-genie-mcp");
fs.mkdirSync(stageRoot, { recursive: true });

function copyFiltered(src, dest) {
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (isExcluded(ent.name)) continue;
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyFiltered(s, d);
    } else if (ent.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

try {
  copyFiltered(ROOT, stageRoot);
  if (fs.existsSync(OUT_ZIP)) fs.unlinkSync(OUT_ZIP);

  if (process.platform === "win32") {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Compress-Archive -Path '${stageRoot}' -DestinationPath '${OUT_ZIP}' -Force`,
      ],
      { stdio: "inherit" }
    );
  } else {
    execFileSync("zip", ["-rq", OUT_ZIP, "twiggy-genie-mcp"], { cwd: stage, stdio: "inherit" });
  }

  const sizeKb = (fs.statSync(OUT_ZIP).size / 1024).toFixed(1);
  console.log(`Created ${OUT_ZIP} (${sizeKb} KB)`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
