import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log("Cleaning up existing data...");
  await prisma.reservation.deleteMany();
  await prisma.stock.deleteMany();
  await prisma.warehouse.deleteMany();
  await prisma.product.deleteMany();
  await prisma.idempotencyRequest.deleteMany();

  console.log("Seeding Warehouses...");
  const warehouses = [
    {
      name: "Toronto Operations Hub",
      code: "TOR-1",
      location: "Toronto, ON",
    },
    {
      name: "Vancouver Distribution",
      code: "VAN-2",
      location: "Vancouver, BC",
    },
    {
      name: "Montreal Gateway",
      code: "MTL-3",
      location: "Montreal, QC",
    },
  ];

  const createdWarehouses = [];
  for (const wh of warehouses) {
    const created = await prisma.warehouse.create({ data: wh });
    createdWarehouses.push(created);
  }
  console.log(`Seeded ${createdWarehouses.length} warehouses.`);

  console.log("Seeding Products...");
  const products = [
    {
      name: "Allo Signature Cotton Tee",
      sku: "ALLO-TEE-WHT-001",
      description: "Premium heavy-weight organic cotton tee. Structured drape, ribbed collar, and high-fidelity cream stitching.",
      price: 48.00,
      imageUrl: "https://images.unsplash.com/photo-1521572267360-ee0c2909d518?w=600&auto=format&fit=crop&q=80",
    },
    {
      name: "Allo Tech Shell Parka",
      sku: "ALLO-PRK-SLT-002",
      description: "Three-layer waterproof shell. Taped seams, matte black hardware, dual ventilation zippers, and charcoal tones.",
      price: 245.00,
      imageUrl: "https://images.unsplash.com/photo-1544923246-77307dd654cb?w=600&auto=format&fit=crop&q=80",
    },
    {
      name: "Allo Minimalist Wool Beanie",
      sku: "ALLO-BNI-GRY-003",
      description: "Extrafine merino wool in a dense rib knit. Warm, breathable, styled with an adjustable folded cuff.",
      price: 36.00,
      imageUrl: "https://images.unsplash.com/photo-1576871337622-98d48d4aa53e?w=600&auto=format&fit=crop&q=80",
    },
    {
      name: "Allo Utility Cap",
      sku: "ALLO-CAP-NVY-004",
      description: "Water-resistant nylon 6-panel cap. Magnetic slide buckle clasp and tonal embroidered brand insignia.",
      price: 42.00,
      imageUrl: "https://images.unsplash.com/photo-1588850561407-ed78c282e89b?w=600&auto=format&fit=crop&q=80",
    },
  ];

  const createdProducts = [];
  for (const prod of products) {
    const created = await prisma.product.create({ data: prod });
    createdProducts.push(created);
  }
  console.log(`Seeded ${createdProducts.length} products.`);

  console.log("Seeding Stock Levels...");
  // Let's create specific stocks for test scenarios
  // Product 0: Tee (10 in TOR, 5 in VAN, 0 in MTL)
  // Product 1: Parka (2 in TOR [low stock], 8 in VAN, 4 in MTL)
  // Product 2: Beanie (1 in TOR [only 1 unit left for concurrency race!], 15 in VAN, 10 in MTL)
  // Product 3: Cap (15 in TOR, 15 in VAN, 15 in MTL)
  const stockConfigurations = [
    {
      productIndex: 0,
      stocks: [
        { warehouseCode: "TOR-1", quantity: 10 },
        { warehouseCode: "VAN-2", quantity: 5 },
        { warehouseCode: "MTL-3", quantity: 0 },
      ]
    },
    {
      productIndex: 1,
      stocks: [
        { warehouseCode: "TOR-1", quantity: 2 },
        { warehouseCode: "VAN-2", quantity: 8 },
        { warehouseCode: "MTL-3", quantity: 4 },
      ]
    },
    {
      productIndex: 2,
      stocks: [
        { warehouseCode: "TOR-1", quantity: 1 }, // Critical! Concurrency test target
        { warehouseCode: "VAN-2", quantity: 15 },
        { warehouseCode: "MTL-3", quantity: 10 },
      ]
    },
    {
      productIndex: 3,
      stocks: [
        { warehouseCode: "TOR-1", quantity: 15 },
        { warehouseCode: "VAN-2", quantity: 15 },
        { warehouseCode: "MTL-3", quantity: 15 },
      ]
    }
  ];

  for (const config of stockConfigurations) {
    const prod = createdProducts[config.productIndex];
    for (const s of config.stocks) {
      const wh = createdWarehouses.find(w => w.code === s.warehouseCode);
      if (wh) {
        await prisma.stock.create({
          data: {
            productId: prod.id,
            warehouseId: wh.id,
            totalUnits: s.quantity,
            reservedUnits: 0
          }
        });
      }
    }
  }

  console.log("Database successfully seeded!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
