import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const warehouses = await prisma.warehouse.findMany({
      orderBy: {
        code: "asc",
      },
    });
    return NextResponse.json(warehouses);
  } catch (err) {
    console.error("GET /api/warehouses error:", err);
    return NextResponse.json({ error: "Failed to fetch warehouses" }, { status: 500 });
  }
}
