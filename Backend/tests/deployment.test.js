import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import mongoose from "mongoose";

test("isolated signup, authentication, and admin report authorization", async () => {
  const mongoUri = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";
  assert.equal(new URL(mongoUri).hostname, "127.0.0.1", "Use a disposable local MongoDB");
  const dbName = `civix_test_${randomUUID().replaceAll("-", "")}`;
  const reservation = createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  const app = spawn(process.execPath, ["server.js"], {
    env: {
      ...process.env,
      MONGO_URI: mongoUri,
      MONGO_DB: dbName,
      JWT_SECRET: randomBytes(32).toString("hex"),
      HOST: "127.0.0.1",
      PORT: String(port),
    },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  const connection = mongoose.createConnection(mongoUri, { dbName, serverSelectionTimeoutMS: 3000 });
  try {
    await connection.asPromise();
    let ready = false;
    for (let attempt = 0; attempt < 80 && !ready; attempt++) {
      try {
        ready = (await fetch(`${base}/health`)).ok;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    assert.equal(ready, true);
    const data = {
      name: "Test Person",
      username: "local-test",
      email: "local-test@example.test",
      password: "disposable-test-password",
      location: "Test City",
    };
    const post = (route, body) => fetch(`${base}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal((await post("/api/auth/register", { ...data, role: "Admin" })).status, 403);
    assert.equal((await post("/api/auth/register", { ...data, role: "Volunteer" })).status, 403);
    assert.equal((await post("/api/auth/register", data)).status, 201);
    const login = await post("/api/auth/login", { identifier: data.email, password: data.password });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    const options = { headers: { Authorization: `Bearer ${token}` } };
    assert.equal((await fetch(`${base}/api/issues`, options)).status, 200);
    const report = `${base}/api/admin/reports/download-report`;
    assert.equal((await fetch(report)).status, 401);
    assert.equal((await fetch(report, options)).status, 403);
    await connection.collection("users").updateOne({ username: data.username }, { $set: { role: "Admin" } });
    const authorized = await fetch(report, options);
    assert.equal(authorized.status, 200);
    assert.match(authorized.headers.get("content-type"), /application\/pdf/);
    await authorized.arrayBuffer();
  } finally {
    if (app.exitCode === null) {
      const exited = once(app, "exit");
      app.kill();
      await exited;
    }
    if (connection.readyState === 1) await connection.dropDatabase();
    await connection.close();
  }
});
