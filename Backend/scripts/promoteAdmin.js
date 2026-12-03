import "dotenv/config";
import mongoose from "mongoose";
import User from "../models/User.js";

const username = process.argv[2]?.trim().toLowerCase();
if (!username || !process.env.MONGO_URI) {
  console.error("Set MONGO_URI and supply an existing username.");
  process.exit(1);
}

try {
  await mongoose.connect(process.env.MONGO_URI, {
    dbName: process.env.MONGO_DB || "civix",
    serverSelectionTimeoutMS: 10000,
  });
  const result = await User.updateOne({ username }, { $set: { role: "Admin" } });
  if (result.matchedCount !== 1) {
    console.error("No matching account found.");
    process.exitCode = 1;
  } else {
    console.log("Administrator role assigned.");
  }
} finally {
  await mongoose.disconnect();
}
