// Acceptance run: the spec's "done when" list, per language, against the real engine and the live
// Sarvam services. Run with:  npx tsx acceptance/run.ts   (from the server folder, with .env set)
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { prisma } from "../src/db.js";
import { handleTurn, handleSilence, flushMemory, type TurnResult } from "../src/session/engine.js";
import { retrieveMemory } from "../src/memory/memory.js";
import { dueReminders } from "../src/reminders/due.js";
import { transcribe } from "../src/voice/stt.js";
import { speak } from "../src/voice/tts.js";
import { SEED_PRODUCTS } from "../prisma/seed-data.js";
import { PACKS, type Lang, type Pack } from "./packs.js";
import { addNoise, wer } from "./audio.js";

type Check = { lang: Lang; area: string; name: string; pass: boolean; detail: string };
const checks: Check[] = [];

function record(lang: Lang, area: string, name: string, pass: boolean, detail = "") {
  checks.push({ lang, area, name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} [${lang}] ${area}: ${name}${detail ? `  (${detail})` : ""}`);
}

async function cleanup(phones: string[]) {
  const users = await prisma.user.findMany({ where: { phone: { in: phones } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.bill.deleteMany({ where: { userId: { in: ids } } });
  await prisma.stockMovement.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function setupUser(pack: Pack): Promise<string> {
  const user = await prisma.user.create({ data: { phone: pack.phone, language: pack.lang, shopName: "Acceptance" } });
  for (const p of SEED_PRODUCTS) {
    await prisma.product.create({
      data: { userId: user.id, name: p.name, unit: p.unit, pricePaise: p.pricePaise, stock: p.stock, aliases: p.aliases },
    });
  }
  return user.id;
}

/** Sends one utterance and returns the engine's reply. Errors are recorded as failed checks. */
async function say(userId: string, lang: Lang, text: string): Promise<TurnResult | null> {
  try {
    return await handleTurn(userId, text, lang);
  } catch (err) {
    console.error("turn error", text, err);
    return null;
  }
}

async function openSession(userId: string) {
  return prisma.voiceSession.findFirst({ where: { userId, status: "ACTIVE" } });
}

async function scenarios(pack: Pack) {
  const L = pack.lang;
  const userId = await setupUser(pack);
  const A = "scenarios";

  // 1. Start phrases: each opens the right command, and a cancel closes it.
  for (const [command, phrase] of Object.entries(pack.starts)) {
    const r = await say(userId, L, phrase);
    const ok = !!r && r.sessionOpen && r.command === command;
    record(L, "starts", `${command} from "${phrase}"`, ok, r ? `${r.command ?? "-"} / open=${r.sessionOpen}` : "error");
    await say(userId, L, pack.abort);
  }

  // 1b. The native-script start phrase (as the speech recogniser writes it) also opens the command.
  const native = await say(userId, L, pack.native.start);
  record(L, "starts", `native script "${pack.native.start}" opens billing`, !!native && native.sessionOpen && native.command === "BILLING", native?.reply ?? "error");
  await say(userId, L, pack.abort);

  // 2. Add product: items, then save. Count products priced at 30 rupees.
  await say(userId, L, pack.starts.ADD_PRODUCT);
  const addReply = await say(userId, L, pack.addItems);
  const addReadBack = !!addReply && addReply.sessionOpen && !/Sorry/i.test(addReply.reply);
  record(L, "add product", "items read back", addReadBack, addReply?.reply ?? "error");
  const addSaved = await say(userId, L, pack.complete);
  const onions = await prisma.product.count({ where: { userId, pricePaise: 3000 } });
  record(L, "add product", "complete saves to inventory", !!addSaved && !addSaved.sessionOpen && onions >= 1, addSaved?.reply ?? "error");

  // 3. Add product, cancelled: nothing saved.
  await say(userId, L, pack.starts.ADD_PRODUCT);
  await say(userId, L, pack.addCancelItems);
  const carrotsBefore = await prisma.product.count({ where: { userId, pricePaise: 2500 } });
  const addCancel = await say(userId, L, pack.abort);
  const carrotsAfter = await prisma.product.count({ where: { userId, pricePaise: 2500 } });
  record(L, "add product", "cancel saves nothing", !!addCancel && !addCancel.sessionOpen && carrotsAfter === carrotsBefore, addCancel?.reply ?? "error");

  // 4. Update product: price 35, stock 10. Saved on complete.
  await say(userId, L, pack.starts.UPDATE_PRODUCT);
  const upd = await say(userId, L, pack.update);
  record(L, "update product", "change reads back", !!upd && upd.sessionOpen, upd?.reply ?? "error");
  await say(userId, L, pack.complete);
  const tomato = await prisma.product.findFirst({ where: { userId, name: "Tomato" } });
  record(L, "update product", "saved price 35", tomato?.pricePaise === 3500, `price=${tomato?.pricePaise}`);

  // 5. Billing with total override: items, override to 100, save. Bill total must be 10000 paise.
  await say(userId, L, pack.starts.BILLING);
  const items = await say(userId, L, pack.billItems);
  record(L, "billing", "items read back", !!items && items.sessionOpen && !/Sorry/i.test(items.reply), items?.reply ?? "error");
  const over = await say(userId, L, pack.override);
  record(L, "billing", "total override shown", !!over && over.sessionOpen, over?.reply ?? "error");
  const billsBefore = await prisma.bill.count({ where: { userId } });
  await say(userId, L, pack.complete);
  const bill = await prisma.bill.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
  const billed = (await prisma.bill.count({ where: { userId } })) === billsBefore + 1;
  record(L, "billing", "bill saved with override total 60", billed && bill?.totalPaise === 6000, `total=${bill?.totalPaise}`);

  // 6. Billing, cancelled: no bill written.
  await say(userId, L, pack.starts.BILLING);
  await say(userId, L, pack.billItems);
  const billsMid = await prisma.bill.count({ where: { userId } });
  await say(userId, L, pack.abort);
  record(L, "billing", "cancel writes no bill", (await prisma.bill.count({ where: { userId } })) === billsMid);

  // 7. Sales: today's sale gives a summary with figures.
  await say(userId, L, pack.starts.SALES_REPORT);
  const sales = await say(userId, L, pack.sales);
  record(L, "sales", "today's sale answered with figures", !!sales && /\d/.test(sales.reply), sales?.reply ?? "error");
  await say(userId, L, pack.complete);

  // 8. Reminder: start phrase, then the task, then the time, then save. Due, then delivered once.
  const r1 = await say(userId, L, pack.starts.REMINDER);
  record(L, "reminder", "asks what to remind", !!r1 && r1.sessionOpen, r1?.reply ?? "error");
  const r2 = await say(userId, L, pack.reminderTask);
  record(L, "reminder", "asks when", !!r2 && r2.sessionOpen, r2?.reply ?? "error");
  const r3 = await say(userId, L, pack.reminderTime);
  record(L, "reminder", "reads back the time", !!r3 && r3.sessionOpen, r3?.reply ?? "error");
  await say(userId, L, pack.complete);
  const reminder = await prisma.reminder.findFirst({ where: { userId } });
  record(L, "reminder", "saved", !!reminder && reminder.status === "PENDING", reminder?.text ?? "none");
  if (reminder) {
    await prisma.reminder.update({ where: { id: reminder.id }, data: { dueAt: new Date(Date.now() - 60_000) } });
    const due = await dueReminders(userId);
    record(L, "reminder", "fires when due", due.length === 1, `due=${due.length}`);
    const again = await dueReminders(userId);
    record(L, "reminder", "delivered only once", again.length === 0);
    try {
      const audio = await speak(`Reminder: ${reminder.text}`, L);
      record(L, "reminder", "spoken in the shop's language", audio.length > 1000, `${audio.length} chars of audio`);
    } catch (err) {
      record(L, "reminder", "spoken in the shop's language", false, String(err));
    }
  }

  // 9. Recall: after the sessions above, a similar question finds earlier sessions.
  await flushMemory();
  const memory = await retrieveMemory(userId, `${pack.sales} ${pack.billItems}`);
  record(L, "memory", "recalls earlier sessions", memory.similarSessions.length >= 1, `${memory.similarSessions.length} found`);
  const logs = await prisma.sessionLog.count({ where: { userId } });
  record(L, "memory", "every finished session is stored", logs >= 5, `${logs} stored`);

  // Nothing left open at the end.
  if (await openSession(userId)) await handleSilence(userId, L);
  return A;
}

async function speech(pack: Pack) {
  const L = pack.lang;
  const clips: { key: string; text: string; noise?: number }[] = [
    { key: "start", text: pack.native.start },
    { key: "items", text: pack.native.items },
    { key: "items (noisy)", text: pack.native.items, noise: 0.08 },
    { key: "complete", text: pack.native.complete },
    { key: "abort", text: pack.native.abort },
  ];
  for (const c of clips) {
    try {
      const wavB64 = await speak(c.text, L);
      let wav: Buffer = Buffer.from(wavB64, "base64");
      if (c.noise) wav = addNoise(wav, c.noise) as Buffer;
      const heard = await transcribe(wav, L);
      const score = wer(c.text, heard.transcript);
      record(L, "speech", `${c.key} word error rate`, score <= 0.5, `WER ${(score * 100).toFixed(0)}%  heard "${heard.transcript}"`);
    } catch (err) {
      record(L, "speech", `${c.key} word error rate`, false, String(err));
    }
  }
}

async function main() {
  const phones = PACKS.map((p) => p.phone);
  await cleanup(phones);
  const only = process.env.ACCEPT_LANG as Lang | undefined;
  for (const pack of PACKS) {
    if (only && pack.lang !== only) continue;
    await scenarios(pack);
    await speech(pack);
  }
  await cleanup(phones);
  await prisma.$disconnect();

  const out = fileURLToPath(new URL("./last-run.json", import.meta.url));
  writeFileSync(out, JSON.stringify(checks, null, 2));
  const passed = checks.filter((c) => c.pass).length;
  console.log(`\n${passed}/${checks.length} checks passed. Written to ${out}`);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exitCode = 1;
});
