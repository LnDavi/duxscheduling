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

function readDb() {
  return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function normalizeSlug(value) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
}

function generateSlots(schedule, bookings) {
  const now = dayjs();
  const maxRangeDays = 60;
  const endBoundary = schedule.expiresAt
    ? dayjs(schedule.expiresAt).endOf("day")
    : now.add(maxRangeDays, "day").endOf("day");

  const [startHour, startMinute] = schedule.startTime.split(":").map(Number);
  const [endHour, endMinute] = schedule.endTime.split(":").map(Number);
  const slots = [];

  let cursor = now.startOf("day");
  while (cursor.isBefore(endBoundary) || cursor.isSame(endBoundary, "day")) {
    const weekday = cursor.day();
    if (schedule.daysOfWeek.includes(weekday)) {
      let slotStart = cursor.hour(startHour).minute(startMinute).second(0).millisecond(0);
      const dayEnd = cursor.hour(endHour).minute(endMinute).second(0).millisecond(0);

      while (slotStart.add(schedule.durationMinutes, "minute").isBefore(dayEnd) || slotStart.add(schedule.durationMinutes, "minute").isSame(dayEnd)) {
        if (slotStart.isAfter(now)) {
          const slotKey = slotStart.toISOString();
          const bookedCount = bookings.filter((b) => b.slotStart === slotKey).length;
          const remaining =
            schedule.mode === "individual"
              ? Math.max(0, 1 - bookedCount)
              : Math.max(0, schedule.capacity - bookedCount);

          slots.push({
            start: slotKey,
            end: slotStart.add(schedule.durationMinutes, "minute").toISOString(),
            bookedCount,
            remaining,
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

app.post("/api/schedules", (req, res) => {
  const {
    hostName,
    hostEmail,
    title,
    description,
    slug,
    daysOfWeek,
    startTime,
    endTime,
    durationMinutes,
    expiresAt,
    mode,
    capacity,
  } = req.body;

  if (!hostName || !title || !slug || !Array.isArray(daysOfWeek) || daysOfWeek.length === 0) {
    return res.status(400).json({ message: "Dados obrigatórios ausentes." });
  }

  const cleanSlug = normalizeSlug(slug);
  if (!cleanSlug) {
    return res.status(400).json({ message: "Slug inválido." });
  }

  const db = readDb();
  if (db.schedules.some((s) => s.slug === cleanSlug)) {
    return res.status(409).json({ message: "Este link já existe, escolha outro slug." });
  }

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
    durationMinutes: Number(durationMinutes),
    expiresAt: expiresAt || null,
    mode: mode === "group" ? "group" : "individual",
    capacity: mode === "group" ? Number(capacity || 10) : 1,
    createdAt: new Date().toISOString(),
  };

  db.schedules.push(schedule);
  writeDb(db);

  res.status(201).json({
    schedule,
    publicUrl: `/agendar/${schedule.slug}`,
  });
});

app.get("/api/schedules/:slug", (req, res) => {
  const db = readDb();
  const schedule = db.schedules.find((s) => s.slug === req.params.slug);

  if (!schedule) {
    return res.status(404).json({ message: "Agenda não encontrada." });
  }

  if (schedule.expiresAt && dayjs().isAfter(dayjs(schedule.expiresAt).endOf("day"))) {
    return res.status(410).json({ message: "Este link expirou." });
  }

  const bookings = db.bookings.filter((b) => b.scheduleId === schedule.id);
  const slots = generateSlots(schedule, bookings);

  res.json({
    schedule: {
      id: schedule.id,
      hostName: schedule.hostName,
      title: schedule.title,
      description: schedule.description,
      slug: schedule.slug,
      durationMinutes: schedule.durationMinutes,
      mode: schedule.mode,
      capacity: schedule.capacity,
      expiresAt: schedule.expiresAt,
    },
    slots,
  });
});

app.post("/api/schedules/:slug/book", (req, res) => {
  const { name, email, note, slotStart } = req.body;
  if (!name || !email || !slotStart) {
    return res.status(400).json({ message: "Nome, e-mail e horário são obrigatórios." });
  }

  const db = readDb();
  const schedule = db.schedules.find((s) => s.slug === req.params.slug);
  if (!schedule) {
    return res.status(404).json({ message: "Agenda não encontrada." });
  }

  const scheduleBookings = db.bookings.filter((b) => b.scheduleId === schedule.id);
  const slots = generateSlots(schedule, scheduleBookings);
  const selected = slots.find((slot) => slot.start === slotStart);

  if (!selected || !selected.available) {
    return res.status(409).json({ message: "Horário indisponível." });
  }

  const booking = {
    id: uuidv4(),
    scheduleId: schedule.id,
    slotStart: selected.start,
    slotEnd: selected.end,
    name,
    email,
    note: note || "",
    createdAt: new Date().toISOString(),
  };

  db.bookings.push(booking);
  writeDb(db);

  res.status(201).json({
    message: "Reserva confirmada com sucesso!",
    booking,
    icsUrl: `/api/bookings/${booking.id}/ics`,
  });
});

app.get("/api/bookings/:id/ics", (req, res) => {
  const db = readDb();
  const booking = db.bookings.find((b) => b.id === req.params.id);
  if (!booking) {
    return res.status(404).send("Booking não encontrado.");
  }

  const schedule = db.schedules.find((s) => s.id === booking.scheduleId);
  if (!schedule) {
    return res.status(404).send("Agenda não encontrada.");
  }

  const uid = `${booking.id}@agendamentodux.app`;
  const ics = `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//AgendamentoDux//Agendamento//PT-BR\nCALSCALE:GREGORIAN\nBEGIN:VEVENT\nUID:${uid}\nDTSTAMP:${toIcsDate(booking.createdAt)}\nDTSTART:${toIcsDate(booking.slotStart)}\nDTEND:${toIcsDate(booking.slotEnd)}\nSUMMARY:${schedule.title}\nDESCRIPTION:${(schedule.description || "").replace(/\n/g, " ")}\nEND:VEVENT\nEND:VCALENDAR`;

  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename=agendamento-dux-${booking.id}.ics`);
  res.send(ics);
});

app.get("/agendar/:slug", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "guest.html"));
});

app.listen(PORT, () => {
  console.log(`Agendamento Dux rodando em http://localhost:${PORT}`);
});
