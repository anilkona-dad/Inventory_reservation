import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

const globalForPrisma = global as unknown as { prisma: PrismaClient | undefined; pool: pg.Pool | undefined };

const getPrismaAndPool = () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });
  return { prisma, pool };
};

const setup = globalForPrisma.prisma && globalForPrisma.pool 
  ? { prisma: globalForPrisma.prisma, pool: globalForPrisma.pool }
  : getPrismaAndPool();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = setup.prisma;
  globalForPrisma.pool = setup.pool;
}

export const prisma = setup.prisma;
export const pool = setup.pool;
export { PrismaClient };
