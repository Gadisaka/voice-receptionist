const TZ = "America/New_York";
const OPEN_MIN = 9 * 60;
const CLOSE_MIN = 18 * 60;
const SLOT_MIN = 30;

export function digits(value) {
  return String(value ?? "").replace(/\D/g, "");
}

export function phoneTag(phone) {
  return `PHONE: ${String(phone ?? "").trim()}`;
}

export function eventOwnedBy(event, phone) {
  // A hidden or missing caller number owns nothing. Matching on the text
  // "PHONE: " alone would hand that caller every booking on the calendar.
  const wanted = digits(phone);
  if (!wanted) return false;
  const description = String(event?.description ?? "");
  const match = description.match(/PHONE:\s*([+\d\s()-]+)/);
  return Boolean(match && digits(match[1]) === wanted);
}

function partsInZone(date, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const map = {};
  for (const part of fmt.formatToParts(date)) map[part.type] = part.value;
  if (map.hour === "24") map.hour = "00";
  return map;
}

export function offsetMinutes(date, timeZone = TZ) {
  const map = partsInZone(date, timeZone);
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour),
    Number(map.minute),
    Number(map.second),
  );
  return Math.round((asUtc - date.getTime()) / 60000);
}

export function zonedDateTime(dateStr, timeStr, timeZone = TZ) {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hour, minute] = timeStr.split(":").map(Number);
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const offset = offsetMinutes(guess, timeZone);
  const instant = new Date(guess.getTime() - offset * 60000);
  const corrected = offsetMinutes(instant, timeZone);
  if (corrected !== offset) return new Date(guess.getTime() - corrected * 60000);
  return instant;
}

export function formatDateKey(date, timeZone = TZ) {
  const map = partsInZone(date, timeZone);
  return `${map.year}-${map.month}-${map.day}`;
}

export function minutesOfDay(date, timeZone = TZ) {
  const map = partsInZone(date, timeZone);
  return Number(map.hour) * 60 + Number(map.minute);
}

export function weekdayShort(date, timeZone = TZ) {
  return partsInZone(date, timeZone).weekday;
}

export function weekdayLong(date, timeZone = TZ) {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(date);
}

export function speakClock(date, timeZone = TZ) {
  const map = partsInZone(date, timeZone);
  let hour = Number(map.hour);
  const minute = Number(map.minute);
  const suffix = hour >= 12 ? "PM" : "AM";
  hour = hour % 12 || 12;
  const mm = minute === 0 ? "00" : String(minute).padStart(2, "0");
  return `${hour}:${mm} ${suffix}`;
}

export function parseStart(value, timeZone = TZ) {
  if (!value) return null;
  const text = String(value).trim();
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(text)) return new Date(text);
  const match = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  if (!match) return null;
  return zonedDateTime(match[1], match[2], timeZone);
}

function money(listing) {
  const price = Number(listing.price);
  const formatted = Number.isFinite(price) ? price.toLocaleString("en-US") : String(listing.price);
  return listing.status === "for_rent" ? `$${formatted} a month` : `$${formatted}`;
}

function listingSentence(listing) {
  const beds = Number(listing.bedrooms);
  const bedLabel = beds === 1 ? "1-bedroom" : `${beds}-bedroom`;
  const features = String(listing.features ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const featureText = features.length ? ` with ${features.slice(0, 2).join(" and ")}` : "";
  return `${listing.property_id}, a ${bedLabel} ${listing.type} in ${listing.neighborhood} for ${money(listing)}${featureText}`;
}

function statusFor(type) {
  const value = String(type ?? "").toLowerCase();
  if (value === "rent" || value === "for_rent") return "for_rent";
  if (value === "sale" || value === "buy" || value === "for_sale") return "for_sale";
  return "";
}

function matches(listing, args, { relaxPrice = false, ignoreArea = false } = {}) {
  if (!listing.property_id) return false;
  if (listing.status === "pending" && !args.include_pending) return false;
  const wantedStatus = statusFor(args.type);
  if (wantedStatus && listing.status !== wantedStatus) return false;
  if (!ignoreArea && args.neighborhood) {
    const area = String(args.neighborhood).toLowerCase();
    if (!String(listing.neighborhood ?? "").toLowerCase().includes(area)) return false;
  }
  if (args.min_bedrooms != null && args.min_bedrooms !== "" && Number(listing.bedrooms) < Number(args.min_bedrooms)) {
    return false;
  }
  if (args.max_price != null && args.max_price !== "") {
    const cap = Number(args.max_price) * (relaxPrice ? 1.15 : 1);
    if (Number(listing.price) > cap) return false;
  }
  return true;
}

export function searchListings(rows, args = {}) {
  const listings = rows.filter((row) => row && row.property_id);
  let found = listings.filter((row) => matches(row, args));
  let prefix = "";
  if (!found.length && args.max_price) {
    found = listings.filter((row) => matches(row, args, { relaxPrice: true }));
    if (found.length) prefix = "I don't have an exact match. If we stretch the budget a little, ";
  }
  if (!found.length && args.neighborhood) {
    found = listings.filter((row) => matches(row, args, { ignoreArea: true, relaxPrice: true }));
    if (found.length) prefix = "I don't have that in the neighborhood you asked for. Nearby, ";
  }
  if (!found.length) return "I couldn't find a listing that matches. I can try another neighborhood or a different budget.";
  const top = found.slice(0, 3);
  const count = top.length === 1 ? "1 option" : `${top.length} options`;
  const lead = prefix || `I found ${count}. `;
  const body = top.map(listingSentence).join(". ");
  return `${lead}${prefix ? "" : ""}${body}.`.replace("..", ".");
}

function eventInterval(event, timeZone = TZ) {
  const startRaw = event?.start?.dateTime || event?.start?.date;
  const endRaw = event?.end?.dateTime || event?.end?.date;
  if (!startRaw || !endRaw) return null;
  if (event.start?.date && !event.start?.dateTime) {
    const start = zonedDateTime(event.start.date, "00:00", timeZone);
    const end = zonedDateTime(event.end.date, "00:00", timeZone);
    return { start, end };
  }
  return { start: new Date(startRaw), end: new Date(endRaw) };
}

function overlaps(start, end, events, timeZone = TZ) {
  return events.some((event) => {
    const interval = eventInterval(event, timeZone);
    if (!interval) return false;
    return start < interval.end && end > interval.start;
  });
}

export function freeSlots(dateStr, events, now, { preference = "any", limit = 4, timeZone = TZ } = {}) {
  const nowKey = formatDateKey(now, timeZone);
  const slots = [];
  for (let minute = OPEN_MIN; minute + SLOT_MIN <= CLOSE_MIN; minute += SLOT_MIN) {
    const hh = String(Math.floor(minute / 60)).padStart(2, "0");
    const mm = String(minute % 60).padStart(2, "0");
    const start = zonedDateTime(dateStr, `${hh}:${mm}`, timeZone);
    const end = new Date(start.getTime() + SLOT_MIN * 60000);
    if (dateStr === nowKey && start <= now) continue;
    if (overlaps(start, end, events, timeZone)) continue;
    const hour = Math.floor(minute / 60);
    if (preference === "morning" && hour >= 12) continue;
    if (preference === "afternoon" && hour < 12) continue;
    slots.push({ start, end, label: speakClock(start, timeZone) });
  }
  return slots.slice(0, limit);
}

function dayPhrase(dateStr, now, timeZone = TZ) {
  const tomorrow = formatDateKey(new Date(now.getTime() + 24 * 60 * 60 * 1000), timeZone);
  const sample = zonedDateTime(dateStr, "12:00", timeZone);
  if (dateStr === formatDateKey(now, timeZone)) return "Today";
  if (dateStr === tomorrow) return "Tomorrow";
  return `On ${weekdayLong(sample, timeZone)}`;
}

function joinLabels(labels) {
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

export function describeAvailability(dateStr, events, now, preference = "any", timeZone = TZ) {
  const day = zonedDateTime(dateStr, "12:00", timeZone);
  if (Number.isNaN(day.getTime())) return "I need a date in year-month-day form before I can check the calendar.";
  const todayKey = formatDateKey(now, timeZone);
  if (dateStr < todayKey) return "That date has already passed. I can check another day this month.";
  const horizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  if (dateStr > formatDateKey(horizon, timeZone)) return "I can only book viewings within the next 30 days.";
  if (weekdayShort(day, timeZone) === "Sun") return "We're closed on Sundays. I can check Monday through Saturday.";
  const wanted = preference === "morning" || preference === "afternoon" ? preference : "any";
  let slots = freeSlots(dateStr, events, now, { preference: wanted, timeZone });
  if (!slots.length && wanted !== "any") {
    const other = freeSlots(dateStr, events, now, { preference: "any", timeZone });
    if (!other.length) return `${dayPhrase(dateStr, now, timeZone)} is fully booked. I can check another day.`;
    return `I don't have a ${wanted} time. ${dayPhrase(dateStr, now, timeZone)} I have ${joinLabels(other.slice(0, 4).map((slot) => slot.label))}.`;
  }
  if (!slots.length) return `${dayPhrase(dateStr, now, timeZone)} is fully booked. I can check another day.`;
  return `${dayPhrase(dateStr, now, timeZone)} I have ${joinLabels(slots.map((slot) => slot.label))}.`;
}

export function nearestAlternatives(dateStr, events, requestedStart, now, timeZone = TZ) {
  const all = freeSlots(dateStr, events, now, { preference: "any", limit: 20, timeZone });
  return all
    .map((slot) => ({ ...slot, distance: Math.abs(slot.start.getTime() - requestedStart.getTime()) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 2);
}

export function sameBooking(events, phone, start) {
  return events.find((event) => {
    if (!eventOwnedBy(event, phone)) return false;
    const interval = eventInterval(event);
    if (!interval) return false;
    return Math.abs(interval.start.getTime() - start.getTime()) < 60 * 1000;
  });
}

export function bookingSpeech({ start, address, emailed, timeZone = TZ }) {
  const when = `${weekdayLong(start, timeZone)} at ${speakClock(start, timeZone)}`;
  const place = address ? ` at ${address}` : "";
  const confirm = emailed ? " I've sent a confirmation." : "";
  return `You're booked for ${when}${place}.${confirm}`;
}

export function alternativeSpeech(slots) {
  if (!slots.length) return "That time isn't available, and I don't have another opening that day.";
  const labels = joinLabels(slots.map((slot) => slot.label));
  return slots.length === 1
    ? `That time isn't available. I can do ${labels}.`
    : `That time isn't available. I can do ${labels}.`;
}

export function findSpeech(events, phone, now, timeZone = TZ) {
  if (!digits(phone)) {
    return "Your number is hidden, so I can't look up bookings on this call. I can have an agent call you back.";
  }
  const upcoming = events
    .filter((event) => eventOwnedBy(event, phone))
    .map((event) => ({ event, interval: eventInterval(event, timeZone) }))
    .filter((item) => item.interval && item.interval.end > now)
    .sort((a, b) => a.interval.start - b.interval.start);
  if (!upcoming.length) return "I don't see any upcoming viewings on this number. I can book one if you'd like.";
  return upcoming
    .map(({ event, interval }) => {
      const address = String(event.description ?? "").match(/Address:\s*(.+)/)?.[1]?.trim();
      const place = address ? ` at ${address}` : "";
      return `${weekdayLong(interval.start, timeZone)} at ${speakClock(interval.start, timeZone)}${place}. Reference ${event.id}`;
    })
    .join(". ")
    .replace(/^/, upcoming.length === 1 ? "You have a viewing on " : "You have these viewings: ");
}

export function listingById(rows, propertyId) {
  return rows.find((row) => String(row.property_id).toLowerCase() === String(propertyId ?? "").toLowerCase());
}
