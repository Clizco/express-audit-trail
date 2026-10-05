// Run with: npm run build && node example/server.js
import express from "express";
import { auditTrail, memoryStore } from "../dist/index.js";

const store = memoryStore();
const app = express();
app.use(express.json());

// Your auth middleware would normally set req.user
app.use((req, _res, next) => {
  req.user = { id: 1, email: "admin@example.com" };
  next();
});

app.use(auditTrail({ store, exclude: ["/auth"] }));

app.post("/products", (req, res) => res.status(201).json({ id: Date.now(), ...req.body }));
app.get("/audit-logs", (_req, res) => res.json(store.entries));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`http://localhost:${port}`));
