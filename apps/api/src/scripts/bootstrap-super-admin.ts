import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { prisma } from "../lib/prisma.js";
import { verifyPassword } from "../services/password.service.js";

const ownerEmail = "pathmakumarjonathan@gmail.com";
const prompt = createInterface({ input: stdin, output: stdout });

function readSecret(question: string) {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") {
    return Promise.reject(new Error("Run the bootstrap from an interactive terminal so the password can be entered without echo."));
  }
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise<string>((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
    };
    const onData = (chunk: Buffer | string) => {
      for (const character of chunk.toString()) {
        if (character === "\u0003") {
          cleanup();
          reject(new Error("Bootstrap cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = Array.from(value).slice(0, -1).join("");
        } else if (character >= " ") {
          value += character;
        }
      }
    };
    stdin.on("data", onData);
  });
}

try {
  const user = await prisma.user.findUnique({
    where: { email: ownerEmail },
    select: { id: true, email: true, role: true, status: true, emailVerifiedAt: true, passwordHash: true },
  });
  if (!user) throw new Error("Configured platform owner account does not exist. Create and verify it through normal registration first.");
  if (!user.emailVerifiedAt) throw new Error("The configured platform owner email must be verified before bootstrap.");
  if (!user.passwordHash) throw new Error("Set a password through the signed-in account security settings before bootstrap. Bootstrap will not create or change account passwords.");
  const confirmation = await prompt.question(`Type ${ownerEmail} to authorize this account for bootstrap: `);
  prompt.close();
  if (confirmation.trim().toLowerCase() !== ownerEmail) throw new Error("Confirmation did not match. No changes were made.");
  const password = await readSecret("Re-enter the existing owner password (input is hidden; it will not be changed): ");
  if (!(await verifyPassword(password, user.passwordHash))) throw new Error("Password confirmation failed. No changes were made.");
  if (user.role === "SUPER_ADMIN" && user.status === "ACTIVE") {
    console.log("The configured platform owner is already active with SUPER_ADMIN privileges. No changes were made.");
  } else {
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { role: "SUPER_ADMIN", status: "ACTIVE" } }),
      prisma.auditEvent.create({
        data: {
          actorUserId: user.id,
          targetUserId: user.id,
          action: "admin.super_admin_bootstrap",
          outcome: "success",
          metadata: { source: "explicit_cli_bootstrap", previousRole: user.role, previousStatus: user.status },
        },
      }),
    ]);
    console.log("The verified platform owner is now ACTIVE with SUPER_ADMIN privileges.");
  }
  console.log(`Set PLATFORM_OWNER_USER_ID=${user.id} in the API server environment to preserve owner protection if the email changes.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Super administrator bootstrap failed.");
  process.exitCode = 1;
} finally {
  prompt.close();
  if (stdin.isTTY && typeof stdin.setRawMode === "function") stdin.setRawMode(false);
  await prisma.$disconnect();
}
