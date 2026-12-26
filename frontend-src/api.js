const PREFIX = "/api";

const req = (url, options = {}) => {
  const { body } = options;

  return fetch((PREFIX + url).replace(/\/\/$/, ""), {
    ...options,
    body: body ? JSON.stringify(body) : null,
    headers: {
      ...options.headers,
      ...(body ? { "Content-Type": "application/json" } : null),
    },
  }).then((res) =>
    res.ok
      ? res.status === 204
        ? null
        : res.json()
      : res.text().then((message) => {
          throw new Error(message);
        })
  );
};

export const getNotes = ({ age, search, page } = {}) => {
  const params = new URLSearchParams();
  if (age) params.set("filter", age);
  if (search) params.set("search", search);
  if (page) params.set("page", page);
  const qs = params.toString();
  return req(`/notes${qs ? "?" + qs : ""}`);
};

export const createNote = (title, text) =>
  req("/notes", { method: "POST", body: { title, text } });

export const getNote = (id) => req(`/notes/${id}`);

export const archiveNote = (id) =>
  req(`/notes/${id}/archive`, { method: "POST" });

export const unarchiveNote = (id) =>
  req(`/notes/${id}/restore`, { method: "POST" });

export const editNote = (id, title, text) =>
  req(`/notes/${id}`, { method: "PUT", body: { title, text } });

export const deleteNote = (id) => req(`/notes/${id}`, { method: "DELETE" });

export const deleteAllArchived = () =>
  req("/notes/archive/all", { method: "DELETE" });

export const notePdfUrl = (id) => `/api/notes/${id}/pdf`;
