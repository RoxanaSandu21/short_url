export function createSystemController() {
  return {
    health: (_req, res) => res.json({ status: "ok" })
  };
}
