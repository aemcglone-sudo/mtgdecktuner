/** Runs once when the server starts: start automatic testing's scheduler and compile the game bridge (Node runtime only). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startAutoTest } = await import("./lib/autotest");
    startAutoTest();
    // Compile the game bridge now (after an update it changed), so the first game doesn't wait for it.
    const { warmBridge } = await import("./lib/table");
    setTimeout(warmBridge, 5000);
  }
}
