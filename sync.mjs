// Google Drive import. Reads the designated knowledge folder and brings text documents into the repository as DRAFTS
// (never public until a librarian approves them and chooses the audience). Credentials stay on the server.
// Uses the documented Google OAuth token endpoint and Drive API v3 (files.list, files.export, files.get alt=media).
// Not yet verified against the school's own Google account: run "Test Drive connection" in the librarian panel first.
import { ENV } from "../../config/env.mjs";
import { CATEGORIES, loadRepo, saveRepo, upsertDoc, audit } from "../repository/registry.mjs";
import { store } from "../database/store.mjs";

export const driveConfigured = () => !!(ENV("GOOGLE_DRIVE_CLIENT_ID", "") && ENV("GOOGLE_DRIVE_CLIENT_SECRET", "") && ENV("GOOGLE_DRIVE_REFRESH_TOKEN", "") && ENV("GOOGLE_DRIVE_ROOT_FOLDER_ID", ""));
const FOLDER = "application/vnd.google-apps.folder";
const TEXT_TYPES = new Set(["text/plain", "text/markdown", "text/csv", "text/x-markdown"]);
const MAX_FILES = 60, MAX_DEPTH = 4, BUDGET_MS = 22000;

async function accessToken() {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: ENV("GOOGLE_DRIVE_CLIENT_ID", ""), client_secret: ENV("GOOGLE_DRIVE_CLIENT_SECRET", ""), refresh_token: ENV("GOOGLE_DRIVE_REFRESH_TOKEN", ""), grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error("Google sign-in failed (" + res.status + "). Check the Drive credentials in Netlify.");
  return (await res.json()).access_token;
}
const gget = async (tok, url, asText = false) => {
  const res = await fetch(url, { headers: { authorization: "Bearer " + tok }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error("Drive request failed (" + res.status + ")");
  return asText ? res.text() : res.json();
};
async function listFolder(tok, id) {
  const out = []; let page = "";
  do {
    const q = encodeURIComponent(`'${id.replace(/'/g, "")}' in parents and trashed=false`);
    const j = await gget(tok, `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=100&fields=nextPageToken,files(id,name,mimeType,modifiedTime,md5Checksum)${page ? "&pageToken=" + encodeURIComponent(page) : ""}&supportsAllDrives=true&includeItemsFromAllDrives=true`);
    out.push(...(j.files || [])); page = j.nextPageToken || "";
  } while (page && out.length < 300);
  return out;
}
export async function testDrive() {
  if (!driveConfigured()) return { ok: false, message: "Google Drive is not configured. Add the GOOGLE_DRIVE_* variables in Netlify." };
  try { const tok = await accessToken(); const files = await listFolder(tok, ENV("GOOGLE_DRIVE_ROOT_FOLDER_ID", "")); return { ok: true, message: `Connected. The root folder has ${files.length} item(s).` }; }
  catch (e) { return { ok: false, message: e.message }; }
}
export async function syncDrive() {
  const t0 = Date.now(); const log = { ts: new Date().toISOString(), discovered: 0, imported: 0, updated: 0, unchanged: 0, skipped: [], errors: [] };
  if (!driveConfigured()) { log.errors.push("Google Drive is not configured."); return log; }
  try {
    const tok = await accessToken(); const repo = await loadRepo(true);
    const walk = async (folderId, cat, depth) => {
      if (depth > MAX_DEPTH || log.discovered >= MAX_FILES || Date.now() - t0 > BUDGET_MS) return;
      for (const f of await listFolder(tok, folderId)) {
        if (log.discovered >= MAX_FILES || Date.now() - t0 > BUDGET_MS) { log.skipped.push({ name: "(more files)", reason: "run the sync again to continue" }); return; }
        if (f.mimeType === FOLDER) { if (/^99_|ARCHIVE/i.test(f.name)) continue; await walk(f.id, CATEGORIES.find((c) => c === f.name) || cat, depth + 1); continue; }
        log.discovered++;
        try {
          let text = "";
          if (f.mimeType === "application/vnd.google-apps.document") text = await gget(tok, `https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=text/plain`, true);
          else if (f.mimeType === "application/vnd.google-apps.spreadsheet") text = await gget(tok, `https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=text/csv`, true);
          else if (TEXT_TYPES.has(f.mimeType)) text = await gget(tok, `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true`, true);
          else { log.skipped.push({ name: f.name, reason: "needs text extraction (PDF, Word, slides, images are not read yet): save it as a Google Doc or text file" }); continue; }
          const before = repo.docs.length;
          const { changed, doc } = upsertDoc(repo, { title: f.name.replace(/\.[a-z0-9]+$/i, ""), category: cat, access: "RESTRICTED", text, drive_file_id: f.id, modified: f.modifiedTime });
          if (!changed) log.unchanged++; else if (repo.docs.length > before) log.imported++; else log.updated++;
          void doc;
        } catch (e) { log.errors.push(`${f.name}: ${e.message}`); }
      }
    };
    await walk(ENV("GOOGLE_DRIVE_ROOT_FOLDER_ID", ""), "03_LIBRARY_SERVICES", 0);
    if (log.imported || log.updated) await saveRepo(repo);
  } catch (e) { log.errors.push(e.message); }
  try { await store("synclogs").setJSON(`${log.ts}`, log); } catch { /* best effort */ }
  await audit("drive-sync", "drive", `imported ${log.imported}, updated ${log.updated}, errors ${log.errors.length}`);
  return log;
}
