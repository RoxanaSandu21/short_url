import { User } from "../models/index.js";

export const userRepository = {
  findById(id) {
    return User.findById(id);
  },

  findRoleById(id) {
    return User.findById(id).select("role");
  },

  findByEmail(email, { includePasswordHash = false } = {}) {
    const query = User.findOne({ email });
    return includePasswordHash ? query.select("+passwordHash") : query;
  },

  existsByEmail(email) {
    return User.exists({ email });
  },

  create(userData) {
    return User.create(userData);
  },

  count() {
    return User.countDocuments();
  },

  async configureAdministrator(email) {
    if (!email) return;
    await User.updateMany(
      { role: "admin", email: { $ne: email } },
      { $set: { role: "user" } }
    );
    await User.updateOne({ email }, { $set: { role: "admin" } });
  },

  syncIndexes() {
    return User.syncIndexes();
  }
};
