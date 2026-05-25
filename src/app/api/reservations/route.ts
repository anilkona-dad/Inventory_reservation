import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkIdempotency, saveIdempotencyResponse } from "@/lib/idempotency";
import { lazyCleanupExpiredReservations } from "@/lib/inventory";

const ReserveSchema = z.object({
  productId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  quantity: z.number().int().positive(),
  expiresInMinutes: z.number().int().positive().default(10), // Default 10 minutes
});

export async function POST(req: NextRequest) {
  const idempotencyKey = req.headers.get("Idempotency-Key");

  try {
    // 1. Check idempotency ledger first
    const { isDuplicate, response } = await checkIdempotency(idempotencyKey);
    if (isDuplicate && response) {
      return response;
    }

    // Run lazy cleanup to free up any expired stock first
    await lazyCleanupExpiredReservations();

    // 2. Validate request payload
    const body = await req.json();
    const parsed = ReserveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid input", details: parsed.error.format() }, { status: 400 });
    }

    const { productId, warehouseId, quantity, expiresInMinutes } = parsed.data;

    // 3. Process reservation inside an interactive database transaction
    const reservationResult = await prisma.$transaction(async (tx) => {
      // Perform atomic conditional update on Stock level
      // This locks the specific Stock row and updates only if enough stock is available.
      // Mathematical constraint: totalUnits - reservedUnits >= quantity
      const affectedRows = await tx.$executeRaw`
        UPDATE "Stock"
        SET "reservedUnits" = "reservedUnits" + ${quantity}
        WHERE "productId" = ${productId}
          AND "warehouseId" = ${warehouseId}
          AND ("totalUnits" - "reservedUnits") >= ${quantity}
      `;

      if (affectedRows === 0) {
        // Insufficient stock available
        return { success: false, status: 409, error: "Insufficient stock available for reservation" };
      }

      // Calculate expiresAt timestamp
      const expiresAt = new Date();
      expiresAt.setMinutes(expiresAt.getMinutes() + expiresInMinutes);

      // Create reservation record
      const reservation = await tx.reservation.create({
        data: {
          productId,
          warehouseId,
          quantity,
          status: "PENDING",
          expiresAt,
        },
        include: {
          product: true,
          warehouse: true,
        },
      });

      return { success: true, status: 201, reservation };
    });

    if (!reservationResult.success) {
      // Save error response to idempotency ledger before returning
      const errorResponse = { error: reservationResult.error };
      await saveIdempotencyResponse(idempotencyKey, reservationResult.status, errorResponse);
      return NextResponse.json(errorResponse, { status: reservationResult.status });
    }

    // Save successful response to idempotency ledger
    const successResponse = {
      message: "Reservation created successfully",
      reservation: reservationResult.reservation,
    };
    await saveIdempotencyResponse(idempotencyKey, 201, successResponse);

    return NextResponse.json(successResponse, { status: 201 });
  } catch (err) {
    console.error("POST /api/reservations error:", err);
    return NextResponse.json({ error: "An unexpected error occurred while making reservation" }, { status: 500 });
  }
}
