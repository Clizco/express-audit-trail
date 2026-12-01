// Run with: npm run build && node example/server.js
import express from "express";
import { auditTrail, memoryStore, setAudit } from "../dist/index.js";

const store = memoryStore();
const products = new Map();
const app = express();
app.use(express.json());

// Your auth middleware would normally set req.user
app.use((req, _res, next) => {
  req.user = { id: 1, email: "admin@example.com", role: "admin" };
  next();
});

app.use(auditTrail({ store, basePath: "/api", exclude: ["/api/auth"] }));

app.post("/api/products", (req, res) => {
  const product = { id: products.size + 1, ...req.body };
  products.set(product.id, product);
  res.status(201).json(product);
});

app.put("/api/products/:id", (req, res) => {
  const before = products.get(Number(req.params.id));
  if (!before) return res.status(404).json({ error: "not found" });

  const updated = { ...before, ...req.body };
  products.set(updated.id, updated);
  setAudit(res, { before, meta: { reason: req.get("x-reason") ?? null } });
  res.json(updated);
});

app.get("/api/audit-logs", (_req, res) => res.json(store.entries));

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`http://localhost:${port}`);
  console.log(`Try: POST /api/products, then PUT /api/products/1, then GET /api/audit-logs`);
});
