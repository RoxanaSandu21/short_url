export function createAuthController({ authService }) {
  return {
    register: async (req, res) => {
      const result = await authService.register(req.body);
      return res.status(201).json(result);
    },

    login: async (req, res) => {
      const result = await authService.login(req.body);
      return res.json(result);
    },

    me: async (req, res) => {
      const result = await authService.getCurrentUser(req.userId);
      return res.json(result);
    }
  };
}
