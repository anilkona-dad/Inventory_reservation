import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const res = await tx.reservation.findUnique({
        where: { id },
      });

      if (!res) {
        return { success: false, status: 404, error: "Reservation not found" };
      }

      if (res.status === "RELEASED") {
        return { success: true, status: 200, message: "Reservation is already released" };
      }

      if (res.status === "CONFIRMED") {
        return { success: false, status: 400, error: "Cannot release a confirmed reservation" };
      }

      // Reservation is active PENDING. Let's release it!
      // Decrement reserved units hold in stock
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

      // Update reservation status to RELEASED
      const updatedRes = await tx.reservation.update({
        where: { id },
        data: { status: "RELEASED" },
      });

      return { success: true, status: 200, reservation: updatedRes };
    });

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      message: result.message || "Reservation released successfully",
      reservation: result.reservation,
    }, { status: 200 });
  } catch (err) {
    console.error(`POST /api/reservations/${id}/release error:`, err);
    return NextResponse.json({ error: "An unexpected error occurred while releasing reservation" }, { status: 500 });
  }
}
