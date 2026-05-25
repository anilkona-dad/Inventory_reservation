# Allo Inventory & Order-Fulfillment Reservation Console

Welcome to the **Allo Inventory & Order-Fulfillment Take-Home Exercise**. This is a complete, production-grade Next.js (App Router) application built with **TypeScript**, **TailwindCSS**, and **Prisma** targeting a **PostgreSQL** data layer.

It implements a highly resilient, race-condition-free stock reservation system designed for multi-warehouse retail operations. When checkout is initiated, items are temporarily reserved for a 10-minute hold window. The application guarantees absolute consistency under high concurrent shopping traffic, handles idempotency retries gracefully, and offers a premium operational user experience.

---

## ⚡ Concurrency & Architectural Highlights

### 1. Correctness Under Concurrency (Race-Condition-Free)
To ensure the system is completely safe under concurrent traffic, we avoid the standard, flawed `SELECT stock` then `UPDATE stock` pattern, which suffers from race conditions when two customers compete for the last item simultaneously.

Instead, we perform an **atomic conditional update query** inside an interactive database transaction:
```sql
UPDATE "Stock"
SET "reservedUnits" = "reservedUnits" + :quantity
WHERE "productId" = :productId
  AND "warehouseId" = :warehouseId
  AND ("totalUnits" - "reservedUnits") >= :quantity
```
- If this query affects exactly **1 row**, the transaction successfully acquires the hold on the inventory.
- If it affects **0 rows**, it means the available stock depleted during that millisecond. The transaction rolls back immediately and returns a `409 Conflict`.
- Row-level lock acquisition on Postgres ensures that concurrent requests for the same SKU block sequentially and evaluate correct mathematical availability, completely eliminating double-selling.

### 2. Double-Safety Expiry Mechanism
To handle abandoned checkouts, we implement a **two-tiered automatic release strategy**:
- **Lazy Expiry on Read (Real-Time Correctness)**: Every time `GET /api/products` or `POST /api/reservations` is triggered, a background database routine finds any `PENDING` reservations where `expiresAt < NOW()`. It atomic-decrements `reservedUnits` in `Stock` and marks the reservation `RELEASED` in a single transaction. This guarantees shoppers always see 100% accurate live stock levels without relying on cron latency.
- **Proactive Cron API**: We expose a secure endpoint `POST /api/cron/cleanup` designed to be called periodically (e.g. every 1 minute) via Vercel Crons or a background worker. It bulk-releases all expired items to clean the database ledger.

### 3. Idempotency Support (Bonus Requirement)
We implemented a **PostgreSQL-backed idempotency ledger** for `POST /api/reservations` and `POST /api/reservations/:id/confirm`:
- Clients pass an `Idempotency-Key` header.
- The server checks the `IdempotencyRequest` table. If the key exists, the cached status code and response payload are instantly returned without executing side-effects.
- If the key is new, the server executes the stock transaction and records the result in the ledger before completing the response.
- **UI Integration**: The Operational Console features an **Idempotency Simulation Toggle**! Toggling it will fire duplicate concurrent network requests with identical `Idempotency-Key` headers, proving the exact-once execution side-effect visually.

---

## 🎨 Design & Operational UX

We went beyond standard placeholders to create a **premium operations console**:
- **Tailored Slate Glassmorphism Theme**: Glossy panels, subtle glows, and micro-interactions using Outfit and Inter typography.
- **Warehouse Allocation Gauges**: Linear gauges showing available vs reserved stock per warehouse, including low-stock alerts.
- **Checkout Circular Clock Ring**: Ticking countdown display indicating the exact remaining seconds of the hold. The ring smoothly shifts from Teal (safe) -> Amber (under 5m) -> Red (critical) before auto-releasing.
- **Floating Toast System**: Clear notifications and alerts describing precise 409 (insufficient stock) and 410 (expired hold) exceptions.
- **Instant Reactive Updates**: Every action (reservation, checkout confirmation, cancellation) updates the live stock values on the dashboard reactively without manual page refreshes.

---

## 🛠️ How to Run the App Locally

### 1. Prerequisites
- **Node.js**: `v20` or higher (we developed on `v22.19.0`)
- **pnpm**: `v10` or higher (recommended for speed and lockfile integrity)

### 2. Clone and Setup Environment Variables
1. Move to the directory:
   ```bash
   cd C:\Users\asus\.gemini\antigravity\scratch\allo-inventory
   ```
2. The project contains a `.env` file pre-configured for local PostgreSQL development. The database connection URL defaults to:
   ```env
   DATABASE_URL="postgres://postgres:postgres@localhost:51214/template1?sslmode=disable"
   ```
   *(Note: You can change this to any hosted Neon or Supabase PostgreSQL instance in production).*

### 3. Run the Database Server
Prisma 7 introduces an automatic local database engine. You can start the local development Postgres server by running:
```bash
pnpm prisma dev
```
*(Keep this running in a separate terminal window as your database backend)*.

### 4. Push Database Schema & Seed Data
Generate the database tables and seed them with items:
```bash
pnpm prisma db push
pnpm tsx prisma/seed.ts
```
The database will seed four products with specific warehousing stock:
- **Allo Signature Cotton Tee**: Toronto (10 units), Vancouver (5 units), Montreal (0 units - out of stock).
- **Allo Tech Shell Parka**: Toronto (2 units - low stock), Vancouver (8 units), Montreal (4 units).
- **Allo Minimalist Wool Beanie**: Toronto (1 unit - critical stock for concurrency test), Vancouver (15 units), Montreal (10 units).
- **Allo Utility Cap**: Balanced stock of 15 units in all warehouses.

### 5. Execute Concurrency Lock Test
Verify that our transactions are 100% race-condition-free by running our high-load simulation:
```bash
pnpm tsx scripts/test-concurrency.ts
```
This script fires **100 concurrent checkout requests** at the exact same millisecond competing for the *last single unit* of the Wool Beanie in the Toronto warehouse.
**Expected output**: Exactly 1 succeeds, exactly 99 fail with 409, and the final stock levels remain completely consistent.

### 6. Start the Next.js Development Server
Start the frontend interface:
```bash
pnpm dev
```
Open your browser and navigate to: **`http://localhost:3000`** to experience the operations console!

---

## 💡 Trade-Offs & Future Improvements

If given more time, we would implement these production-grade enhancements:
1. **Redis for Idempotency Caching**: While storing idempotency logs in PostgreSQL is highly secure, transactional, and simplifies local stack dependencies, an active production server would benefit from an in-memory key-value database like Redis (Upstash) with a TTL (e.g. 24-hour expiration) to prevent the Postgres database ledger from growing infinitely.
2. **WebSockets/SSE for Collaborative Stock Updates**: Currently, the dashboard polls the catalog every 20 seconds to represent stock changes. Implementing Server-Sent Events (SSE) or WebSockets would stream stock updates instantly when other shoppers secure or confirm holds across warehouses.
3. **Queueing payment callbacks**: For heavy-load webhooks (e.g., wallet redirects), processing payment confirmation asynchronously via an SQS or RabbitMQ queue would prevent database locks from clogging API gateway threads.
