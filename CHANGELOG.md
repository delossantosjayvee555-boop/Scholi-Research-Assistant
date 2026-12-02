# Changelog

## 2.4.0 - Vercel
- `api/[...path].mjs` (Vercel function), `vercel.json`, `scripts/build-vercel.mjs`, `scripts/dev-server.mjs`, docs/VERCEL.md.
- Storage: Redis over HTTPS (Upstash / Vercel Marketplace) so settings, logs and live chats persist on Vercel; `persistent()` flag.
- Built-in live chat over HTTP polling (`/api/live/*`, librarian desk `/api/admin/live/*`): works on Vercel and Netlify with no extra server. The Socket.io server stays optional.
- Quick buttons rebuild after the configuration loads; Content-Security-Policy now allows book covers.

## 2.3.0 - Live chat with the librarian
- `live-chat/` server (Socket.io 4) and a visitor panel + librarian desk tab, adapted from the room/message pattern of adrianhajdin/project_chat_application with anonymous aliases, private rooms, PIN-protected desk, limits and no stored transcripts (docs/LIVE_CHAT.md).
- `/api/config` returns `live_url` (env `LIVE_CHAT_URL`).

## 2.2.0 - Destiny-style catalog, structured answers, Botpress bridge
- Every copy from the masterfile is kept (barcode, call number with copy no., status, date acquired, description, price) plus circulation type and shelf category (`cp`, `cat`).
- New "Find books" screen: search by one word (title, author, topic), call number, ISBN; filters (collection, year, copies listed available, library for teachers), sorting, paging, book covers (Open Library by ISBN, coloured title tile otherwise), record view listing each copy with its call number.
- Chat: titles, authors, topics and one-word searches return structured book cards (8 per answer, "See all N results"), not text lists. Several questions in one message are answered one by one.
- Librarian panel: all copies with call numbers, export of the whole masterfile as CSV (one row per copy).
- Optional Botpress Chat API bridge for questions Scholi cannot answer (docs/BOTPRESS.md).
- API: GET /api/catalog/search, GET /api/catalog/record.

## 2.1.0 - Catalog integration + standalone HTML
- Catalog / bibliographic records rebuilt from the Accession Record masterfile (snapshot 2026-08-17): 37,641 records, 49,623 copies across GS, JHS, SHS and Archives, with call number, publisher, year, ISBN, copy counts by status and barcodes (`build/build_catalog.py`).
- Learners see GS Library titles only; teachers and the librarian panel see all libraries. GS titles rank first.
- New: barcode / accession-number lookup in chat, search fields call: isbn: barcode: publisher: library:, call numbers shown in book answers, librarian panel tabs Catalog, Test bench (Question Bank) and Guides.
- Answers quote "copies listed in the accession record of <date>"; Scholi still never claims a book is on the shelf.
- Exact-title detection tightened for the larger catalog; typo vocabulary down-weights catalog words.
- `scholi-chatbot.html`: single-file build (page + knowledge base + catalog + engine + librarian panel), runs without a server (`browser/`, `docs/STANDALONE_HTML.md`).

## 2.0.0 - Blueprint integration
- Server split into layers (config, middleware, services: knowledge, rag, ai, repository, drive, audit, safety).
- Document repository: audience (Public / Staff / Restricted), approval (Draft / Approved / Archived), versions, chunking with citation sections, retrieval check after approval, change log.
- Librarian panel: Document repository tab, "view as learner/parent/teacher" search, Google Drive test and import, catalog link setting.
- AI provider switch: free (default), OpenAI Responses API, or Claude. Retrieval stays on the server; citations come from retrieved passages.
- Answers now return structured `sources`; title answers offer a "Check the library catalog" button.
- Faster retrieval (cached index, rare-word boost); `x-request-id` on every response.
- Librarian PIN documented as GSLRC; site-wide PIN lockout.
- Tests: 67 core + 73 audit + 48 repository + 60 held-out questions + browser test.

## 1.1.0 - Audit
Safety replies, typo tolerance, Boolean advanced search, open/closed status, feedback, deep links, security headers.

## 1.0.0
First release: knowledge cards, free mode, PIN-gated librarian panel, animated page.


## 2.5.0 - Research intent routing
- Added high-priority research intent recognition before catalog/book-suggestion routing.
- Added Research Assistant handling for research guidance, scholarly source discovery through Crossref, RRL synthesis support and APA 7 requests.
- Added DDC classification intent handling with a verification-first policy and OCLC/Library of Congress references.
- Added automated intent-recognition tests.
- Existing catalog search, library FAQ cards, book suggestions and learner privacy safeguards remain in place.
