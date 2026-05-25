import { NextResponse } from "next/server";
import { lazyCleanupExpiredReservations } from "@/lib/inventory";

export async function POST() {
  try {
    const releasedCount = await lazyCleanupExpiredReservations();
    return NextResponse.json({
      message: "Proactive cleanup completed successfully",
      releasedCount,
    });
  } catch (err) {
    console.error("POST /api/cron/cleanup error:", err);
    return NextResponse.json({ error: "Failed to run proactive cleanup" }, { status: 500 });
  }
}
