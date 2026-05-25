import { prisma } from "./prisma";
import { NextResponse } from "next/server";

export async function checkIdempotency(key: string | null): Promise<{
  isDuplicate: boolean;
  response: NextResponse | null;
}> {
  if (!key) {
    return { isDuplicate: false, response: null };
  }

  const existingRequest = await prisma.idempotencyRequest.findUnique({
    where: { key },
  });

  if (existingRequest) {
    console.log(`[Idempotency] Duplicate request found for key: ${key}`);
    const body = JSON.parse(existingRequest.responseBody);
    return {
      isDuplicate: true,
      response: NextResponse.json(body, { status: existingRequest.statusCode }),
    };
  }

  return { isDuplicate: false, response: null };
}

export async function saveIdempotencyResponse(
  key: string | null,
  statusCode: number,
  responseBody: any
) {
  if (!key) return;

  try {
    await prisma.idempotencyRequest.create({
      data: {
        key,
        statusCode,
        responseBody: JSON.stringify(responseBody),
      },
    });
  } catch (err) {
    console.error(`[Idempotency] Error saving key ${key}:`, err);
  }
}
