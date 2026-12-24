/**
 * Does MiniMax's own API serve the H3 image model?
 *
 * The model id `minimax/minimax-h3-image` is OpenRouter's naming, and
 * OpenRouter is the only place that id appears. But the key in `.env`
 * belongs to MiniMax directly, and MiniMax released the model themselves —
 * so the question worth answering is whether MiniMax's own API offers it
 * under some other name.
 *
 * This asks MiniMax. It lists the models the account can use, and it tries
 * the image endpoint with the names it might use. A rejected model name
 * costs nothing: the request never reaches the generator.
 *
 *   node --env-file=.env scripts/probe-minimax-models.mjs
 */

import { readFileSync } from "node:fs";

function readEnvValue(name, files) {
  for (const file of files) {
    let content;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of content.split(/\r?\n/)) {
      const match = new RegExp(`^\\s*${name}\\s*=\\s*(.*)\\s*$`).exec(line);
      if (!match) continue;
      let value = match[1].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (value) return value;
    }
  }
  return null;
}

const key = readEnvValue("MINIMAX_API_KEY", [".env.local", ".env"]);
if (!key) {
  console.error("MINIMAX_API_KEY is not set.");
  process.exit(1);
}

const BASE = (readEnvValue("MINIMAX_API_BASE_URL", [".env.local", ".env"]) || "https://api.minimax.cn")
  .replace(/\/+$/, "");

const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${key}`,
};

/* ── 1. What models does this account have? ──────────────────────────── */

console.log(`\nAsking ${BASE} what it serves\n`);

for (const path of ["/v1/models", "/v1/model/list"]) {
  try {
    const res = await fetch(`${BASE}${path}`, { headers });
    const payload = await res.json().catch(() => null);

    console.log(`GET ${path} → HTTP ${res.status}`);
    const list =
      payload?.data?.models ||
      payload?.models ||
      payload?.data?.model_list ||
      payload?.data ||
      null;

    if (Array.isArray(list) && list.length) {
      for (const model of list) {
        const id = model?.model_id || model?.id || model?.model || JSON.stringify(model);
        console.log(`  ${id}`);
      }
    } else {
      console.log(`  ${JSON.stringify(payload).slice(0, 300)}`);
    }
  } catch (err) {
    console.log(`GET ${path} → ${err.name}: ${err.message}`);
  }
  console.log("");
}

/* ── 2. Does the image endpoint know the model under another name? ───── */

console.log("Trying the image endpoint with the names it might use\n");

const CANDIDATES = [
  "minimax/minimax-h3-image",
  "MiniMax-H3-Image",
  "minimax-h3-image",
  "h3-image",
  "image-h3",
  "H3-Image",
  "image-01",
];

// A one-pixel JPEG, so a model that does exist has something to work from.
const TINY_JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAAIAAgBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+iiigD//Z";

for (const model of CANDIDATES) {
  try {
    const res = await fetch(`${BASE}/v1/image_generation`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        prompt: "A plain grey square.",
        aspect_ratio: "1:1",
        n: 1,
        response_format: "base64",
        prompt_optimizer: false,
        subject_reference: [{ type: "character", image_file: TINY_JPEG }],
      }),
      signal: AbortSignal.timeout(90_000),
    });

    const payload = await res.json().catch(() => null);
    const code = payload?.base_resp?.status_code;
    const message = payload?.base_resp?.status_msg || payload?.message || "";
    const hasImage = Boolean(payload?.data?.image_base64);

    console.log(
      `  ${model.padEnd(26)} HTTP ${res.status}  base_resp ${code ?? "-"}  ${
        hasImage ? "IMAGE" : ""
      } ${String(message).slice(0, 90)}`
    );
  } catch (err) {
    console.log(`  ${model.padEnd(26)} ${err.name}: ${err.message}`);
  }
}

console.log("");
