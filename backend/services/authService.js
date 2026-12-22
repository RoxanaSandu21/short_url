import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import validator from "validator";
import AppError from "../errors/AppError.js";

function safeBody(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function createAuthService({ users, jwtSecret = process.env.JWT_SECRET || "test-only-secret-do-not-use-in-production" }) {
  function makeToken(user) {
    return jwt.sign({ userId: user._id.toString() }, jwtSecret, { expiresIn: "7d" });
  }

  function publicUser(user) {
    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role || "user"
    };
  }

  async function register(input) {
    const { name, email, password } = safeBody(input);
    if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 60) {
      throw new AppError(400, "Name must contain between 2 and 60 characters.");
    }
    if (typeof email !== "string" || !validator.isEmail(email.trim())) {
      throw new AppError(400, "Enter a valid email address.");
    }
    if (typeof password !== "string" || password.length < 8 || password.length > 72) {
      throw new AppError(400, "Password must contain between 8 and 72 characters.");
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (await users.existsByEmail(normalizedEmail)) {
      throw new AppError(409, "An account with this email already exists.");
    }

    const passwordHash = await bcrypt.hash(password, 12);
    try {
      // Public registration never grants administrator rights.
      const user = await users.create({
        name: name.trim(),
        email: normalizedEmail,
        passwordHash,
        role: "user"
      });
      return { token: makeToken(user), user: publicUser(user) };
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "An account with this email already exists.");
      }
      throw error;
    }
  }

  async function login(input) {
    const { email, password } = safeBody(input);
    if (typeof email !== "string" || !validator.isEmail(email.trim()) ||
        typeof password !== "string" || password.length === 0 || password.length > 72) {
      throw new AppError(400, "Enter a valid email address and password.");
    }

    const user = await users.findByEmail(email.trim().toLowerCase(), {
      includePasswordHash: true
    });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new AppError(401, "Incorrect email or password.");
    }

    return { token: makeToken(user), user: publicUser(user) };
  }

  async function getCurrentUser(userId) {
    const user = await users.findById(userId);
    if (!user) {
      throw new AppError(401, "Account not found. Please log in again.");
    }
    return { user: publicUser(user) };
  }

  async function getRole(userId) {
    const user = await users.findRoleById(userId);
    return user?.role || null;
  }

  function verifyToken(token) {
    return jwt.verify(token, jwtSecret).userId;
  }

  return { register, login, getCurrentUser, getRole, verifyToken };
}
