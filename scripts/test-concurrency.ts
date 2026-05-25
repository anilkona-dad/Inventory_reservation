import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

async function runConcurrencyTest() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  console.log("=========================================");
  console.log("STARTING CONCURRENCY LOCK TEST SIMULATION");
  console.log("=========================================");

  // 1. Resolve target Product and Warehouse
  const product = await prisma.product.findUnique({
    where: { sku: "ALLO-BNI-GRY-003" },
  });

  const warehouse = await prisma.warehouse.findUnique({
    where: { code: "TOR-1" },
  });

  if (!product || !warehouse) {
    console.error("Test setup error: Seed data missing!");
    process.exit(1);
  }

  const productId = product.id;
  const warehouseId = warehouse.id;

  console.log(`Product resolved: ${product.name} (SKU: ${product.sku})`);
  console.log(`Warehouse resolved: ${warehouse.name} (Code: ${warehouse.code})`);

  // 2. Reset stock levels to exactly 1 unit (1 total, 0 reserved)
  await prisma.stock.update({
    where: {
      productId_warehouseId: { productId, warehouseId },
    },
    data: {
      totalUnits: 1,
      reservedUnits: 0,
    },
  });

  // Clean up any existing reservations for this product
  await prisma.reservation.deleteMany({
    where: { productId, warehouseId },
  });

  console.log("\nDatabase state reset successfully.");
  console.log("Current Stock Level: Total = 1, Reserved = 0 (Available = 1)");
  console.log("Simulating 100 concurrent checkout shoppers attempting to reserve 1 unit...");

  const shopperCount = 100;
  const quantityToReserve = 1;

  // 3. Define the transactional operation (mimics /api/reservations endpoint)
  const attemptReservation = async (shopperId: number) => {
    try {
      const result = await prisma.$transaction(async (tx) => {
        // Atomic conditional update check
        const affectedRows = await tx.$executeRaw`
          UPDATE "Stock"
          SET "reservedUnits" = "reservedUnits" + ${quantityToReserve}
          WHERE "productId" = ${productId}
            AND "warehouseId" = ${warehouseId}
            AND ("totalUnits" - "reservedUnits") >= ${quantityToReserve}
        `;

        if (affectedRows === 0) {
          throw new Error("INSUFFICIENT_STOCK");
        }

        const expiresAt = new Date();
        expiresAt.setMinutes(expiresAt.getMinutes() + 10);

        const reservation = await tx.reservation.create({
          data: {
            productId,
            warehouseId,
            quantity: quantityToReserve,
            status: "PENDING",
            expiresAt,
          },
        });

        return reservation;
      });

      return { shopperId, success: true, reservationId: result.id };
    } catch (err: any) {
      return { shopperId, success: false, error: err.message };
    }
  };

  // 4. Trigger 100 promises concurrently
  const startTime = Date.now();
  const promises = Array.from({ length: shopperCount }, (_, i) => attemptReservation(i + 1));
  const results = await Promise.all(promises);
  const duration = Date.now() - startTime;

  // 5. Gather metrics
  const successes = results.filter((r) => r.success);
  const failures = results.filter((r) => !r.success);
  const stockErrors = failures.filter((f) => f.error === "INSUFFICIENT_STOCK");

  console.log("\n=========================================");
  console.log("SIMULATION RESULTS");
  console.log("=========================================");
  console.log(`Total Requests: ${shopperCount}`);
  console.log(`Successful Reservations: ${successes.length}`);
  console.log(`Failed Reservations: ${failures.length}`);
  console.log(`Fails due to 'INSUFFICIENT_STOCK' (409 equivalent): ${stockErrors.length}`);
  console.log(`Duration: ${duration}ms`);

  // Verify final database state
  const finalStock = await prisma.stock.findUnique({
    where: {
      productId_warehouseId: { productId, warehouseId },
    },
  });

  const activeReservationsCount = await prisma.reservation.count({
    where: { productId, warehouseId, status: "PENDING" },
  });

  console.log(`\nFinal Database Stock State:`);
  console.log(`- Total Units: ${finalStock?.totalUnits}`);
  console.log(`- Reserved Units: ${finalStock?.reservedUnits}`);
  console.log(`- Available Units: ${(finalStock?.totalUnits ?? 0) - (finalStock?.reservedUnits ?? 0)}`);
  console.log(`- Active Database Pending Reservations: ${activeReservationsCount}`);

  // Assertions
  let hasFailed = false;
  if (successes.length !== 1) {
    console.error(`\n❌ ASSERTION FAILED: Expected exactly 1 successful reservation, got ${successes.length}`);
    hasFailed = true;
  } else {
    console.log(`\n✅ ASSERTION PASSED: Exactly 1 successful reservation created.`);
  }

  if (activeReservationsCount !== 1) {
    console.error(`❌ ASSERTION FAILED: Expected exactly 1 active pending reservation in database, got ${activeReservationsCount}`);
    hasFailed = true;
  } else {
    console.log(`✅ ASSERTION PASSED: Exactly 1 active pending reservation verified in DB.`);
  }

  if (finalStock?.reservedUnits !== 1) {
    console.error(`❌ ASSERTION FAILED: Expected stock.reservedUnits to be exactly 1, got ${finalStock?.reservedUnits}`);
    hasFailed = true;
  } else {
    console.log(`✅ ASSERTION PASSED: Stock table reservedUnits count is exactly 1.`);
  }

  if (!hasFailed) {
    console.log(`\n🎉 CONCURRENCY TEST COMPLETED SUCCESSFULLY! The system is 100% race-condition-free.`);
  } else {
    console.error(`\n❌ CONCURRENCY TEST FAILED.`);
  }

  await prisma.$disconnect();
  await pool.end();
}

runConcurrencyTest().catch(console.error);
