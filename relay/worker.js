// Forward LINE webhooks untouched to the learner's GitHub Actions, which verifies them.
// ROUTES (a secret) maps each bot's destination ID to {repo, token, workflow?, ref?};
// token names another secret holding a GitHub token with Actions: write on that repo.

// GitHub accepts at most 65,535 characters of inputs, and base64 adds a third.
const MAX_BODY = 45_000;

function base64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

async function dispatch(route, token, body, signature) {
  const workflow = route.workflow || "line-ask.yml";
  const response = await fetch(
    `https://api.github.com/repos/${route.repo}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "tetsu-line-relay",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: route.ref || "main", inputs: { body, signature } }),
    },
  );
  if (!response.ok) {
    console.log(`dispatch to ${route.repo} failed: HTTP ${response.status}`);
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }
    const signature = request.headers.get("x-line-signature");
    if (!signature) {
      return new Response("Bad Request", { status: 400 });
    }
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.length > MAX_BODY) {
      return new Response("Payload Too Large", { status: 413 });
    }
    let payload;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    const route = JSON.parse(env.ROUTES || "{}")[payload.destination];
    if (!Array.isArray(payload.events) || payload.events.length === 0) {
      return new Response("OK");
    }
    if (!route || !env[route.token]) {
      console.log("no route for this bot");
      return new Response("OK");
    }
    ctx.waitUntil(dispatch(route, env[route.token], base64(raw), signature).catch((error) => {
      console.log(`dispatch to ${route.repo} failed: ${error}`);
    }));
    return new Response("OK");
  },
};
