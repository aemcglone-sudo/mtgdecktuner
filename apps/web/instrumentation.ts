/** Runs once when the server starts: start automatic testing's scheduler (Node runtime only). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startAutoTest } = await import("./lib/autotest");
    startAutoTest();
  }
}
