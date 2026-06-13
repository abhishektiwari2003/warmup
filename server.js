// Tiny zero-dependency proxy for the Cooking To-Do app.
// Holds the Anthropic API key server-side so the browser never sees it.
//
// Run:  ANTHROPIC_API_KEY=sk-ant-... node server.js
// Then open http://localhost:3000

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

function buildPrompt(form) {
  const f = {
    people: form.people ?? 2,
    diet: form.diet ?? "veg",
    budget: form.budget ?? 500,
    cuisine: form.cuisine || "no specific preference",
    energy: form.energy ?? "moderate",
    avoid: form.avoid || "none",
  };
  return `You are a meal-planning assistant. Plan one full day of home cooking based on the user's details below.

User details:
- People to cook for: ${f.people}
- Dietary preference: ${f.diet}
- Daily budget: ₹${f.budget}
- Cuisine preference: ${f.cuisine}
- Energy/time level for the day: ${f.energy}
- Allergies / ingredients to avoid: ${f.avoid}

Respond ONLY with valid JSON. No markdown, no code fences, no preamble, no explanation outside the JSON. The JSON MUST match exactly this schema:

{
  "mealPlan": {
    "breakfast": { "dish": "string", "description": "string (1 line)" },
    "lunch": { "dish": "string", "description": "string (1 line)" },
    "dinner": { "dish": "string", "description": "string (1 line)" }
  },
  "groceryList": [
    { "category": "produce|dairy|pantry|protein|spices|other", "items": [ { "name": "string", "quantity": "string" } ] }
  ],
  "substitutions": [
    { "ingredient": "string", "substitute": "string", "reason": "string" }
  ],
  "budgetFeasibility": {
    "estimatedTotal": number,
    "fitsBudget": true,
    "note": "string (if over budget, suggest cheaper swaps)"
  }
}

Rules:
- Honor the dietary preference strictly and avoid all listed allergens/ingredients.
- Scale quantities for the number of people.
- estimatedTotal is in Indian Rupees (₹) as a plain number.
- fitsBudget is true only if estimatedTotal <= ${f.budget}.
- Keep dishes realistic for the chosen energy/time level.`;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json", ...CORS_HEADERS });
  res.end(body);
}

async function handlePlan(req, res) {
  if (!API_KEY) {
    return sendJson(res, 500, {
      error: "Server is missing ANTHROPIC_API_KEY. Start it with: ANTHROPIC_API_KEY=sk-ant-... node server.js",
    });
  }

  let raw = "";
  req.on("data", (chunk) => {
    raw += chunk;
    if (raw.length > 1e6) req.destroy(); // basic guard against huge payloads
  });
  req.on("end", async () => {
    let form;
    try {
      form = JSON.parse(raw || "{}");
    } catch (_) {
      return sendJson(res, 400, { error: "Invalid request body." });
    }

    try {
      const upstream = await fetch(ANTHROPIC_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: 2000,
          messages: [{ role: "user", content: buildPrompt(form) }],
        }),
      });

      const data = await upstream.json().catch(() => null);

      if (!upstream.ok) {
        const detail = data?.error?.message || "";
        return sendJson(res, upstream.status, {
          error: `API error ${upstream.status}${detail ? ": " + detail : ""}`,
        });
      }

      const text = Array.isArray(data?.content)
        ? data.content.map((b) => b?.text || "").join("")
        : "";
      return sendJson(res, 200, { text });
    } catch (err) {
      return sendJson(res, 502, { error: "Upstream request failed: " + (err.message || "unknown error") });
    }
  });
}

function serveIndex(res) {
  const file = path.join(__dirname, "index.html");
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("index.html not found");
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS_HEADERS);
    return res.end();
  }
  if (req.method === "POST" && req.url === "/api/plan") {
    return handlePlan(req, res);
  }
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    return serveIndex(res);
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, () => {
  console.log(`Cooking To-Do running at http://localhost:${PORT}`);
  if (!API_KEY) {
    console.warn("WARNING: ANTHROPIC_API_KEY is not set. The /api/plan endpoint will return an error until you set it.");
  }
});
