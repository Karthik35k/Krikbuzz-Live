import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient, Role } from "@prisma/client";

const prisma = new PrismaClient();

async function seedUser(email: string, password: string, name: string, role: Role) {
  const passwordHash = await bcrypt.hash(password, 10);
  return prisma.user.upsert({
    where: { email: email.toLowerCase() },
    update: { name, role },
    create: {
      email: email.toLowerCase(),
      passwordHash,
      name,
      role,
    },
    select: { id: true, email: true, name: true, role: true },
  });
}

async function main() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL || "admin@krikbuzz.live";
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || "AdminPass123!";
  const fanEmail = process.env.SEED_FAN_EMAIL || "fan@krikbuzz.live";
  const fanPassword = process.env.SEED_FAN_PASSWORD || "FanPass123!";

  const admin = await seedUser(adminEmail, adminPassword, "Krikbuzz Admin", Role.ADMIN);
  const fan1 = await seedUser(fanEmail, fanPassword, "Arjun Fan", Role.FAN);
  const fan2 = await seedUser("priya@krikbuzz.live", fanPassword, "Priya Sharma", Role.FAN);
  const fan3 = await seedUser("rohit@krikbuzz.live", fanPassword, "Vikram Rao", Role.FAN);

  const demoMatchId = process.env.DEMO_MATCH_ID || "demo";
  const totalOvers = Number(process.env.DEMO_TOTAL_OVERS || 20);

  const match = await prisma.match.upsert({
    where: { id: demoMatchId },
    update: {},
    create: {
      id: demoMatchId,
      title: "Mumbai Mavericks vs Bengaluru Blazers",
      teamA: "Mumbai Mavericks",
      teamB: "Bengaluru Blazers",
      teamAShort: "MUM",
      teamBShort: "BLR",
      venue: "Wankhede Stadium, Mumbai",
      format: "T20",
      totalOvers,
      status: "LIVE",
      cycle: 1,
      currentInnings: 1,
      currentOver: 1,
      lastSeq: 0,
      statusText: "Mumbai Mavericks won the toss and elected to bat",
    },
  });

  await prisma.innings.upsert({
    where: {
      matchId_inningsNumber: {
        matchId: match.id,
        inningsNumber: 1,
      },
    },
    update: {},
    create: {
      matchId: match.id,
      inningsNumber: 1,
      displayInnings: 1,
      cycle: 1,
      battingTeam: match.teamA,
      bowlingTeam: match.teamB,
      status: "LIVE",
    },
  });

  console.log("Seeded users:", { admin, fan1, fan2, fan3 });
  console.log("Seeded match:", { id: match.id, title: match.title, totalOvers: match.totalOvers });
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
