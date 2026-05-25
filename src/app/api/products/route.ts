import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { lazyCleanupExpiredReservations } from "@/lib/inventory";

export async function GET() {
  try {
    // Run lazy cleanup first so clients see accurate real-time stock levels
    await lazyCleanupExpiredReservations();

    // Fetch products with their stocks and warehouses
    const products = await prisma.product.findMany({
      include: {
        stocks: {
          include: {
            warehouse: true,
          },
          orderBy: {
            warehouse: {
              code: "asc",
            },
          },
        },
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    return NextResponse.json(products);
  } catch (err) {
    console.error("GET /api/products error:", err);
    return NextResponse.json({ error: "Failed to fetch products" }, { status: 500 });
  }
}
