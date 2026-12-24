import { PrismaClient } from "@prisma/client";

declare global {
  var __krikbuzzPrisma: PrismaClient | undefined;
}

export const prisma =
  globalThis.__krikbuzzPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__krikbuzzPrisma = prisma;
}
