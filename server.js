import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import { v4 as uuidv4 } from "uuid";

dayjs.extend(utc);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, "data", "db.json");

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function ensureDb() {
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(
      DB_PATH,
      JSON.stringify({ schedules: [], bookings: [], settings: { primaryColor: "#1d4ed8", timezone: "America/Sao_Paulo", language: "pt-BR", productName: "Agendamento Dux" } }, null, 2)
    );
  }
}

function readDb() {
  ensureDb();
  const db = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  db.schedules ??= [];
  db.bookings ??= [];
  db.settings ??= { primaryColor: "#1d4ed8", timezone: "America/Sao_Paulo", language: "pt-BR", productName: "Agendamento Dux" };
  return db;
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function normalizeSlug(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
}

function schedulePublicView(schedule) {
  return {
    id: schedule.id,
    hostName: schedule.hostName,
    title: schedule.title,
    description: schedule.description,
    slug: schedule.slug,
    durationMinutes: schedule.durationMinutes,
    mode: schedule.mode,
    capacity: schedule.capacity,
    expiresAt: schedule.expiresAt,
    active: schedule.active,
  };
}

function generateSlots(schedule, bookings) {
  if (!schedule.active) return [];
  const now = dayjs();
  const maxRangeDays = 60;
  const endBoundary = schedule.expiresAt ? dayjs(schedule.expiresAt).endOf("day") : now.add(maxRangeDays, "day").endOf("day");

  const [startHour, startMinute] = schedule.startTime.split(":").map(Number);
  const [endHour, endMinute] = schedule.endTime.split(":").map(Number);
  const slots = [];
  let cursor = now.startOf("day");

  while (cursor.isBefore(endBoundary) || cursor.isSame(endBoundary, "day")) {
    if (schedule.daysOfWeek.includes(cursor.day())) {
      let slotStart = cursor.hour(startHour).minute(startMinute).second(0).millisecond(0);
      const dayEnd = cursor.hour(endHour).minute(endMinute).second(0).millisecond(0);
      while (slotStart.add(schedule.durationMinutes, "minute").isBefore(dayEnd) || slotStart.add(schedule.durationMinutes, "minute").isSame(dayEnd)) {
        if (slotStart.isAfter(now)) {
          const slotKey = slotStart.toISOString();
          const bookedCount = bookings.filter((b) => b.slotStart === slotKey).length;
          const limit = schedule.mode === "group" ? schedule.capacity : 1;
          const remaining = Math.max(0, limit - bookedCount);
          slots.push({
            start: slotKey,
            end: slotStart.add(schedule.durationMinutes, "minute").toISOString(),
            bookedCount,
            remaining,
            status: remaining <= 0 ? "full" : "available",
            available: remaining > 0,
          });
        }
        slotStart = slotStart.add(schedule.durationMinutes, "minute");
      }
    }
    cursor = cursor.add(1, "day");
  }
  return slots;
}

function toIcsDate(dateIso) {
  return dayjs(dateIso).utc().format("YYYYMMDDTHHmmss") + "Z";
}

app.get("/api/settings", (_req, res) => {
  const db = readDb();
  res.json(db.settings);
});

app.put("/api/settings", (req, res) => {
  const db = readDb();
  const { primaryColor, timezone, language, productName } = req.body;
  db.settings = {
    ...db.settings,
    primaryColor: primaryColor || db.settings.primaryColor,
    timezone: timezone || db.settings.timezone,
    language: language || db.settings.language,
    productName: productName || db.settings.productName,
  };
  writeDb(db);
  res.json(db.settings);
});

app.get("/api/schedules", (_req, res) => {
  const db = readDb();
  const list = db.schedules.map((s) => {
    const bookings = db.bookings.filter((b) => b.scheduleId === s.id);
    return {
      ...schedulePublicView(s),
      totalBookings: bookings.length,
      publicUrl: `/agendar/${s.slug}`,
    };
  });
  res.json({ schedules: list });
});

app.post("/api/schedules", (req, res) => {
  const { hostName, hostEmail, title, description, slug, daysOfWeek, startTime, endTime, durationMinutes, expiresAt, mode, capacity } = req.body;
  if (!hostName || !title || !slug || !Array.isArray(daysOfWeek) || daysOfWeek.length === 0) {
    return res.status(400).json({ message: "Preencha os campos obrigatórios para criar sua agenda." });
  }
  const db = readDb();
  const cleanSlug = normalizeSlug(slug);
  if (!cleanSlug) return res.status(400).json({ message: "Link público inválido." });
  if (db.schedules.some((s) => s.slug === cleanSlug)) return res.status(409).json({ message: "Este link já está em uso." });

  const schedule = {
    id: uuidv4(),
    hostName,
    hostEmail: hostEmail || null,
    title,
    description: description || "",
    slug: cleanSlug,
    daysOfWeek: daysOfWeek.map(Number),
    startTime,
    endTime,
    durationMinutes: Number(durationMinutes || 30),
    expiresAt: expiresAt || null,
    mode: mode === "group" ? "group" : "individual",
    capacity: mode === "group" ? Number(capacity || 10) : 1,
    active: true,
    createdAt: new Date().toISOString(),
  };
  db.schedules.push(schedule);
  writeDb(db);
  res.status(201).json({ schedule: schedulePublicView(schedule), publicUrl: `/agendar/${schedule.slug}` });
});

app.post("/api/schedules/:id/duplicate", (req, res) => {
  const db = readDb();
  const original = db.schedules.find((s) => s.id === req.params.id);
  if (!original) return res.status(404).json({ message: "Agenda não encontrada." });
  let candidate = `${original.slug}-copia`;
  let i = 2;
  while (db.schedules.some((s) => s.slug === candidate)) {
    candidate = `${original.slug}-copia-${i++}`;
  }
  const copy = { ...original, id: uuidv4(), slug: candidate, title: `${original.title} (cópia)`, createdAt: new Date().toISOString() };
  db.schedules.push(copy);
  writeDb(db);
  res.status(201).json({ schedule: schedulePublicView(copy), publicUrl: `/agendar/${copy.slug}` });
});

app.patch("/api/schedules/:id", (req, res) => {
  const db = readDb();
  const schedule = db.schedules.find((s) => s.id === req.params.id);
  if (!schedule) return res.status(404).json({ message: "Agenda não encontrada." });
  const allowed = ["title", "description", "active", "capacity"];
  for (const key of allowed) {
    if (key in req.body) schedule[key] = req.body[key];
  }
  writeDb(db);
  res.json({ schedule: schedulePublicView(schedule) });
});

app.get("/api/schedules/:id/bookings", (req, res) => {
  const db = readDb();
  const schedule = db.schedules.find((s) => s.id === req.params.id);
  if (!schedule) return res.status(404).json({ message: "Agenda não encontrada." });
  const participants = db.bookings
    .filter((b) => b.scheduleId === schedule.id)
    .map((b) => ({ id: b.id, slotStart: b.slotStart, name: b.name, email: b.email, note: b.note }));
  res.json({ participants });
});

app.get("/api/schedules/:slug", (req, res) => {
  const db = readDb();
  const schedule = db.schedules.find((s) => s.slug === req.params.slug);
  if (!schedule) return res.status(404).json({ message: "Agenda não encontrada." });
  if (!schedule.active) return res.status(410).json({ message: "Esta agenda está desativada no momento." });
  if (schedule.expiresAt && dayjs().isAfter(dayjs(schedule.expiresAt).endOf("day"))) return res.status(410).json({ message: "Este link expirou." });

  const bookings = db.bookings.filter((b) => b.scheduleId === schedule.id);
  const slots = generateSlots(schedule, bookings);
  res.json({ schedule: schedulePublicView(schedule), slots });
});

app.post("/api/schedules/:slug/book", (req, res) => {
  const { name, email, note, slotStart, reminder } = req.body;
  if (!name || !email || !slotStart) return res.status(400).json({ message: "Informe nome, e-mail e horário para confirmar." });

  const db = readDb();
  const schedule = db.schedules.find((s) => s.slug === req.params.slug);
  if (!schedule || !schedule.active) return res.status(404).json({ message: "Agenda indisponível." });

  const scheduleBookings = db.bookings.filter((b) => b.scheduleId === schedule.id);
  const slots = generateSlots(schedule, scheduleBookings);
  const selected = slots.find((slot) => slot.start === slotStart);
  if (!selected || !selected.available) return res.status(409).json({ message: "Horário indisponível ou agenda cheia." });

  const booking = {
    id: uuidv4(),
    scheduleId: schedule.id,
    slotStart: selected.start,
    slotEnd: selected.end,
    name,
    email,
    note: note || "",
    reminder: Boolean(reminder),
    createdAt: new Date().toISOString(),
  };
  db.bookings.push(booking);
  writeDb(db);

  res.status(201).json({ message: "Agendamento confirmado! Tudo certo ✅", booking, icsUrl: `/api/bookings/${booking.id}/ics` });
});

app.get("/api/bookings/:id/ics", (req, res) => {
  const db = readDb();
  const booking = db.bookings.find((b) => b.id === req.params.id);
  if (!booking) return res.status(404).send("Reserva não encontrada.");
  const schedule = db.schedules.find((s) => s.id === booking.scheduleId);
  if (!schedule) return res.status(404).send("Agenda não encontrada.");

  const uid = `${booking.id}@agendamentodux.app`;
  const ics = `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//AgendamentoDux//Agendamento//PT-BR\nCALSCALE:GREGORIAN\nBEGIN:VEVENT\nUID:${uid}\nDTSTAMP:${toIcsDate(booking.createdAt)}\nDTSTART:${toIcsDate(booking.slotStart)}\nDTEND:${toIcsDate(booking.slotEnd)}\nSUMMARY:${schedule.title}\nDESCRIPTION:${(schedule.description || "").replace(/\n/g, " ")}\nEND:VEVENT\nEND:VCALENDAR`;

  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename=agendamento-dux-${booking.id}.ics`);
  res.send(ics);
});

app.get("/agendar/:slug", (_req, res) => res.sendFile(path.join(__dirname, "public", "guest.html")));

app.listen(PORT, () => console.log(`Agendamento Dux rodando em http://localhost:${PORT}`));
