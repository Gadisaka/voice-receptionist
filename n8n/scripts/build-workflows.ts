import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const logic = readFileSync(path.join(root, "n8n/lib/logic.mjs"), "utf8").replace(/^export /gm, "");
const outDir = path.join(root, "n8n/workflows");

type Node = Record<string, unknown>;

function nodeId(name: string) {
  const hex = createHash("sha1").update(name).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function cred(type: string, name: string) {
  return { [type]: { id: `__CRED__${name}`, name } };
}

function base(name: string, type: string, typeVersion: number, parameters: unknown, extras: Node = {}): Node {
  return {
    id: nodeId(name),
    name,
    type,
    typeVersion,
    position: [0, 0],
    parameters,
    ...extras,
  };
}

function js(name: string, source: string, mode = "runOnceForAllItems", withLogic = true) {
  return base(name, "n8n-nodes-base.code", 2, {
    mode,
    language: "javaScript",
    jsCode: withLogic ? `${logic}\n\n${source}` : source,
  });
}

function trigger(name = "Start") {
  return base(name, "n8n-nodes-base.executeWorkflowTrigger", 1.1, {
    inputSource: "passthrough",
  });
}

function sheetsRead(name: string) {
  return base(
    name,
    "n8n-nodes-base.googleSheets",
    4.5,
    {
      authentication: "oAuth2",
      resource: "sheet",
      operation: "read",
      documentId: { __rl: true, mode: "id", value: "__LISTINGS_SHEET_ID__" },
      sheetName: {
        __rl: true,
        mode: "name",
        value: "={{ $('Sheet tabs').item.json.sheets[0].properties.title }}",
      },
      options: {},
    },
    { credentials: cred("googleSheetsOAuth2Api", "Google Sheets account") },
  );
}

function sheetTabs(name = "Sheet tabs") {
  return base(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method: "GET",
      url: "https://sheets.googleapis.com/v4/spreadsheets/__LISTINGS_SHEET_ID__?fields=sheets.properties.title",
      authentication: "predefinedCredentialType",
      nodeCredentialType: "googleSheetsOAuth2Api",
      options: {},
    },
    { credentials: cred("googleSheetsOAuth2Api", "Google Sheets account") },
  );
}

function calendar(name: string, parameters: unknown, alwaysOutput = false) {
  return base(name, "n8n-nodes-base.googleCalendar", 1.3, parameters, {
    credentials: cred("googleCalendarOAuth2Api", "Google Calendar account"),
    alwaysOutputData: alwaysOutput,
    onError: "continueRegularOutput",
  });
}

const calendarId = { __rl: true, mode: "id", value: "__GOOGLE_CALENDAR_ID__" };

function link(from: string, to: string | string[], output = 0) {
  const targets = Array.isArray(to) ? to : [to];
  return { from, output, targets };
}

function connections(links: { from: string; output?: number; targets: string[] }[]) {
  const map: Record<string, { main: { node: string; type: string; index: number }[][] }> = {};
  for (const item of links) {
    const output = item.output ?? 0;
    map[item.from] ??= { main: [] };
    while (map[item.from].main.length <= output) map[item.from].main.push([]);
    for (const target of item.targets) {
      map[item.from].main[output].push({ node: target, type: "main", index: 0 });
    }
  }
  return map;
}

function layout(nodes: Node[]) {
  nodes.forEach((node, index) => {
    node.position = [260 * (index % 4), 220 * Math.floor(index / 4)];
  });
  return nodes;
}

function workflow(name: string, nodes: Node[], links: { from: string; output?: number; targets: string[] }[]) {
  const settings: Record<string, string> = { executionOrder: "v1" };
  if (!name.startsWith("99")) settings.errorWorkflow = "__WF__99 Error handler";
  return { name, nodes: layout(nodes), connections: connections(links), settings };
}

function equalsRule(key: string, right: string) {
  return {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [
        {
          id: key,
          leftValue: "={{ $json.toolName }}",
          rightValue: right,
          operator: { type: "string", operation: "equals" },
        },
      ],
      combinator: "and",
    },
    renameOutput: true,
    outputKey: key,
  };
}

function ifTrue(expression: string) {
  return {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
      conditions: [
        {
          id: "flag",
          leftValue: expression,
          rightValue: true,
          operator: { type: "boolean", operation: "true", singleValue: true },
        },
      ],
      combinator: "and",
    },
    options: {},
  };
}

const passThrough = `
const item = $input.first().json;
return [{ json: { toolCallId: item.toolCallId, result: item.result || "Sorry, something went wrong. I can have an agent call you back." } }];
`;

const searchCode = `
const trigger = $('Start').first().json;
const rows = $input.all().map((item) => item.json).filter((row) => row.property_id);
return [{ json: { toolCallId: trigger.toolCallId, result: searchListings(rows, trigger.args || {}) } }];
`;

const prepareAvailability = `
const trigger = $input.first().json;
const date = String(trigger.args?.date || "");
if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) {
  return [{ json: { toolCallId: trigger.toolCallId, blocked: true, result: "I need a date in year-month-day form before I can check the calendar." } }];
}
return [{ json: { toolCallId: trigger.toolCallId, blocked: false, date, preference: trigger.args?.time_preference || "any", timeMin: date + "T00:00:00", timeMax: date + "T23:59:59" } }];
`;

const formatAvailability = `
const prep = $('Prepare availability').first().json;
const events = $input.all().map((item) => item.json).filter((event) => event && (event.id || event.start));
return [{ json: { toolCallId: prep.toolCallId, result: describeAvailability(prep.date, events, new Date(), prep.preference || "any") } }];
`;

const prepareBooking = `
const trigger = $('Start').first().json;
const args = trigger.args || {};
const rows = $input.all().map((item) => item.json).filter((row) => row.property_id);
const listing = listingById(rows, args.property_id);
if (!listing) {
  return [{ json: { blocked: true, toolCallId: trigger.toolCallId, result: "I couldn't find that property. Tell me the area and I can search again." } }];
}
if (listing.status === "pending") {
  return [{ json: { blocked: true, toolCallId: trigger.toolCallId, result: listing.address + " is already pending, so I can't book a viewing. I can look for something similar." } }];
}
const start = parseStart(args.start_time);
if (!start || Number.isNaN(start.getTime())) {
  return [{ json: { blocked: true, toolCallId: trigger.toolCallId, result: "I need a date and time before I can book that viewing." } }];
}
const fullName = String(args.full_name || "").trim();
if (!fullName) {
  return [{ json: { blocked: true, toolCallId: trigger.toolCallId, result: "I need a name before I can book the viewing." } }];
}
const date = formatDateKey(start);
const end = new Date(start.getTime() + 30 * 60000);
const description = [
  phoneTag(trigger.callerPhone || ""),
  "Property: " + listing.property_id,
  "Address: " + listing.address + ", " + listing.neighborhood,
  args.budget ? "Budget: " + args.budget : "",
  args.move_timeline ? "Timeline: " + args.move_timeline : "",
  args.lead_intent ? "Intent: " + args.lead_intent : "",
  "booked_by: ai-receptionist",
].filter(Boolean).join("\\n");
return [{
  json: {
    blocked: false,
    toolCallId: trigger.toolCallId,
    callerPhone: trigger.callerPhone || "",
    fullName,
    email: args.email || "",
    budget: args.budget || "",
    moveTimeline: args.move_timeline || "",
    leadIntent: String(args.lead_intent || "").toLowerCase(),
    propertyId: listing.property_id,
    address: listing.address,
    date,
    start: start.toISOString(),
    end: end.toISOString(),
    timeMin: date + "T00:00:00",
    timeMax: date + "T23:59:59",
    summary: "Viewing — " + listing.property_id + " — " + fullName,
    location: listing.address + ", " + listing.neighborhood,
    description,
  },
}];
`;

const decideBooking = `
const prep = $('Prepare booking').first().json;
const events = $input.all().map((item) => item.json).filter((event) => event && (event.id || event.start));
const start = new Date(prep.start);
const now = new Date();
if (sameBooking(events, prep.callerPhone, start)) {
  return [{ json: { ...prep, shouldBook: false, result: bookingSpeech({ start, address: prep.address, emailed: Boolean(prep.email) }) } }];
}
const day = zonedDateTime(prep.date, "12:00");
if (weekdayShort(day) === "Sun") {
  return [{ json: { ...prep, shouldBook: false, result: "We're closed on Sundays. I can check Monday through Saturday." } }];
}
const minutes = minutesOfDay(start);
const horizon = formatDateKey(new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000));
let reason = "";
if (prep.date > horizon) reason = "I can only book viewings within the next 30 days.";
else if (start.getTime() <= now.getTime()) reason = "That time has already passed.";
else if (minutes < 9 * 60 || minutes + 30 > 18 * 60) reason = "Viewings are between 9:00 AM and 6:00 PM.";
const slots = freeSlots(prep.date, events, now, { preference: "any", limit: 20 });
const open = slots.some((slot) => Math.abs(slot.start.getTime() - start.getTime()) < 60 * 1000);
if (!reason && open) return [{ json: { ...prep, shouldBook: true } }];
const alts = nearestAlternatives(prep.date, events, start, now);
const extra = alts.length ? alternativeSpeech(alts).replace(/^That time isn't available\\.\\s*/, "") : "I don't have another opening that day.";
const result = reason ? reason + " " + extra : alternativeSpeech(alts);
return [{ json: { ...prep, shouldBook: false, result } }];
`;

const hubspotPlan = `
const prep = $('Decide booking').first().json;
const search = $input.first().json || {};
const contact = Array.isArray(search.results) ? search.results[0] : undefined;
const parts = String(prep.fullName || "").trim().split(/\\s+/);
const properties = {
  firstname: parts[0] || prep.fullName,
  lastname: parts.slice(1).join(" ") || parts[0] || prep.fullName,
  phone: prep.callerPhone,
  lead_source: "AI Voice Receptionist",
};
if (prep.email) properties.email = prep.email;
if (prep.budget) properties.budget = String(prep.budget);
if (prep.moveTimeline) properties.move_timeline = String(prep.moveTimeline);
if (["rent", "buy", "sell", "other"].includes(prep.leadIntent)) properties.lead_intent = prep.leadIntent;
const body = { properties };
if (contact && contact.id) {
  return [{ json: { ...prep, hubspotUrl: "https://api.hubapi.com/crm/v3/objects/contacts/" + contact.id, hubspotMethod: "PATCH", hubspotBody: body } }];
}
return [{ json: { ...prep, hubspotUrl: "https://api.hubapi.com/crm/v3/objects/contacts", hubspotMethod: "POST", hubspotBody: body } }];
`;

const bookingSpoken = `
const prep = $('Decide booking').first().json;
const result = bookingSpeech({ start: new Date(prep.start), address: prep.address, emailed: Boolean(prep.email) });
return [{
  json: {
    toolCallId: prep.toolCallId,
    result,
    email: prep.email || "",
    emailSubject: "Your Haven Realty viewing",
    emailBody: result + "\\n\\n" + prep.location,
  },
}];
`;

const keepSpoken = `
let item = $input.first().json || {};
if (!item.result) {
  try { item = $('Booking spoken').first().json; } catch (error) { item = item; }
}
if (!item.result) {
  try { item = $('Cancel note').first().json; } catch (error) { item = item; }
}
return [{ json: { toolCallId: item.toolCallId, result: item.result || "Sorry, something went wrong. I can have an agent call you back." } }];
`;

const findWindow = `
const trigger = $input.first().json;
const now = new Date();
const later = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
return [{ json: { ...trigger, timeMin: now.toISOString(), timeMax: later.toISOString(), query: phoneTag(trigger.callerPhone || "") } }];
`;

const formatFind = `
const trigger = $('Find window').first().json;
const events = $input.all().map((item) => item.json).filter((event) => event && event.id);
return [{ json: { toolCallId: trigger.toolCallId, result: findSpeech(events, trigger.callerPhone, new Date()) } }];
`;

const checkOwner = `
const trigger = $('Start').first().json;
const event = $input.first().json || {};
if (!event.id) {
  return [{ json: { allowed: false, toolCallId: trigger.toolCallId, result: "I couldn't find that viewing. I can look up your bookings again." } }];
}
if (!eventOwnedBy(event, trigger.callerPhone)) {
  return [{ json: { allowed: false, toolCallId: trigger.toolCallId, result: "I can only change viewings booked from this phone number." } }];
}
return [{ json: { allowed: true, toolCallId: trigger.toolCallId, callerPhone: trigger.callerPhone, args: trigger.args || {}, event } }];
`;

const rescheduleWindow = `
const owner = $input.first().json;
const start = parseStart(owner.args?.new_start_time);
if (!start || Number.isNaN(start.getTime())) {
  return [{ json: { ...owner, ready: false, result: "I need the new date and time before I can move that viewing." } }];
}
const date = formatDateKey(start);
return [{
  json: {
    ...owner,
    ready: true,
    date,
    start: start.toISOString(),
    end: new Date(start.getTime() + 30 * 60000).toISOString(),
    timeMin: date + "T00:00:00",
    timeMax: date + "T23:59:59",
  },
}];
`;

const decideReschedule = `
const plan = $('Reschedule window').first().json;
const events = $input.all().map((item) => item.json).filter((event) => event && (event.id || event.start) && event.id !== plan.event.id);
const start = new Date(plan.start);
const now = new Date();
const day = zonedDateTime(plan.date, "12:00");
const minutes = minutesOfDay(start);
let reason = "";
if (weekdayShort(day) === "Sun") reason = "We're closed on Sundays.";
else if (start.getTime() <= now.getTime()) reason = "That time has already passed.";
else if (minutes < 9 * 60 || minutes + 30 > 18 * 60) reason = "Viewings are between 9:00 AM and 6:00 PM.";
const slots = freeSlots(plan.date, events, now, { preference: "any", limit: 20 });
const open = !reason && slots.some((slot) => Math.abs(slot.start.getTime() - start.getTime()) < 60 * 1000);
if (open) return [{ json: { ...plan, shouldMove: true } }];
const alts = nearestAlternatives(plan.date, events, start, now);
return [{ json: { ...plan, shouldMove: false, result: (reason || "That time isn't available.") + " " + alternativeSpeech(alts) } }];
`;

const rescheduleSpoken = `
const plan = $('Decide reschedule').first().json;
const start = new Date(plan.start);
const result = "I've moved that viewing to " + weekdayLong(start) + " at " + speakClock(start) + ".";
return [{ json: { toolCallId: plan.toolCallId, result } }];
`;

const cancelNote = `
const owner = $('Check cancel owner').first().json;
const search = $input.first().json || {};
const contact = Array.isArray(search.results) ? search.results[0] : undefined;
const reason = owner.args?.reason ? String(owner.args.reason) : "caller asked to cancel";
const result = "I've cancelled that viewing.";
if (!contact?.id) return [{ json: { toolCallId: owner.toolCallId, result, note: false } }];
return [{
  json: {
    toolCallId: owner.toolCallId,
    result,
    note: true,
    noteBody: {
      properties: { hs_timestamp: new Date().toISOString(), hs_note_body: "Viewing cancelled: " + reason },
      associations: [{ to: { id: contact.id }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 202 }] }],
    },
  },
}];
`;

const normalise = `
const raw = $input.first().json || {};
const payload = raw.body && (raw.body.message || raw.body.toolCallList || raw.body.call) ? raw.body : raw;
const message = payload.message || payload;
const list = message.toolCallList || message.toolCalls || [];
const call = message.call || {};
const callerPhone = call.customer?.number || "";
const callId = call.id || "";

function parsedArgs(raw) {
  if (raw == null) return {};
  if (typeof raw === "string") {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw;
}

const calls = (Array.isArray(list) ? list : []).filter(Boolean);
if (!calls.length) {
  return [{ json: { toolCallId: "unknown", toolName: "unknown", args: {}, callerPhone, callId } }];
}
return calls.map((tool) => {
  const fn = tool.function || {};
  return {
    json: {
      toolCallId: tool.id || tool.toolCallId || "unknown",
      toolName: tool.name || fn.name || "unknown",
      args: parsedArgs(tool.arguments ?? tool.parameters ?? fn.arguments ?? fn.parameters),
      callerPhone,
      callId,
    },
  };
});
`;

const ensureResult = `
const item = $input.first().json || {};
let toolCallId = item.toolCallId;
if (!toolCallId) {
  try { toolCallId = $('Normalise').item.json.toolCallId; } catch (error) { toolCallId = "unknown"; }
}
let result = item.result;
if (item.error || typeof result !== "string" || !result.trim()) {
  result = "Sorry, something went wrong. I can have an agent call you back.";
}
result = result.replace(/\\s+/g, " ").trim();
return [{ json: { results: [{ toolCallId, result }] } }];
`;

const unknownTool = `
return [{ json: { toolCallId: $json.toolCallId || "unknown", result: "Sorry, I can't do that right now." } }];
`;

const router: Node[] = [
  base("Webhook", "n8n-nodes-base.webhook", 2, {
    httpMethod: "POST",
    path: "vapi-tools",
    authentication: "headerAuth",
    responseMode: "responseNode",
    options: {},
  }, {
    webhookId: nodeId("vapi-tools-webhook"),
    credentials: cred("httpHeaderAuth", "Header Auth account"),
  }),
  js("Normalise", normalise, "runOnceForAllItems", false),
  base("Route tool", "n8n-nodes-base.switch", 3.2, {
    rules: {
      values: [
        equalsRule("search_listings", "search_listings"),
        equalsRule("check_availability", "check_availability"),
        equalsRule("book_viewing", "book_viewing"),
        equalsRule("find_booking", "find_booking"),
        equalsRule("reschedule_viewing", "reschedule_viewing"),
        equalsRule("cancel_viewing", "cancel_viewing"),
      ],
    },
    options: { fallbackOutput: "extra" },
  }),
  base("Search listings", "n8n-nodes-base.executeWorkflow", 1.2, {
    source: "database",
    workflowId: { __rl: true, mode: "id", value: "__WF__02 Search listings" },
    mode: "once",
    options: { waitForSubWorkflow: true },
  }, { onError: "continueRegularOutput" }),
  base("Check availability", "n8n-nodes-base.executeWorkflow", 1.2, {
    source: "database",
    workflowId: { __rl: true, mode: "id", value: "__WF__03 Check availability" },
    mode: "once",
    options: { waitForSubWorkflow: true },
  }, { onError: "continueRegularOutput" }),
  base("Book viewing", "n8n-nodes-base.executeWorkflow", 1.2, {
    source: "database",
    workflowId: { __rl: true, mode: "id", value: "__WF__04 Book viewing" },
    mode: "once",
    options: { waitForSubWorkflow: true },
  }, { onError: "continueRegularOutput" }),
  base("Manage viewing", "n8n-nodes-base.executeWorkflow", 1.2, {
    source: "database",
    workflowId: { __rl: true, mode: "id", value: "__WF__05 Find reschedule cancel" },
    mode: "once",
    options: { waitForSubWorkflow: true },
  }, { onError: "continueRegularOutput" }),
  js("Unknown tool", unknownTool, "runOnceForAllItems", false),
  js("Ensure result", ensureResult, "runOnceForAllItems", false),
  base("Respond to Webhook", "n8n-nodes-base.respondToWebhook", 1.4, {
    respondWith: "firstIncomingItem",
    options: { responseCode: 200 },
  }),
];

const searchNodes = [
  trigger(),
  sheetTabs(),
  sheetsRead("Read listings"),
  js("Filter listings", searchCode),
];

const availabilityNodes = [
  trigger(),
  js("Prepare availability", prepareAvailability, "runOnceForAllItems"),
  base("Valid date", "n8n-nodes-base.if", 2.2, ifTrue("={{ !$json.blocked }}")),
  calendar("Day events", {
    resource: "event",
    operation: "getAll",
    calendar: calendarId,
    returnAll: true,
    timeMin: "={{ $json.timeMin }}",
    timeMax: "={{ $json.timeMax }}",
    options: {},
  }, true),
  js("Format availability", formatAvailability),
  js("Availability result", passThrough, "runOnceForAllItems"),
];

const bookNodes = [
  trigger(),
  sheetTabs(),
  sheetsRead("Read listings"),
  js("Prepare booking", prepareBooking),
  base("Booking allowed", "n8n-nodes-base.if", 2.2, ifTrue("={{ !$json.blocked }}")),
  calendar("Day events", {
    resource: "event",
    operation: "getAll",
    calendar: calendarId,
    returnAll: true,
    timeMin: "={{ $json.timeMin }}",
    timeMax: "={{ $json.timeMax }}",
    options: {},
  }, true),
  js("Decide booking", decideBooking),
  base("Slot free", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.shouldBook }}")),
  calendar("Create event", {
    resource: "event",
    operation: "create",
    calendar: calendarId,
    start: "={{ $json.start }}",
    end: "={{ $json.end }}",
    useDefaultReminders: true,
    additionalFields: {
      summary: "={{ $json.summary }}",
      description: "={{ $json.description }}",
      location: "={{ $json.location }}",
    },
  }),
  base("Find contact", "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST",
    url: "https://api.hubapi.com/crm/v3/objects/contacts/search",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "hubspotAppToken",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: '={{ JSON.stringify({ filterGroups: [{ filters: [{ propertyName: "phone", operator: "EQ", value: $("Decide booking").item.json.callerPhone }] }], limit: 1 }) }}',
    options: {},
  }, {
    credentials: cred("hubspotAppToken", "HubSpot Service Key account"),
    onError: "continueRegularOutput",
  }),
  js("HubSpot plan", hubspotPlan, "runOnceForAllItems"),
  base("Save contact", "n8n-nodes-base.httpRequest", 4.2, {
    method: "={{ $json.hubspotMethod }}",
    url: "={{ $json.hubspotUrl }}",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "hubspotAppToken",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: "={{ JSON.stringify($json.hubspotBody) }}",
    options: {},
  }, {
    credentials: cred("hubspotAppToken", "HubSpot Service Key account"),
    onError: "continueRegularOutput",
  }),
  js("Booking spoken", bookingSpoken, "runOnceForAllItems"),
  base("Has email", "n8n-nodes-base.if", 2.2, {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
      conditions: [
        {
          id: "email",
          leftValue: "={{ $json.email }}",
          rightValue: "",
          operator: { type: "string", operation: "notEmpty", singleValue: true },
        },
      ],
      combinator: "and",
    },
    options: {},
  }),
  base("Send confirmation", "n8n-nodes-base.gmail", 2.1, {
    resource: "message",
    operation: "send",
    sendTo: "={{ $json.email }}",
    subject: "={{ $json.emailSubject }}",
    emailType: "text",
    message: "={{ $json.emailBody }}",
    options: {},
  }, {
    credentials: cred("gmailOAuth2", "Gmail account"),
    onError: "continueRegularOutput",
  }),
  js("Done", keepSpoken, "runOnceForAllItems", false),
];

const manageNodes = [
  trigger(),
  base("Which action", "n8n-nodes-base.switch", 3.2, {
    rules: {
      values: [
        equalsRule("find_booking", "find_booking"),
        equalsRule("reschedule_viewing", "reschedule_viewing"),
        equalsRule("cancel_viewing", "cancel_viewing"),
      ],
    },
    options: { fallbackOutput: "extra" },
  }),
  js("Find window", findWindow, "runOnceForAllItems"),
  calendar("Find events", {
    resource: "event",
    operation: "getAll",
    calendar: calendarId,
    returnAll: true,
    timeMin: "={{ $json.timeMin }}",
    timeMax: "={{ $json.timeMax }}",
    options: { query: "={{ $json.query }}" },
  }, true),
  js("Format find", formatFind),
  calendar("Get reschedule event", {
    resource: "event",
    operation: "get",
    calendar: calendarId,
    eventId: "={{ $json.args.event_id }}",
  }),
  js("Check reschedule owner", checkOwner, "runOnceForAllItems"),
  base("Reschedule allowed", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.allowed }}")),
  js("Reschedule window", rescheduleWindow, "runOnceForAllItems"),
  base("Reschedule ready", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.ready }}")),
  calendar("Reschedule day", {
    resource: "event",
    operation: "getAll",
    calendar: calendarId,
    returnAll: true,
    timeMin: "={{ $json.timeMin }}",
    timeMax: "={{ $json.timeMax }}",
    options: {},
  }, true),
  js("Decide reschedule", decideReschedule),
  base("Reschedule free", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.shouldMove }}")),
  calendar("Update event", {
    resource: "event",
    operation: "update",
    calendar: calendarId,
    eventId: "={{ $json.event.id }}",
    modifyTarget: "instance",
    useDefaultReminders: true,
    updateFields: {
      start: "={{ $json.start }}",
      end: "={{ $json.end }}",
    },
  }),
  js("Reschedule spoken", rescheduleSpoken, "runOnceForAllItems"),
  calendar("Get cancel event", {
    resource: "event",
    operation: "get",
    calendar: calendarId,
    eventId: "={{ $json.args.event_id }}",
  }),
  js("Check cancel owner", checkOwner, "runOnceForAllItems"),
  base("Cancel allowed", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.allowed }}")),
  calendar("Delete event", {
    resource: "event",
    operation: "delete",
    calendar: calendarId,
    eventId: "={{ $json.event.id }}",
  }),
  base("Find contact for note", "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST",
    url: "https://api.hubapi.com/crm/v3/objects/contacts/search",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "hubspotAppToken",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: '={{ JSON.stringify({ filterGroups: [{ filters: [{ propertyName: "phone", operator: "EQ", value: $("Check cancel owner").item.json.callerPhone }] }], limit: 1 }) }}',
    options: {},
  }, {
    credentials: cred("hubspotAppToken", "HubSpot Service Key account"),
    onError: "continueRegularOutput",
  }),
  js("Cancel note", cancelNote, "runOnceForAllItems"),
  base("Has contact", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.note }}")),
  base("Create note", "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST",
    url: "https://api.hubapi.com/crm/v3/objects/notes",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "hubspotAppToken",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: "={{ JSON.stringify($json.noteBody) }}",
    options: {},
  }, {
    credentials: cred("hubspotAppToken", "HubSpot Service Key account"),
    onError: "continueRegularOutput",
  }),
  js("Done", keepSpoken, "runOnceForAllItems", false),
];

const extractReport = `
const raw = $input.first().json || {};
const payload = raw.body && (raw.body.message || raw.body.call) ? raw.body : raw;
const message = payload.message || payload;
if (message.type !== "end-of-call-report") return [{ json: { skip: true } }];
const call = message.call || {};
const artifact = message.artifact || {};
const analysis = message.analysis || {};
const structured = analysis.structuredData || {};
const started = message.startedAt || call.startedAt;
const ended = message.endedAt || call.endedAt;
let duration = Number(message.durationSeconds || message.duration || call.durationSeconds || 0);
if (!duration && started && ended) duration = Math.round((new Date(ended).getTime() - new Date(started).getTime()) / 1000);
const phone = call.customer?.number || message.customer?.number || "";
const assistantId = call.assistantId || "";
const callId = call.id || "";
const transcript = String(artifact.transcript || message.transcript || "").slice(0, 3500);
const recording = artifact.recordingUrl || message.recordingUrl || "";
const summary = analysis.summary || message.summary || "";
const endedReason = message.endedReason || call.endedReason || "";
const cost = message.cost ?? call.cost ?? "";
const intent = structured.lead_intent || "";
const booked = structured.viewing_booked === true;
const followup = structured.needs_human_followup === true || /transfer/i.test(String(endedReason)) || (intent === "buy" && booked === false);
return [{
  json: {
    skip: false,
    phone,
    assistantId,
    callId,
    duration,
    cost,
    booked: booked ? "yes" : "no",
    intent,
    summary,
    transcript,
    recording,
    endedReason,
    structured,
    followup,
    timestamp: ended || new Date().toISOString(),
  },
}];
`;

const prepareLog = `
const report = $('Extract report').first().json;
const titles = (($input.first().json || {}).sheets || []).map((sheet) => sheet.properties && sheet.properties.title);
return [{ json: { ...report, logExists: titles.includes("Call Log") } }];
`;

const hubspotCallPlan = `
const report = $('Extract report').first().json;
const search = $input.first().json || {};
const contact = Array.isArray(search.results) ? search.results[0] : undefined;
const structured = report.structured || {};
const properties = { phone: report.phone, lead_source: "AI Voice Receptionist", last_call_summary: String(report.summary || "").slice(0, 6000) };
if (structured.budget) properties.budget = String(structured.budget);
if (structured.preferred_area) properties.preferred_area = String(structured.preferred_area);
if (structured.move_timeline) properties.move_timeline = String(structured.move_timeline);
if (["rent", "buy", "sell", "other"].includes(structured.lead_intent)) properties.lead_intent = structured.lead_intent;
if (structured.bedrooms_wanted != null && structured.bedrooms_wanted !== "") properties.bedrooms_wanted = Number(structured.bedrooms_wanted);
const body = { properties };
if (contact && contact.id) {
  return [{ json: { ...report, contactId: contact.id, hubspotMethod: "PATCH", hubspotUrl: "https://api.hubapi.com/crm/v3/objects/contacts/" + contact.id, hubspotBody: body } }];
}
return [{ json: { ...report, hubspotMethod: "POST", hubspotUrl: "https://api.hubapi.com/crm/v3/objects/contacts", hubspotBody: body } }];
`;

const notePlan = `
const plan = $('Call HubSpot plan').first().json;
const saved = $input.first().json || {};
const contactId = plan.contactId || saved.id;
const lines = [
  plan.summary || "No summary",
  "Intent: " + (plan.intent || "unknown"),
  "Budget: " + ((plan.structured || {}).budget || "unknown"),
  "Area: " + ((plan.structured || {}).preferred_area || "unknown"),
  "Booked: " + plan.booked,
  plan.recording ? "Recording: " + plan.recording : "",
  "",
  plan.transcript || "",
].filter(Boolean);
if (!contactId) return [{ json: { ...plan, note: false } }];
return [{
  json: {
    ...plan,
    contactId,
    note: true,
    noteBody: {
      properties: { hs_timestamp: new Date().toISOString(), hs_note_body: lines.join("\\n").slice(0, 60000) },
      associations: [{ to: { id: String(contactId) }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 202 }] }],
    },
  },
}];
`;

const errorNodes = [
  base("Error Trigger", "n8n-nodes-base.errorTrigger", 1, {}),
  base("Email error", "n8n-nodes-base.gmail", 2.1, {
    resource: "message",
    operation: "send",
    sendTo: "__AGENT_NOTIFY_EMAIL__",
    subject: '={{ "n8n error: " + $json.workflow.name }}',
    emailType: "text",
    message: '={{ "Workflow: " + $json.workflow.name + "\\nNode: " + $json.execution.lastNodeExecuted + "\\nError: " + $json.execution.error.message + "\\n" + $json.execution.url }}',
    options: {},
  }, { credentials: cred("gmailOAuth2", "Gmail account"), onError: "continueRegularOutput" }),
];

const reportNodes = [
  base("Events webhook", "n8n-nodes-base.webhook", 2, {
    httpMethod: "POST",
    path: "vapi-events",
    authentication: "headerAuth",
    responseMode: "responseNode",
    options: {},
  }, {
    webhookId: nodeId("vapi-events-webhook"),
    credentials: cred("httpHeaderAuth", "Header Auth account"),
  }),
  base("Respond OK", "n8n-nodes-base.respondToWebhook", 1.4, {
    respondWith: "json",
    responseBody: "{\n  \"ok\": true\n}",
    enableResponseOutput: true,
    options: { responseCode: 200 },
  }),
  js("Extract report", extractReport, "runOnceForAllItems", false),
  base("Should log", "n8n-nodes-base.if", 2.2, ifTrue("={{ !$json.skip }}")),
  sheetTabs("Call log tabs"),
  js("Prepare log", prepareLog, "runOnceForAllItems", false),
  base("Log exists", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.logExists }}")),
  base("Create Call Log", "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST",
    url: "https://sheets.googleapis.com/v4/spreadsheets/__LISTINGS_SHEET_ID__:batchUpdate",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "googleSheetsOAuth2Api",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: '{"requests":[{"addSheet":{"properties":{"title":"Call Log"}}}]}',
    options: {},
  }, { credentials: cred("googleSheetsOAuth2Api", "Google Sheets account"), onError: "continueRegularOutput" }),
  base("Write header", "n8n-nodes-base.httpRequest", 4.2, {
    method: "PUT",
    url: "https://sheets.googleapis.com/v4/spreadsheets/__LISTINGS_SHEET_ID__/values/Call%20Log!A1:F1?valueInputOption=USER_ENTERED",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "googleSheetsOAuth2Api",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: '{"values":[["timestamp","phone","duration_seconds","cost","booked","intent"]]}',
    options: {},
  }, { credentials: cred("googleSheetsOAuth2Api", "Google Sheets account") }),
  base("Append call", "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST",
    url: "https://sheets.googleapis.com/v4/spreadsheets/__LISTINGS_SHEET_ID__/values/Call%20Log!A:F:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "googleSheetsOAuth2Api",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: '={{ JSON.stringify({ values: [[$("Extract report").item.json.timestamp, $("Extract report").item.json.phone, $("Extract report").item.json.duration, $("Extract report").item.json.cost, $("Extract report").item.json.booked, $("Extract report").item.json.intent]] }) }}',
    options: {},
  }, { credentials: cred("googleSheetsOAuth2Api", "Google Sheets account") }),
  base("Has phone", "n8n-nodes-base.if", 2.2, {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
      conditions: [{ id: "phone", leftValue: '={{ $("Extract report").item.json.phone }}', rightValue: "", operator: { type: "string", operation: "notEmpty", singleValue: true } }],
      combinator: "and",
    },
    options: {},
  }),
  base("Find caller", "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST",
    url: "https://api.hubapi.com/crm/v3/objects/contacts/search",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "hubspotAppToken",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: '={{ JSON.stringify({ filterGroups: [{ filters: [{ propertyName: "phone", operator: "EQ", value: $("Extract report").item.json.phone }] }], limit: 1 }) }}',
    options: {},
  }, { credentials: cred("hubspotAppToken", "HubSpot Service Key account"), onError: "continueRegularOutput" }),
  js("Call HubSpot plan", hubspotCallPlan, "runOnceForAllItems", false),
  base("Save caller", "n8n-nodes-base.httpRequest", 4.2, {
    method: "={{ $json.hubspotMethod }}",
    url: "={{ $json.hubspotUrl }}",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "hubspotAppToken",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: "={{ JSON.stringify($json.hubspotBody) }}",
    options: {},
  }, { credentials: cred("hubspotAppToken", "HubSpot Service Key account"), onError: "continueRegularOutput" }),
  js("Note plan", notePlan, "runOnceForAllItems", false),
  base("Write note", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.note }}")),
  base("Create note", "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST",
    url: "https://api.hubapi.com/crm/v3/objects/notes",
    authentication: "predefinedCredentialType",
    nodeCredentialType: "hubspotAppToken",
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: "={{ JSON.stringify($json.noteBody) }}",
    options: {},
  }, { credentials: cred("hubspotAppToken", "HubSpot Service Key account"), onError: "continueRegularOutput" }),
  base("Needs follow-up", "n8n-nodes-base.if", 2.2, ifTrue('={{ $("Extract report").item.json.followup }}')),
  base("Email agent", "n8n-nodes-base.gmail", 2.1, {
    resource: "message",
    operation: "send",
    sendTo: "__AGENT_NOTIFY_EMAIL__",
    subject: '={{ "Follow up: " + ($("Extract report").item.json.phone || "unknown caller") + ", " + ($("Extract report").item.json.intent || "unknown") + ", " + (($("Extract report").item.json.structured || {}).budget || "no budget") }}',
    emailType: "text",
    message: '={{ $("Extract report").item.json.summary }}',
    options: {},
  }, { credentials: cred("gmailOAuth2", "Gmail account"), onError: "continueRegularOutput" }),
  js("Outbound?", `
const item = $input.first().json || {};
const token = "__VAPI_OUTBOUND_ASSISTANT_ID__";
const outbound = Boolean(token) && item.skip !== true && item.assistantId === token;
return [{ json: { ...item, outbound } }];
`, "runOnceForAllItems", false),
  base("Is outbound", "n8n-nodes-base.if", 2.2, ifTrue("={{ $json.outbound }}")),
  base("Call outcome", "n8n-nodes-base.executeWorkflow", 1.2, {
    source: "database",
    workflowId: { __rl: true, mode: "id", value: "__WF__18 Call outcome" },
    mode: "once",
    options: { waitForSubWorkflow: true },
  }, { onError: "continueRegularOutput" }),
];

const files: [string, ReturnType<typeof workflow>][] = [
  ["01-vapi-tool-router.json", workflow("01 Vapi tool router", router, [
    link("Webhook", "Normalise"),
    link("Normalise", "Route tool"),
    link("Route tool", "Search listings", 0),
    link("Route tool", "Check availability", 1),
    link("Route tool", "Book viewing", 2),
    link("Route tool", "Manage viewing", 3),
    link("Route tool", "Manage viewing", 4),
    link("Route tool", "Manage viewing", 5),
    link("Route tool", "Unknown tool", 6),
    link("Search listings", "Ensure result"),
    link("Check availability", "Ensure result"),
    link("Book viewing", "Ensure result"),
    link("Manage viewing", "Ensure result"),
    link("Unknown tool", "Ensure result"),
    link("Ensure result", "Respond to Webhook"),
  ])],
  ["02-search-listings.json", workflow("02 Search listings", searchNodes, [
    link("Start", "Sheet tabs"),
    link("Sheet tabs", "Read listings"),
    link("Read listings", "Filter listings"),
  ])],
  ["03-check-availability.json", workflow("03 Check availability", availabilityNodes, [
    link("Start", "Prepare availability"),
    link("Prepare availability", "Valid date"),
    link("Valid date", "Day events", 0),
    link("Valid date", "Availability result", 1),
    link("Day events", "Format availability"),
    link("Format availability", "Availability result"),
  ])],
  ["04-book-viewing.json", workflow("04 Book viewing", bookNodes, [
    link("Start", "Sheet tabs"),
    link("Sheet tabs", "Read listings"),
    link("Read listings", "Prepare booking"),
    link("Prepare booking", "Booking allowed"),
    link("Booking allowed", "Day events", 0),
    link("Booking allowed", "Done", 1),
    link("Day events", "Decide booking"),
    link("Decide booking", "Slot free"),
    link("Slot free", "Create event", 0),
    link("Slot free", "Done", 1),
    link("Create event", "Find contact"),
    link("Find contact", "HubSpot plan"),
    link("HubSpot plan", "Save contact"),
    link("Save contact", "Booking spoken"),
    link("Booking spoken", "Has email"),
    link("Has email", "Send confirmation", 0),
    link("Has email", "Done", 1),
    link("Send confirmation", "Done"),
  ])],
  ["05-find-reschedule-cancel.json", workflow("05 Find reschedule cancel", manageNodes, [
    link("Start", "Which action"),
    link("Which action", "Find window", 0),
    link("Which action", "Get reschedule event", 1),
    link("Which action", "Get cancel event", 2),
    link("Which action", "Done", 3),
    link("Find window", "Find events"),
    link("Find events", "Format find"),
    link("Format find", "Done"),
    link("Get reschedule event", "Check reschedule owner"),
    link("Check reschedule owner", "Reschedule allowed"),
    link("Reschedule allowed", "Reschedule window", 0),
    link("Reschedule allowed", "Done", 1),
    link("Reschedule window", "Reschedule ready"),
    link("Reschedule ready", "Reschedule day", 0),
    link("Reschedule ready", "Done", 1),
    link("Reschedule day", "Decide reschedule"),
    link("Decide reschedule", "Reschedule free"),
    link("Reschedule free", "Update event", 0),
    link("Reschedule free", "Done", 1),
    link("Update event", "Reschedule spoken"),
    link("Reschedule spoken", "Done"),
    link("Get cancel event", "Check cancel owner"),
    link("Check cancel owner", "Cancel allowed"),
    link("Cancel allowed", "Delete event", 0),
    link("Cancel allowed", "Done", 1),
    link("Delete event", "Find contact for note"),
    link("Find contact for note", "Cancel note"),
    link("Cancel note", "Has contact"),
    link("Has contact", "Create note", 0),
    link("Has contact", "Done", 1),
    link("Create note", "Done"),
  ])],
  ["06-end-of-call-report.json", workflow("06 End of call report", reportNodes, [
    link("Events webhook", "Respond OK"),
    link("Respond OK", "Extract report", 0),
    link("Extract report", ["Should log", "Outbound?"]),
    link("Outbound?", "Is outbound"),
    link("Is outbound", "Call outcome", 0),
    link("Should log", "Call log tabs", 0),
    link("Call log tabs", "Prepare log"),
    link("Prepare log", "Log exists"),
    link("Log exists", "Append call", 0),
    link("Log exists", "Create Call Log", 1),
    link("Create Call Log", "Write header"),
    link("Write header", "Append call"),
    link("Append call", "Has phone"),
    link("Has phone", "Find caller", 0),
    link("Has phone", "Needs follow-up", 1),
    link("Find caller", "Call HubSpot plan"),
    link("Call HubSpot plan", "Save caller"),
    link("Save caller", "Note plan"),
    link("Note plan", "Write note"),
    link("Write note", "Create note", 0),
    link("Write note", "Needs follow-up", 1),
    link("Create note", "Needs follow-up"),
    link("Needs follow-up", "Email agent", 0),
  ])],
  ["99-error-handler.json", workflow("99 Error handler", errorNodes, [
    link("Error Trigger", "Email error"),
  ])],
];

mkdirSync(outDir, { recursive: true });
for (const [file, body] of files) {
  writeFileSync(path.join(outDir, file), JSON.stringify(body, null, 2));
  console.log("wrote", file);
}
