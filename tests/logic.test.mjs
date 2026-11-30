import assert from "node:assert/strict";
import test from "node:test";
import {
  alternativeSpeech,
  describeAvailability,
  eventOwnedBy,
  findSpeech,
  nearestAlternatives,
  phoneTag,
  sameBooking,
  searchListings,
  zonedDateTime,
} from "../n8n/lib/logic.mjs";

const now = new Date("2026-10-23T15:00:00.000Z"); // 11:00 AM EDT

const rows = [
  { property_id: "HR-101", address: "42 Maple Ave", neighborhood: "Riverside", type: "apartment", bedrooms: 2, price: 1850, status: "for_rent", features: "balcony, parking" },
  { property_id: "HR-104", address: "77 Birch Road", neighborhood: "Oak Hill", type: "house", bedrooms: 4, price: 875000, status: "for_sale", features: "yard" },
  { property_id: "HR-109", address: "301 Lakeview Dr", neighborhood: "Harborview", type: "house", bedrooms: 4, price: 1250000, status: "pending", features: "dock" },
  { property_id: "HR-105", address: "210 Pine Court", neighborhood: "Midtown", type: "apartment", bedrooms: 2, price: 2400, status: "for_rent", features: "gym" },
];

test("search excludes pending and speaks rentals", () => {
  const speech = searchListings(rows, { neighborhood: "Riverside", type: "rent", min_bedrooms: 2 });
  assert.match(speech, /HR-101/);
  assert.doesNotMatch(speech, /HR-109/);
  assert.match(speech, /\$1,850 a month/);
});

test("search relaxes price when nothing matches", () => {
  const speech = searchListings(rows, { type: "rent", max_price: 1700, min_bedrooms: 2 });
  assert.match(speech, /stretch the budget/i);
  assert.match(speech, /HR-101/);
});

test("sunday is closed", () => {
  const speech = describeAvailability("2026-10-25", [], now, "any");
  assert.match(speech, /closed on Sundays/i);
});

test("availability skips a busy morning slot", () => {
  const busy = {
    start: { dateTime: zonedDateTime("2026-10-24", "10:00").toISOString() },
    end: { dateTime: zonedDateTime("2026-10-24", "11:00").toISOString() },
  };
  const speech = describeAvailability("2026-10-24", [busy], now, "morning");
  assert.match(speech, /Tomorrow/);
  assert.doesNotMatch(speech, /10:00 AM/);
  assert.match(speech, /9:00 AM/);
  assert.match(speech, /11:00 AM/);
});

test("same phone and start is an existing booking", () => {
  const start = zonedDateTime("2026-10-24", "11:30");
  const event = {
    id: "evt1",
    description: `${phoneTag("+14155550199")}\nAddress: 42 Maple Ave`,
    start: { dateTime: start.toISOString() },
    end: { dateTime: new Date(start.getTime() + 30 * 60000).toISOString() },
  };
  assert.equal(sameBooking([event], "+14155550199", start)?.id, "evt1");
  assert.equal(eventOwnedBy(event, "+14155550100"), false);
});

test("busy slot offers two alternatives", () => {
  const start = zonedDateTime("2026-10-24", "11:30");
  const event = {
    start: { dateTime: start.toISOString() },
    end: { dateTime: new Date(start.getTime() + 30 * 60000).toISOString() },
  };
  const alts = nearestAlternatives("2026-10-24", [event], start, now);
  assert.equal(alts.length, 2);
  assert.match(alternativeSpeech(alts), /isn't available/i);
});

test("find booking names the reference and the empty case", () => {
  const start = zonedDateTime("2026-10-24", "11:30");
  const event = {
    id: "evt1",
    description: `${phoneTag("+14155550199")}\nAddress: 42 Maple Ave`,
    start: { dateTime: start.toISOString() },
    end: { dateTime: new Date(start.getTime() + 30 * 60000).toISOString() },
  };
  assert.match(findSpeech([event], "+14155550199", now), /Reference evt1/);
  assert.match(findSpeech([], "+14155550199", now), /don't see any upcoming/i);
});

test("a hidden caller number owns no bookings", () => {
  const start = zonedDateTime("2026-10-24", "11:30");
  const event = {
    id: "evt1",
    description: `${phoneTag("+14155550199")}\nAddress: 42 Maple Ave`,
    start: { dateTime: start.toISOString() },
    end: { dateTime: new Date(start.getTime() + 30 * 60000).toISOString() },
  };
  for (const hidden of ["", undefined, null, "anonymous"]) {
    assert.equal(eventOwnedBy(event, hidden), false);
    assert.equal(sameBooking([event], hidden, start), undefined);
    assert.doesNotMatch(findSpeech([event], hidden, now), /evt1|Maple/);
  }
});

test("a number that is only the start of another does not match", () => {
  const event = { description: phoneTag("+14155550199") };
  assert.equal(eventOwnedBy(event, "+1415555019"), false);
  assert.equal(eventOwnedBy(event, "(415) 555-0199"), false);
  assert.equal(eventOwnedBy(event, "+1 415 555 0199"), true);
});
