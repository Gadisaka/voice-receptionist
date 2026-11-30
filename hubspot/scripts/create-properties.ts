import "dotenv/config";

const token = process.env.HUBSPOT_TOKEN;
if (!token) {
  console.error("HUBSPOT_TOKEN is missing from .env");
  process.exit(1);
}

const base = "https://api.hubapi.com/crm/v3/properties/contacts";

type PropertySpec = {
  name: string;
  label: string;
  type: "string" | "number" | "enumeration";
  fieldType: "text" | "textarea" | "number" | "select";
  description: string;
  options?: { label: string; value: string; displayOrder: number; hidden: boolean }[];
};

const properties: PropertySpec[] = [
  {
    name: "budget",
    label: "Budget",
    type: "string",
    fieldType: "text",
    description: "Caller budget captured by the AI receptionist",
  },
  {
    name: "preferred_area",
    label: "Preferred area",
    type: "string",
    fieldType: "text",
    description: "Neighborhood the caller asked about",
  },
  {
    name: "bedrooms_wanted",
    label: "Bedrooms wanted",
    type: "number",
    fieldType: "number",
    description: "Number of bedrooms the caller wants",
  },
  {
    name: "move_timeline",
    label: "Move timeline",
    type: "string",
    fieldType: "text",
    description: "When the caller wants to move",
  },
  {
    name: "lead_intent",
    label: "Lead intent",
    type: "enumeration",
    fieldType: "select",
    description: "Whether the caller wants to rent, buy, sell, or something else",
    options: [
      { label: "Rent", value: "rent", displayOrder: 0, hidden: false },
      { label: "Buy", value: "buy", displayOrder: 1, hidden: false },
      { label: "Sell", value: "sell", displayOrder: 2, hidden: false },
      { label: "Other", value: "other", displayOrder: 3, hidden: false },
    ],
  },
  {
    name: "last_call_summary",
    label: "Last call summary",
    type: "string",
    fieldType: "textarea",
    description: "Summary of the most recent AI receptionist call",
  },
  {
    name: "lead_source",
    label: "Lead source",
    type: "string",
    fieldType: "text",
    description: 'How the lead arrived. Workflows set this to "AI Voice Receptionist".',
  },
];

async function hubspot(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${base}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

for (const property of properties) {
  const existing = await hubspot(`/${property.name}`);
  if (existing.ok) {
    console.log(`${property.name}: already exists`);
    continue;
  }
  if (existing.status !== 404) {
    const body = await existing.text();
    console.error(`${property.name}: lookup failed ${existing.status} ${body}`);
    process.exit(1);
  }

  const created = await hubspot("", {
    method: "POST",
    body: JSON.stringify({
      ...property,
      groupName: "contactinformation",
      formField: true,
      hidden: false,
    }),
  });
  const body = await created.text();
  if (!created.ok) {
    console.error(`${property.name}: create failed ${created.status} ${body}`);
    process.exit(1);
  }
  console.log(`${property.name}: created`);
}
