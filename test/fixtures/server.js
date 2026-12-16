import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { formHtml, path, publicForm, selects } from "./form.js";

const client = await readFile(new URL("./client.js", import.meta.url), "utf8");

export function fixtureServer() {
  const sessions = new Map();
  const publicSessions = new Map();
  const publicRequests = [];
  let publicFailure = false;

  function sessionFor(sid, failure = "") {
    if (!sessions.has(sid)) {
      sessions.set(sid, { state: {}, failure, fired: false, postbacks: 0, fullPosts: 0 });
    }
    return sessions.get(sid);
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const session = sessionFor(url.searchParams.get("sid") ?? "demo", url.searchParams.get("failure") ?? "");
    const respond = (status, body, type = "text/plain; charset=utf-8") => {
      response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      response.end(body);
    };
    try {
      if (url.pathname === "/fixture-client.js") return respond(200, client, "text/javascript; charset=utf-8");
      if (url.pathname === "/captcha-refresh") return respond(500, "Imitation captcha refresh failure");
      if (url.pathname !== path) return respond(404, "Unknown fixture page");
      if (request.headers.accept === "text/html") {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const fields = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
        publicRequests.push({
          method: request.method, fields, cookie: request.headers.cookie, contentType: request.headers["content-type"], at: Date.now()
        });
        if (publicFailure === "timeout-once") {
          publicFailure = false;
          await new Promise((resolve) => response.once("close", resolve));
          return;
        }
        if (publicFailure) return respond(503, "Imitation public form unavailable");
        const prefix = "ctl00$MainContent$";
        if (request.method === "GET") {
          const id = "public-" + (publicSessions.size + 1);
          publicSessions.set(id, { version: 0, state: { area: "rural" } });
          response.setHeader("Set-Cookie", ["fixture=" + id + "; Path=/; HttpOnly", "fixture-mode=public; Path=/"]);
          return respond(200, publicForm({ area: "rural" }, 0), "text/html; charset=utf-8");
        }
        const id = /(?:^|; )fixture=([^;]+)/.exec(request.headers.cookie ?? "")?.[1];
        const publicSession = publicSessions.get(id);
        if (!publicSession || !request.headers.cookie?.includes("fixture-mode=public") ||
            fields.__VIEWSTATE !== "ticket&" + publicSession.version ||
            fields.__EVENTVALIDATION !== "event-" + publicSession.version || fields.__EVENTARGUMENT !== "" ||
            fields[prefix + "rblEpicAvailable"] !== "No") return respond(400, "Invalid form state");
        const allowed = /^(?:__(?:VIEWSTATE|EVENTVALIDATION|EVENTTARGET|EVENTARGUMENT)|ctl00\$MainContent\$(?:rblEpicAvailable|area|urbanType|ddlDistrict|ddlTehsil|ddlBlock|ddlVillage|ddlSector|ddlVyavsay))$/;
        if (Object.keys(fields).some((name) => !allowed.test(name))) return respond(400, "Unexpected field");
        const target = fields.__EVENTTARGET?.slice(prefix.length);
        if (!["rbUrban", "rbNagarNigam", "rbNagarPalika", "ddlDistrict", "ddlTehsil", "ddlBlock", "ddlSector"].includes(target)) {
          return respond(400, "Unexpected event target");
        }
        const state = { area: fields[prefix + "area"] === "rbUrban" ? "urban" : "rural",
          urbanType: { rbNagarNigam: "corporation", rbNagarPalika: "town" }[fields[prefix + "urbanType"]] };
        for (const name of ["ddlDistrict", "ddlTehsil", "ddlBlock", "ddlVillage", "ddlSector"]) {
          if (fields[prefix + name]) state["MainContent_" + name] = fields[prefix + name];
        }
        return respond(200, publicForm(state, ++publicSession.version), "text/html; charset=utf-8");
      }
      const assisted = url.searchParams.get("mode") === "anya";
      if (request.method === "POST") {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const values = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
        const { action, parent, ...fields } = values;
        if (request.headers["x-requested-with"] === "XMLHttpRequest") {
          session.postbacks++;
          await setTimeout(140); // The previous options remain on the page until the response arrives.
          if (session.failure === "no-reload") {
            response.setHeader("X-Fixture-No-Reload", "yes");
            return respond(500, "Imitation async failure without a fallback");
          }
          if (session.failure === "persistent" || (!session.fired && ["once", "lost", "masked"].includes(session.failure))) {
            session.fired = true;
            return respond(500, "Imitation async postback failure");
          }
          session.state = { ...fields, otpSent: session.state.otpSent, helperComplete: assisted };
          return respond(200, selects(session.state, session.failure === "options"), "text/html; charset=utf-8");
        }
        session.fullPosts++;
        if (action === "fallback" && session.failure === "persistent") {
          return respond(500, "Imitation full-page failure");
        }
        if (action === "fallback" && session.failure === "lost") {
          session.state = {};
        } else {
          session.state = { ...fields, otpSent: action === "send-otp" || session.state.otpSent, helperComplete: assisted };
          if (action === "fallback" && session.failure === "masked") session.state.txtEpic = "ZZZ•••••••";
        }
      }
      respond(200, formHtml(session.state, {
        assisted, optionsMissing: session.failure === "options", extraField: session.failure === "extra"
      }),
        "text/html; charset=utf-8");
    } catch {
      respond(500, "Imitation server error");
    }
  });

  return {
    server,
    sessionFor,
    publicRequests,
    setPublicFailure(value) { publicFailure = value; },
    configure(sid, failure) {
      Object.assign(sessionFor(sid), { failure, fired: false });
    }
  };
}
