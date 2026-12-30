import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The bridge's ordering of simultaneous triggers (forge-bridge/src/ct/bridge/Ordering.java) is plain Java with no
// Forge in it: compile it with its checks and run them. Skipped where there is no Java compiler.
const bridge = resolve(__dirname, "..", "forge-bridge");
const javac = process.env.FORGE_JAVA?.endsWith("java") && process.env.FORGE_JAVA.includes("/") ? process.env.FORGE_JAVA.replace(/java$/, "javac") : "javac";
const java = javac.replace(/javac$/, "java");
const hasJavac = !spawnSync(javac, ["-version"]).error;

describe.skipIf(!hasJavac)("bridge: ordering simultaneous triggers", () => {
  it("keeps every trigger when Forge offers a remembered order (the second time the same triggers come up)", () => {
    const out = mkdtempSync(join(tmpdir(), "ct-ordering-"));
    const c = spawnSync(javac, ["-encoding", "UTF-8", "-d", out, join(bridge, "src", "ct", "bridge", "Ordering.java"), join(bridge, "test", "ct", "bridge", "OrderingTest.java")], { encoding: "utf8" });
    expect(c.status, c.stderr).toBe(0);
    const r = spawnSync(java, ["-ea", "-cp", out, "ct.bridge.OrderingTest"], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("ok");
  });
});
