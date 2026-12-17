import { store, tr, uid } from "./lib.js";

export class ApiError extends Error {
  constructor(message, status, reason) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

const offlineText = () => tr(
  "No connection. Check your internet and try again.",
  "Connection nahi hai. Internet check karke dobara try karein.");

function messageFor(status, body) {
  if (body?.reason === "quota") {
    return tr("Live AI is used up for today. Hints and lessons still work.",
      "Aaj ka live AI khatam ho gaya. Hints aur lessons chalte rahenge.");
  }
  if (typeof body?.detail === "string") return body.detail;
  if (status === 422) return tr("Something in that form is not valid. Check it and try again.",
    "Form mein kuch sahi nahi hai. Check karke dobara try karein.");
  return tr("The server could not do that. Your work is safe, try again in a moment.",
    "Server yeh nahi kar paaya. Aapka kaam safe hai, thodi der mein try karein.");
}

async function request(method, path, body, teacher) {
  const headers = {};
  const student = store.get("student");
  if (teacher) headers["X-Teacher-Token"] = store.get("teachers", {})[teacher] ?? "";
  else if (student) headers["X-Student-Token"] = student;

  const form = body instanceof FormData;
  if (body && !form) headers["Content-Type"] = "application/json";

  let response;
  try {
    response = await fetch(`/api${path}`, {
      method, headers, body: body && !form ? JSON.stringify(body) : body,
    });
  } catch {
    throw new ApiError(offlineText(), 0);
  }
  const type = response.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await response.json() : await response.text();
  if (!response.ok) throw new ApiError(messageFor(response.status, data), response.status, data?.reason);
  return data;
}

export const api = {
  get: (path) => request("GET", path),
  post: (path, body) => request("POST", path, body),
  patch: (path, body) => request("PATCH", path, body),
};

export function teacherApi(classId) {
  const base = `/teacher/${classId}`;
  return {
    get: (path = "") => request("GET", base + path, null, classId),
    post: (path, body) => request("POST", base + path, body, classId),
    put: (path, body) => request("PUT", base + path, body, classId),
    patch: (path, body) => request("PATCH", base + path, body, classId),
    del: (path = "", body) => request("DELETE", base + path, body, classId),
  };
}

const pause = (ms) => new Promise((done) => {
  const finish = () => { clearTimeout(timer); removeEventListener("online", finish); done(); };
  const timer = setTimeout(finish, ms);
  addEventListener("online", finish);
});

/** Send an answer and keep trying until it arrives. The attempt id stops double counting. */
export async function sendKept(path, body, onWaiting) {
  const item = { path, body: { attempt_id: uid(), ...body } };
  store.set("unsent", item);
  for (;;) {
    try {
      const result = await request("POST", item.path, item.body);
      store.set("unsent", null);
      onWaiting?.(false);
      return result;
    } catch (error) {
      if (error.status !== 0 && error.status < 500) {
        store.set("unsent", null);
        throw error;
      }
      if (error.status === 503) {
        store.set("unsent", null);
        throw error;
      }
      onWaiting?.(true);
      await pause(4000);
    }
  }
}

/** An answer left over from a page that closed while offline. */
export async function flushUnsent() {
  const item = store.get("unsent");
  if (!item || !store.get("student")) return;
  try {
    await request("POST", item.path, item.body);
    store.set("unsent", null);
  } catch (error) {
    if (error.status) store.set("unsent", null);
  }
}
