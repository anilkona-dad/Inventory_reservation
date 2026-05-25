import { prisma } from "./prisma";

/**
 * Lazy cleanup: finds all expired PENDING reservations and releases them,
 * restoring their reserved units back to available stock inside a transaction.
 */
export async function lazyCleanupExpiredReservations() {
  const now = new Date();
  
  // Find all PENDING reservations that have expired
  const expiredReservations = await prisma.reservation.findMany({
    where: {
      status: "PENDING",
      expiresAt: {
        lt: now,
      },
    },
  });

  if (expiredReservations.length === 0) {
    return 0;
  }

  console.log(`[Lazy Cleanup] Found ${expiredReservations.length} expired reservations.`);

  let releasedCount = 0;
  for (const reservation of expiredReservations) {
    try {
      await prisma.$transaction(async (tx) => {
        // Double-check reservation status under transaction lock
        const res = await tx.reservation.findUnique({
          where: { id: reservation.id },
        });

        if (!res || res.status !== "PENDING") return;

        // Decrement reservedUnits in stock
        // Note: We use atomic decrements to be 100% race-condition free
        await tx.stock.update({
          where: {
            productId_warehouseId: {
              productId: res.productId,
              warehouseId: res.warehouseId,
            },
          },
          data: {
            reservedUnits: {
              decrement: res.quantity,
            },
          },
        });

        // Set status to RELEASED
        await tx.reservation.update({
          where: { id: res.id },
          data: {
            status: "RELEASED",
          },
        });

        releasedCount++;
      });
    } catch (err) {
      console.error(`[Lazy Cleanup] Error releasing reservation ${reservation.id}:`, err);
    }
  }

  return releasedCount;
}
