import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { checkIdempotency, saveIdempotencyResponse } from "@/lib/idempotency";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const idempotencyKey = req.headers.get("Idempotency-Key");

  try {
    // 1. Check idempotency ledger
    const { isDuplicate, response } = await checkIdempotency(idempotencyKey);
    if (isDuplicate && response) {
      return response;
    }

    // 2. Perform confirmation inside an interactive transaction
    const result = await prisma.$transaction(async (tx) => {
      // Find the reservation
      const res = await tx.reservation.findUnique({
        where: { id },
        include: { product: true, warehouse: true },
      });

      if (!res) {
        return { success: false, status: 410, error: "Reservation not found or has expired" };
      }

      // If already confirmed, return success (idempotent state check)
      if (res.status === "CONFIRMED") {
        return { success: true, status: 200, reservation: res };
      }

      // If already released, return 410
      if (res.status === "RELEASED") {
        return { success: false, status: 410, error: "Reservation has already expired or been cancelled" };
      }

      // Check if expired
      const now = new Date();
      if (res.expiresAt < now) {
        // Expired! Release the stock back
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

        // Update reservation to RELEASED
        const updatedRes = await tx.reservation.update({
          where: { id },
          data: { status: "RELEASED" },
        });

        return { success: false, status: 410, error: "Reservation has expired and stock was released" };
      }

      // Reservation is active PENDING. Let's confirm it!
      // Decrement total physical stock and release the reserved units hold
      await tx.stock.update({
        where: {
          productId_warehouseId: {
            productId: res.productId,
            warehouseId: res.warehouseId,
          },
        },
        data: {
          totalUnits: {
            decrement: res.quantity,
          },
          reservedUnits: {
            decrement: res.quantity,
          },
        },
      });

      // Update reservation status to CONFIRMED
      const confirmedRes = await tx.reservation.update({
        where: { id },
        data: { status: "CONFIRMED" },
        include: { product: true, warehouse: true },
      });

      return { success: true, status: 200, reservation: confirmedRes };
    });

    if (!result.success) {
      const errorResponse = { error: result.error };
      await saveIdempotencyResponse(idempotencyKey, result.status, errorResponse);
      return NextResponse.json(errorResponse, { status: result.status });
    }

    const successResponse = {
      message: "Reservation confirmed successfully. Inventory permanently updated.",
      reservation: result.reservation,
    };
    await saveIdempotencyResponse(idempotencyKey, 200, successResponse);

    return NextResponse.json(successResponse, { status: 200 });
  } catch (err) {
    console.error(`POST /api/reservations/${id}/confirm error:`, err);
    return NextResponse.json({ error: "An unexpected error occurred while confirming reservation" }, { status: 500 });
  }
}
