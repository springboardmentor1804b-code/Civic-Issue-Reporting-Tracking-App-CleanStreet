// backend/server.js
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import User from "./models/User.js";
import issueRoutes from './routes/issues.js';
import verifyToken from './middleware/auth.js';
import adminLogsRoutes from './routes/logs.js';
import { createAdminLog } from './utils/createAdminLog.js';
import adminReportRoutes from './routes/adminReports.js';



dotenv.config();
const app = express();

/**
 * CORS - allow explicit frontends (comma separated in env)
 * Default supports common Vite ports for dev: 5173 & 5174
 */
const FRONTEND_ORIGIN = (process.env.FRONTEND_ORIGIN || "http://localhost:5173,http://localhost:5174")
  .split(",")
  .map(s => s.trim())
  .filter(Boolean);

app.use(cors({
  origin: function (origin, callback) {
    // allow requests from tools (no origin) like curl/postman
    if (!origin) return callback(null, true);
    if (FRONTEND_ORIGIN.indexOf(origin) !== -1) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));

// parse JSON (limit keeps requests reasonable)
app.use(express.json({ limit: "5mb" }));

const PORT = process.env.PORT || 4000;
const MONGO_URI = process.env.MONGO_URI;
const JWT_SECRET = process.env.JWT_SECRET;

if (!MONGO_URI || !JWT_SECRET || JWT_SECRET.length < 32) {
  console.error("Set MONGO_URI and a JWT_SECRET of at least 32 characters.");
  process.exit(1);
}

app.get("/health", (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "unavailable" });
});

/**
 * POST /api/auth/register
 */
app.post("/api/auth/register", async (req, res) => {
  try {
    const { name, username, email, phone, password, role = "User", location = "" } = req.body || {};

    if (role !== "User") {
      return res.status(403).json({ message: "An administrator must assign elevated roles." });
    }
    if (!name || !username || !email || !password) {
      return res.status(400).json({ message: "Missing required fields" });
    }
    if (typeof password !== "string" || password.length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 characters" });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const cleanUsername = String(username).toLowerCase().trim();

    if (await User.findOne({ email: cleanEmail })) {
      return res.status(409).json({ message: "Email already registered" });
    }
    if (await User.findOne({ username: cleanUsername })) {
      return res.status(409).json({ message: "Username already taken" });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const user = new User({
      name: String(name).trim(),
      username: cleanUsername,
      email: cleanEmail,
      phone: phone ? String(phone).trim() : "",
      passwordHash,
      role: "User",
      location: location ? String(location).trim() : ""
    });

    await user.save();
    await createAdminLog({
      userId: user._id,
      message: `New user "${user.username}" registered with role "${user.role}"`,
    });

    const token = jwt.sign({ sub: user._id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: "6h" });

    return res.status(201).json({
      message: "User created",
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        username: user.username,
        role: user.role,
        location: user.location
      }
    });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: "Email or username already registered" });
    console.error("Register error", err);
    return res.status(500).json({ message: "Server error" });
  }
});

/**
 * POST /api/auth/login
 * Accepts: { identifier, password, role }
 * identifier = email OR username
 * If provided role does not match stored user.role => 403
 */
app.post("/api/auth/login", async (req, res) => {
  try {
    const { identifier, password, role } = req.body || {};
    if (!identifier || !password) return res.status(400).json({ message: "Missing identifier or password" });

    const id = String(identifier).trim();
    const query = id.includes("@") ? { email: id.toLowerCase() } : { username: id.toLowerCase() };

    // include passwordHash explicitly (model likely has select:false)
    const user = await User.findOne(query).select("+passwordHash");
    if (!user) return res.status(404).json({ message: "User not found" });

    // optional role check (frontend now sends selected role)
    if (role && String(user.role) !== String(role)) {
      // mismatch: user exists but role doesn't match
      return res.status(403).json({ message: "Selected role does not match account" });
    }

    if (!user.passwordHash) {
      console.error("Login error: user has no passwordHash:", user._id);
      return res.status(500).json({ message: "Server error" });
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) return res.status(401).json({ message: "Invalid credentials" });

    const token = jwt.sign({ sub: user._id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: "7d" });

    return res.status(200).json({
      message: "Login successful",
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        username: user.username,
        role: user.role,
      }
    });
  } catch (err) {
    console.error("Login error", err);
    return res.status(500).json({ message: "Server error" });
  }
});

/**
 * GET /api/auth/me
 */
app.get("/api/auth/me", verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select("-passwordHash");
    if (!user) return res.status(404).json({ message: "User not found" });
    return res.json({ user });
  } catch (err) {
    console.error("Me error", err);
    return res.status(500).json({ message: "Server error" });
  }
});

/**
 * PUT /api/auth/update
 */
app.put("/api/auth/update", verifyToken, async (req, res) => {
  try {
    const updates = {};
    if (typeof req.body.name === "string") updates.name = req.body.name.trim();
    if (typeof req.body.phone === "string") updates.phone = req.body.phone.trim();
    if (typeof req.body.location === "string") updates.location = req.body.location.trim();

    if (req.body.coordinates) {
       const { lat, lng } = req.body.coordinates;
       updates.coordinates = { lat, lng };
    }

    if (req.body.hasOwnProperty("image")) {
       updates.image = req.body.image || "";
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "No update fields provided" });
    }

    const user = await User.findByIdAndUpdate(req.userId, updates, { new: true }).select("-passwordHash");
    if (!user) return res.status(404).json({ message: "User not found" });

    return res.json({ message: "Profile updated", user });
  } catch (err) {
    console.error("Update error", err);
    return res.status(500).json({ message: "Server error" });
  }
});



/**
 * PUT /api/auth/change-password
 * Body: { currentPassword, newPassword }
 */
app.put("/api/auth/change-password", verifyToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    const user = await User.findById(req.userId).select("+passwordHash");
    if (!user) return res.status(404).json({ message: "User not found" });

    const match = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!match) return res.status(401).json({ message: "Current password incorrect" });

    if (typeof newPassword !== "string" || newPassword.length < 8) {
      return res.status(400).json({ message: "New password must be at least 8 characters" });
    }

    const salt = await bcrypt.genSalt(10);
    user.passwordHash = await bcrypt.hash(newPassword, salt);
    await user.save();

    return res.json({ message: "Password updated" });
  } catch (err) {
    console.error("Change-password error", err);
    return res.status(500).json({ message: "Server error" });
  }
});

/**
 * DELETE /api/auth/delete
 */
app.delete("/api/auth/delete", verifyToken, async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.userId);
    if (!user) return res.status(404).json({ message: "User not found" });
    await createAdminLog({
      userId: req.userId,
      message: `User "${user.username}" deleted their own account`,
    });
    return res.json({ message: "Account deleted" });
  } catch (err) {
    console.error("Delete error", err);
    return res.status(500).json({ message: "Server error" });
  }
});

app.get('/api/admin/users', verifyToken, async (req, res) => {
  try {
    if (req.userRole !== 'Admin') {
      return res.status(403).json({ message: 'Access denied: Admins only' });
    }

    const users = await User.find({})
      .select('-passwordHash')
      .sort({ createdAt: -1 });

    return res.status(200).json(users);
  } catch (err) {
    console.error('Get users error', err);
    return res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/user/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        message: 'Invalid user id',
      });
    }

    const user = await User.findById(id).select('_id name role email location');

    if (!user) {
      return res.status(404).json({
        message: 'User does not exist',
      });
    }

    return res.status(200).json({
      success: true,
      data: user,
    });
  } catch (err) {
    console.error('Error fetching user:', err);
    return res.status(500).json({
      message: 'Internal server error',
    });
  }
});

/**
 * PUT /api/admin/users/:id/role
 * Admin changes user role
 */
app.put('/api/admin/users/:id/role', verifyToken, async (req, res) => {
  try {
    if (req.userRole !== 'Admin') {
      return res.status(403).json({ message: 'Admins only' });
    }

    const { id } = req.params;
    const { role } = req.body;

    const allowedRoles = ['Admin', 'Volunteer', 'User'];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ message: 'Invalid role value' });
    }

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }

    if (String(req.userId) === String(id)) {
      return res.status(400).json({ message: 'You cannot change your own role' });
    }

    const targetUser = await User.findById(id);
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    const oldRole = targetUser.role;

    if (oldRole === role) {
      return res.status(400).json({
        message: `User already has role "${role}"`,
      });
    }

    targetUser.role = role;
    await targetUser.save();

    const admin = await User.findById(req.userId);

    await createAdminLog({
      userId: req.userId,
      message: `${admin.username} changed role of user "${targetUser.username}" from "${oldRole}" to "${role}"`,
    });

    return res.json({ message: 'Role updated', user: targetUser });
  } catch (err) {
    console.error('Update role error', err);
    return res.status(500).json({ message: 'Server error' });
  }
});



/**
 * DELETE /api/admin/users/:id
 * Admin deletes user
 */
app.delete('/api/admin/users/:id', verifyToken, async (req, res) => {
  try {
    if (req.userRole !== 'Admin') {
      return res.status(403).json({ message: 'Admins only' });
    }

    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }

    // Prevent self delete
    if (String(req.userId) === String(id)) {
      return res.status(400).json({ message: 'You cannot delete your own account' });
    }

    const user = await User.findByIdAndDelete(id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    const admin = await User.findById(req.userId);

    await createAdminLog({
      userId: req.userId,
      message: `${admin.username} deleted user "${user.username}" (email: ${user.email})`,
    });
    return res.json({ message: 'User deleted successfully' });
  } catch (err) {
    console.error('Delete user error', err);
    return res.status(500).json({ message: 'Server error' });
  }
});

app.use('/api/issues', verifyToken, issueRoutes);
app.use('/api/admin-logs', verifyToken, adminLogsRoutes);
app.use('/api/admin/reports', verifyToken, (req, res, next) => {
  if (req.userRole !== "Admin") return res.status(403).json({ message: "Administrator only" });
  next();
}, adminReportRoutes);

// start server
try {
  await mongoose.connect(MONGO_URI, {
    dbName: process.env.MONGO_DB || "civix",
    serverSelectionTimeoutMS: 10000,
  });
  app.listen(Number(PORT), process.env.HOST || "0.0.0.0", () => console.log(`Civix API is listening on port ${PORT}`));
} catch (error) {
  console.error("Civix startup failed:", error.name);
  process.exitCode = 1;
}
