// ==UserScript==
// @name         Telegram Batch Video Downloader
// @namespace    https://github.com/Levon0Asatryan
// @version      0.8.0
// @description  Download all videos from a Telegram channel or chat in batches — filter by date range and tags, then save them straight into a folder you choose. Powered by Telegram Web K's own search and download engine.
// @author       Levon Asatryan
// @license      MIT
// @homepageURL  https://github.com/Levon0Asatryan/telegram-batch-video-downloader
// @supportURL   https://github.com/Levon0Asatryan/telegram-batch-video-downloader/issues
// @downloadURL  https://raw.githubusercontent.com/Levon0Asatryan/telegram-batch-video-downloader/main/telegram-batch-video-downloader.user.js
// @updateURL    https://raw.githubusercontent.com/Levon0Asatryan/telegram-batch-video-downloader/main/telegram-batch-video-downloader.user.js
// @icon         https://www.google.com/s2/favicons?sz=64&domain=web.telegram.org
// @match        https://web.telegram.org/k/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  "use strict";

  const VERSION = "0.8.0";
  const ENGINE = "Telegram native video search + native downloader + selectable folder";
  const PAGE = window;
  const PAGE_SIZE = 100;
  const MEM_LIMIT = 1536 * 1024 * 1024; // 1.5 GiB: folder mode buffers one video at a time

  const state = {
    running: false,
    cancelRequested: false,
    currentDownload: null,
    lastConfig: null,
    lastResults: [],
    logs: [],
    stats: null,
    folderHandle: null,
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function freshStats() {
    return {
      version: VERSION,
      pagesRequested: 0,
      serverReportedVideos: null,
      nativeMessagesReceived: 0,
      uniqueMessages: 0,
      inDateRange: 0,
      validatedVideos: 0,
      rejectedNonVideos: 0,
      skippedProtected: 0,
      tagMatched: 0,
      downloadsStarted: 0,
      downloaded: 0,
      folderDownloads: 0,
      browserFallbacks: 0,
      errors: 0,
    };
  }

  state.stats = freshStats();

  function log(...args) {
    const line = args.map((v) => {
      if (v instanceof Error) return `${v.name}: ${v.message}`;
      if (typeof v === "object") {
        try { return JSON.stringify(v); } catch (_) {}
      }
      return String(v);
    }).join(" ");
    state.logs.push(`${new Date().toISOString()} ${line}`);
    if (state.logs.length > 150) state.logs.shift();
    console.log(`[TG Batch v${VERSION}]`, ...args);
  }

  function getNative() {
    const appImManager = PAGE.appImManager;
    const rootScope = PAGE.rootScope;
    const managers = appImManager?.managers || rootScope?.managers;

    return {
      appImManager,
      rootScope,
      managers,
      messagesManager: managers?.appMessagesManager,
      peersManager: managers?.appPeersManager,
      chatsManager: managers?.appChatsManager,
      downloadManager: PAGE.appDownloadManager,
      chat: appImManager?.chat,
      peerId: appImManager?.chat?.peerId,
      threadId: appImManager?.chat?.threadId,
      monoforumThreadId: appImManager?.chat?.monoforumThreadId,
    };
  }

  function readiness() {
    const n = getNative();
    const problems = [];

    if (!n.appImManager) problems.push("appImManager missing");
    if (!n.messagesManager?.getHistory) problems.push("appMessagesManager.getHistory missing");
    if (!n.downloadManager?.downloadToDisc) problems.push("appDownloadManager.downloadToDisc missing");
    if (!n.peerId) problems.push("open a Telegram channel/chat first");

    return { ok: problems.length === 0, problems, native: n };
  }

  async function waitForNative(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const r = readiness();
      if (r.ok) return r.native;
      await sleep(100);
    }

    const r = readiness();
    throw new Error(`Native Telegram engine unavailable: ${r.problems.join("; ")}`);
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function todayValue() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseDate(value, endOfDay) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!m) return null;

    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);

    const result = endOfDay
      ? new Date(y, mo, d, 23, 59, 59, 999)
      : new Date(y, mo, d, 0, 0, 0, 0);

    return Number.isNaN(result.getTime()) ? null : result;
  }

  function formatDate(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseTags(raw) {
    return String(raw || "")
      .split(/[\n,;]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }

  function matchesTags(message, tags, mode) {
    // Empty tags deliberately mean ALL videos in the date range.
    if (!tags.length) return true;

    const text = String(message?.message || "").toLocaleLowerCase();
    const needles = tags.map((tag) => tag.toLocaleLowerCase());

    return mode === "ALL"
      ? needles.every((needle) => text.includes(needle))
      : needles.some((needle) => text.includes(needle));
  }

  function messageDateMs(message) {
    const raw = Number(message?.date);
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return raw < 1e12 ? raw * 1000 : raw;
  }

  function exactVideoDocument(message) {
    if (!message || message._ !== "message") return null;

    const media = message.media;
    if (!media || media._ !== "messageMediaDocument") return null;

    const doc = media.document;
    if (!doc || doc._ !== "document") return null;

    // Strongest signal: Web K's hydrated Document derives type='video'.
    if (doc.type === "video") return doc;

    // Compatibility fallback only if no derived type exists at all.
    // Do NOT accept an explicitly different type like gif/round/audio.
    const mime = String(doc.mime_type || "").toLowerCase();
    if ((doc.type === undefined || doc.type === null || doc.type === "") &&
        mime.startsWith("video/")) {
      return doc;
    }

    return null;
  }

  // Telegram marks chats and messages whose content may not be saved with
  // `noforwards`. This script deliberately honours that flag instead of working
  // around it: a protected chat aborts the run, and a protected message is skipped.
  function messageForbidsSaving(message) {
    return !!(message?.pFlags?.noforwards || message?.noforwards);
  }

  // Returns true (protected), false (not protected), or null when it cannot be
  // determined - in which case the per-message check above still applies.
  async function peerForbidsSaving(native) {
    const peerId = native?.peerId;
    if (peerId === undefined || peerId === null) return null;

    const candidates = [
      () => native.peersManager?.getPeer?.(peerId),
      () => native.chatsManager?.getChat?.(Math.abs(Number(peerId))),
    ];

    for (const resolve of candidates) {
      try {
        const peer = await Promise.resolve(resolve());
        const flags = peer?.pFlags;
        if (flags && typeof flags === "object" && "noforwards" in flags) {
          return !!flags.noforwards;
        }
        if (peer && typeof peer === "object" && "noforwards" in peer) {
          return !!peer.noforwards;
        }
      } catch (error) {
        log("Could not read chat save restriction", error);
      }
    }

    return null;
  }

  function messageKey(message) {
    return `${String(message?.peerId ?? "")}:${String(message?.mid ?? message?.id ?? "")}`;
  }

  function safeName(value) {
    const cleaned = String(value || "")
      .replace(/[\\/:*?"<>|]+/g, "_")
      .replace(/\s+/g, " ")
      .trim();

    if (cleaned.length <= 220) return cleaned;

    // Keep the extension when truncating very long names so the file stays openable.
    const dot = cleaned.lastIndexOf(".");
    const ext = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : "";
    return cleaned.slice(0, 220 - ext.length) + ext;
  }

  function extensionForMime(mime) {
    const m = String(mime || "").toLowerCase();
    if (m === "video/webm") return "webm";
    if (m === "video/quicktime") return "mov";
    if (m === "video/x-matroska") return "mkv";
    return "mp4";
  }

  function outputName(entry) {
    const original = safeName(entry.document?.file_name);
    if (original) return original;

    return `${formatDate(entry.dateMs)}_telegram_${entry.message.mid}.${extensionForMime(entry.document?.mime_type)}`;
  }

  async function materializeMessages(value, manager, peerId) {
    if (Array.isArray(value?.messages) && value.messages.length) {
      return value.messages.filter(Boolean);
    }

    const history = Array.isArray(value?.history) ? value.history : [];
    if (!history.length) return [];

    const results = [];
    for (const mid of history) {
      try {
        const message = await Promise.resolve(manager.getMessageByPeer(peerId, mid));
        if (message) results.push(message);
      } catch (_) {}
    }
    return results;
  }

  async function enumerateVideos(config) {
    const n = await waitForNative();
    const manager = n.messagesManager;
    const peerId = n.peerId;

    const results = [];
    const seen = new Set();

    let offsetId = 0;
    let offsetPeerId = peerId;
    let priorOffset = null;

    // Expand by a couple of seconds and enforce exact inclusive boundaries locally.
    const minDate = config.from.getTime() - 2000;
    const maxDate = config.to.getTime() + 2000;

    for (let page = 0; page < 10000 && !state.cancelRequested; page += 1) {
      state.stats.pagesRequested += 1;
      setStatus(`v${VERSION} · Telegram native video search · page ${state.stats.pagesRequested}`, null);

      const options = {
        peerId,
        query: "",
        inputFilter: { _: "inputMessagesFilterVideo" },
        offsetId,
        offsetPeerId,
        limit: PAGE_SIZE,
        minDate,
        maxDate,
        searchType: "uncached",
      };

      if (n.threadId) options.threadId = n.threadId;
      if (n.monoforumThreadId) options.monoforumThreadId = n.monoforumThreadId;

      let value;
      try {
        value = await Promise.resolve(manager.getHistory(options));
      } catch (error) {
        throw new Error(`Telegram video search failed: ${error?.message || error}`);
      }

      if (state.stats.serverReportedVideos === null && Number.isFinite(Number(value?.count))) {
        state.stats.serverReportedVideos = Number(value.count);
      }

      const messages = await materializeMessages(value, manager, peerId);
      state.stats.nativeMessagesReceived += messages.length;

      let newOnPage = 0;

      for (const message of messages) {
        const key = messageKey(message);
        if (!key || seen.has(key)) continue;

        seen.add(key);
        newOnPage += 1;
        state.stats.uniqueMessages += 1;

        const dateMs = messageDateMs(message);
        if (dateMs === null ||
            dateMs < config.from.getTime() ||
            dateMs > config.to.getTime()) {
          continue;
        }

        state.stats.inDateRange += 1;

        if (messageForbidsSaving(message)) {
          state.stats.skippedProtected += 1;
          log("Skipped message because Telegram marks its content as protected", {
            mid: message.mid,
          });
          continue;
        }

        const document = exactVideoDocument(message);
        if (!document) {
          state.stats.rejectedNonVideos += 1;
          log("Rejected native search result because exact document is not video", {
            mid: message.mid,
            media: message.media?._,
            type: message.media?.document?.type,
            mime: message.media?.document?.mime_type,
          });
          continue;
        }

        state.stats.validatedVideos += 1;

        if (!matchesTags(message, config.tags, config.mode)) continue;
        state.stats.tagMatched += 1;

        results.push({
          message,
          document,
          dateMs,
        });
      }

      const historyLen = Array.isArray(value?.history) ? value.history.length : messages.length;
      const last = messages[messages.length - 1];
      const nextOffset = last?.mid || 0;
      const isTopEnd = !!value?.isEnd?.top;

      log("Search page", {
        returned: messages.length,
        newOnPage,
        nextOffset,
        isTopEnd,
        validated: state.stats.validatedVideos,
      });

      if (
        messages.length === 0 ||
        historyLen < PAGE_SIZE ||
        isTopEnd ||
        newOnPage === 0 ||
        !nextOffset ||
        nextOffset === offsetId ||
        nextOffset === priorOffset
      ) {
        break;
      }

      priorOffset = offsetId;
      offsetId = nextOffset;
      offsetPeerId = last?.peerId ?? peerId;
    }

    return results;
  }

  function formatBytes(bytes) {
    let n = Number(bytes) || 0;
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i += 1;
    }
    return `${i ? n.toFixed(n < 10 ? 2 : 1) : Math.round(n)} ${units[i]}`;
  }

  function folderPickerSupported() {
    return typeof PAGE.showDirectoryPicker === "function";
  }

  async function chooseFolder() {
    if (!folderPickerSupported()) {
      throw new Error("Folder selection requires a browser with File System Access API support, such as Chrome or Edge.");
    }

    const handle = await PAGE.showDirectoryPicker({
      id: "telegram-batch-video-downloader",
      mode: "readwrite",
    });

    state.folderHandle = handle;
    refreshFolderUi();
    log("Folder selected", handle?.name || "(unnamed)");
    return handle;
  }

  function clearFolder() {
    state.folderHandle = null;
    refreshFolderUi();
    log("Folder selection cleared");
  }

  async function freeFileName(directoryHandle, name) {
    const safe = safeName(name) || `telegram_video_${Date.now()}.mp4`;
    const dot = safe.lastIndexOf(".");
    const base = dot > 0 ? safe.slice(0, dot) : safe;
    const ext = dot > 0 ? safe.slice(dot) : "";

    for (let i = 0; i < 500; i += 1) {
      const candidate = i ? `${base} (${i})${ext}` : safe;
      try {
        await directoryHandle.getFileHandle(candidate);
      } catch (error) {
        if (error?.name === "NotFoundError") return candidate;
        // Some implementations do not expose NotFoundError consistently.
        return candidate;
      }
    }

    return `${base} (${Date.now()})${ext}`;
  }

  async function writeBlobToFolder(directoryHandle, blob, requestedName) {
    if (!directoryHandle) throw new Error("No destination folder selected.");
    if (!(blob instanceof Blob) || blob.size <= 0) throw new Error("Telegram returned an empty/non-Blob download.");

    const fileName = await freeFileName(directoryHandle, requestedName);
    const fileHandle = await directoryHandle.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();

    try {
      await writable.write(blob);
    } finally {
      await writable.close();
    }

    return fileName;
  }

  function startNativeBlobDownload(downloadManager, media) {
    const method =
      typeof downloadManager?.downloadMedia === "function"
        ? "downloadMedia"
        : typeof downloadManager?.download === "function"
          ? "download"
          : null;

    if (!method) {
      throw new Error("This Telegram Web K build does not expose downloadMedia/download for folder mode.");
    }

    return downloadManager[method]({ media });
  }

  async function nativeResultToBlob(task) {
    const result = await Promise.resolve(task);

    if (result instanceof Blob) return result;
    if (result?.blob instanceof Blob) return result.blob;

    if (typeof result === "string") {
      const response = await fetch(result);
      if (!response.ok) throw new Error(`Could not read Telegram download result: HTTP ${response.status}`);
      return await response.blob();
    }

    throw new Error("Telegram native folder-mode download did not return a Blob.");
  }

  function attachNativeProgress(task, index, total, fileName, destinationLabel) {
    if (!task?.addNotifyListener) return;

    try {
      task.addNotifyListener((details) => {
        const done = Number(details?.done);
        const totalBytes = Number(details?.total);

        if (Number.isFinite(done) && Number.isFinite(totalBytes) && totalBytes > 0) {
          const fraction = Math.max(0, Math.min(1, done / totalBytes));
          setStatus(
            `v${VERSION} · ${index + 1}/${total} · ${fileName} · ${Math.round(fraction * 100)}% · ${destinationLabel}`,
            fraction
          );
        }
      });
    } catch (error) {
      log("Progress listener could not be attached", error);
    }
  }

  async function downloadEntry(entry, index, total, config) {
    const n = await waitForNative();
    const fileName = outputName(entry);
    const size = Number(entry.document?.size || 0);
    const wantsFolder = !!config.folderHandle;
    const hasBlobDownloader =
      typeof n.downloadManager?.downloadMedia === "function" ||
      typeof n.downloadManager?.download === "function";
    const canUseFolder = wantsFolder && hasBlobDownloader && size <= MEM_LIMIT;

    state.stats.downloadsStarted += 1;

    let task;

    try {
      if (canUseFolder) {
        const folderName = config.folderHandle.name || "selected folder";
        setStatus(
          `v${VERSION} · Downloading ${index + 1}/${total}: ${fileName}\nDestination: ${folderName}`,
          0
        );

        // Use Telegram's own lower-level media downloader to obtain the exact
        // document bytes, then write that Blob through File System Access API.
        task = startNativeBlobDownload(n.downloadManager, entry.document);
        state.currentDownload = task;
        attachNativeProgress(task, index, total, fileName, `folder: ${folderName}`);

        const blob = await nativeResultToBlob(task);

        if (state.cancelRequested) throw new Error("Cancelled");

        const expectedSize = Number(entry.document?.size || 0);
        if (expectedSize > 0 && blob.size !== expectedSize) {
          throw new Error(
            `Telegram returned ${formatBytes(blob.size)}, expected ${formatBytes(expectedSize)}. File was not saved.`
          );
        }

        const actualName = await writeBlobToFolder(config.folderHandle, blob, fileName);

        state.stats.downloaded += 1;
        state.stats.folderDownloads += 1;

        log("Folder download complete", {
          mid: entry.message.mid,
          fileName: actualName,
          folder: folderName,
          type: entry.document.type,
          mime: entry.document.mime_type,
          size: blob.size,
        });

        return;
      }

      // Folder mode intentionally avoids buffering enormous videos in browser memory.
      // For those files, fall back to Web K's proven Service Worker/native download.
      if (wantsFolder && !hasBlobDownloader) {
        state.stats.browserFallbacks += 1;
        setStatus(
          `v${VERSION} · This Telegram build does not expose its Blob downloader.\n` +
          `Using Telegram's normal browser download for ${fileName}.`,
          0
        );
        await sleep(800);
      } else if (wantsFolder && size > MEM_LIMIT) {
        state.stats.browserFallbacks += 1;
        setStatus(
          `v${VERSION} · ${fileName} is ${formatBytes(size)}.\n` +
          `Folder mode buffers one file in memory, so files above ${formatBytes(MEM_LIMIT)} use Telegram's normal browser download instead.`,
          0
        );
        await sleep(800);
      } else {
        setStatus(`v${VERSION} · Downloading ${index + 1}/${total}: ${fileName}`, 0);
      }

      task = n.downloadManager.downloadToDisc({
        media: entry.document,
        fileName,
      });

      state.currentDownload = task;
      attachNativeProgress(task, index, total, fileName, "browser download");

      await Promise.resolve(task);
      state.stats.downloaded += 1;

      log("Browser/native download complete", {
        mid: entry.message.mid,
        fileName,
        type: entry.document.type,
        mime: entry.document.mime_type,
        size: entry.document.size,
      });
    } catch (error) {
      if (error?.message !== "Cancelled") state.stats.errors += 1;
      log("Download error", fileName, error);
      throw error;
    } finally {
      state.currentDownload = null;
    }
  }

  async function run(config) {
    if (state.running) {
      alert(`v${VERSION} is already running.`);
      return;
    }

    state.running = true;
    state.cancelRequested = false;
    state.currentDownload = null;
    state.lastConfig = config;
    state.lastResults = [];
    state.logs = [];
    state.stats = freshStats();
    updateCancelButton(true);

    try {
      const n = await waitForNative();

      log("Native engine ready", {
        peerId: String(n.peerId),
        threadId: n.threadId ? String(n.threadId) : null,
      });

      setStatus(`v${VERSION} · Asking Telegram itself for VIDEO messages…`, null);

      const protectedChat = await peerForbidsSaving(n);
      log("Chat save restriction", protectedChat === null ? "unknown" : protectedChat);

      if (protectedChat === true) {
        setStatus(
          summary(
            "This chat is marked by Telegram as protected content (saving disabled).\n" +
            "This script does not bypass that restriction, so nothing was downloaded."
          ),
          null
        );
        return;
      }

      const results = await enumerateVideos(config);
      state.lastResults = results;

      if (state.cancelRequested) {
        setStatus(summary("Cancelled during search."), null);
        return;
      }

      if (!results.length) {
        const reason = config.tags.length
          ? `No validated videos matched: ${config.tags.join(", ")}`
          : "Telegram's native VIDEO search returned no validated videos in this date range.";

        setStatus(summary(reason), null);
        return;
      }

      setStatus(summary(`Found ${results.length} exact video(s). Starting Telegram's own downloader…`), 0);

      for (let i = 0; i < results.length; i += 1) {
        if (state.cancelRequested) break;

        try {
          await downloadEntry(results[i], i, results.length, config);
        } catch (_) {
          if (state.cancelRequested) break;
          // Continue to the next exact video.
        }

        await sleep(350);
      }

      if (state.cancelRequested) {
        setStatus(summary("Cancelled."), null);
      } else {
        setStatus(summary(`Finished: ${state.stats.downloaded}/${results.length} downloaded.`), 1);
      }
    } catch (error) {
      state.stats.errors += 1;
      log(error);
      setStatus(summary(`Error: ${error?.message || error}`), null);
    } finally {
      state.running = false;
      state.currentDownload = null;
      updateCancelButton(false);
    }
  }

  function cancelRun() {
    state.cancelRequested = true;
    try { state.currentDownload?.cancel?.(); } catch (_) {}
    setStatus(summary("Cancellation requested…"), null);
  }

  function summary(prefix = "") {
    const s = state.stats;
    return [
      prefix,
      `Version: ${VERSION} · native engine`,
      `Search pages: ${s.pagesRequested} · Telegram count: ${s.serverReportedVideos ?? "?"}`,
      `Native messages: ${s.uniqueMessages} · in range: ${s.inDateRange}`,
      `Validated VIDEO documents: ${s.validatedVideos} · rejected non-video: ${s.rejectedNonVideos}`,
      s.skippedProtected ? `Skipped protected messages: ${s.skippedProtected}` : "",
      `Tag matched: ${s.tagMatched} · downloaded: ${s.downloaded} · errors: ${s.errors}`,
      `Saved to chosen folder: ${s.folderDownloads} · browser fallback: ${s.browserFallbacks}`,
    ].filter(Boolean).join("\n");
  }

  function diagnostics() {
    const r = readiness();
    const n = r.native;
    const c = state.lastConfig;

    return [
      "Telegram Batch Video Downloader",
      `Version: ${VERSION}`,
      `Engine: ${ENGINE}`,
      `URL: ${location.href}`,
      `Native ready: ${r.ok}`,
      `Problems: ${r.problems.join("; ") || "none"}`,
      `appImManager: ${!!PAGE.appImManager}`,
      `rootScope: ${!!PAGE.rootScope}`,
      `appDownloadManager: ${!!PAGE.appDownloadManager}`,
      `getHistory: ${!!n.messagesManager?.getHistory}`,
      `downloadToDisc: ${!!n.downloadManager?.downloadToDisc}`,
      `peerId: ${n.peerId !== undefined ? String(n.peerId) : "none"}`,
      `threadId: ${n.threadId !== undefined ? String(n.threadId) : "none"}`,
      c ? `range: ${formatDate(c.from.getTime())} -> ${formatDate(c.to.getTime())}` : "range: none",
      c ? `tags: ${c.tags.length ? c.tags.join(" | ") : "(empty = all videos)"}` : "tags: none",
      c ? `match mode: ${c.mode}` : "match mode: none",
      `honours protected content: yes (noforwards is never bypassed)`,
      `folder picker supported: ${folderPickerSupported()}`,
      `selected folder: ${state.folderHandle?.name || "(browser Downloads)"}`,
      `folder memory limit: ${formatBytes(MEM_LIMIT)}`,
      `downloadMedia available: ${typeof n.downloadManager?.downloadMedia === "function"}`,
      `download fallback available: ${typeof n.downloadManager?.download === "function"}`,
      `stats: ${JSON.stringify(state.stats)}`,
      `last result count: ${state.lastResults.length}`,
      "logs:",
      ...state.logs.slice(-70),
    ].join("\n");
  }

  async function copyDiagnostics() {
    const text = diagnostics();
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`v${VERSION} · Diagnostics copied.`, null);
    } catch (_) {
      console.log(text);
      alert("Clipboard permission failed. Diagnostics were printed in Console.");
    }
  }

  // --------------------------- Isolated UI ----------------------------------

  const host = document.createElement("div");
  host.id = "tg-batch-video-downloader";
  host.style.all = "initial";
  host.style.position = "fixed";
  host.style.inset = "0";
  host.style.zIndex = "2147483647";
  host.style.pointerEvents = "none";
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      :host, * { box-sizing: border-box; }

      button, input, textarea, select {
        font-family: Arial, Helvetica, sans-serif;
      }

      .floating {
        pointer-events: auto;
        position: fixed;
        right: 18px;
        top: 76px;
        padding: 10px 15px;
        border: 1px solid #60a5fa;
        border-radius: 999px;
        background: #2563eb;
        color: #fff;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 8px 28px rgba(0,0,0,.28);
      }

      .overlay {
        pointer-events: auto;
        position: fixed;
        inset: 0;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 20px;
        background: rgba(0,0,0,.66);
      }

      .overlay.open { display: flex; }

      .card {
        width: min(520px, 100%);
        max-height: calc(100vh - 30px);
        overflow: auto;
        padding: 22px;
        border: 1px solid #334155;
        border-radius: 16px;
        background: #111827;
        color: #f8fafc;
        box-shadow: 0 24px 80px rgba(0,0,0,.55);
        font-family: Arial, Helvetica, sans-serif;
      }

      .title {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 9px;
        margin-bottom: 5px;
      }

      .title h2 {
        margin: 0;
        color: #fff;
        font-size: 21px;
      }

      .badge {
        padding: 5px 9px;
        border: 1px solid #38bdf8;
        border-radius: 999px;
        background: #0c4a6e;
        color: #e0f2fe;
        font-size: 11px;
        font-weight: 900;
      }

      .subtitle {
        margin: 0 0 14px;
        color: #93c5fd;
        font-size: 12px;
        line-height: 1.45;
      }

      .ready {
        margin-bottom: 15px;
        padding: 9px 11px;
        border-radius: 8px;
        background: #172033;
        font-size: 12px;
        line-height: 1.4;
      }

      .ready.ok { border: 1px solid #166534; color: #bbf7d0; }
      .ready.bad { border: 1px solid #991b1b; color: #fecaca; }

      .field {
        display: block;
        width: 100%;
        margin-bottom: 14px;
      }

      label {
        display: block;
        margin-bottom: 6px;
        color: #e2e8f0;
        font-size: 13px;
        font-weight: 800;
      }

      input[type="date"], textarea, select {
        display: block;
        width: 100%;
        max-width: 100%;
        min-width: 0;
        min-height: 44px;
        margin: 0;
        padding: 9px 11px;
        border: 1px solid #94a3b8;
        border-radius: 8px;
        outline: none;
        background: #fff;
        color: #0f172a;
        -webkit-text-fill-color: #0f172a;
        font-size: 14px;
        color-scheme: light;
      }

      textarea {
        min-height: 92px;
        resize: vertical;
      }

      input:focus, textarea:focus, select:focus {
        border-color: #60a5fa;
        box-shadow: 0 0 0 3px rgba(96,165,250,.2);
      }

      .help {
        margin-top: 5px;
        color: #94a3b8;
        font-size: 11px;
        line-height: 1.4;
      }

      .folder-box {
        margin-bottom: 14px;
        padding: 12px;
        border: 1px solid #334155;
        border-radius: 10px;
        background: #172033;
      }

      .folder-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }

      .folder-name {
        flex: 1 1 180px;
        min-width: 0;
        color: #bfdbfe;
        font-size: 12px;
        font-weight: 800;
        overflow-wrap: anywhere;
      }

      .folder-btn {
        min-height: 36px;
        padding: 8px 11px;
        border: 1px solid #475569;
        border-radius: 8px;
        background: #1e293b;
        color: #fff;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
      }

      .folder-btn.primary-folder {
        border-color: #0284c7;
        background: #0369a1;
      }

      .notice {
        margin-bottom: 14px;
        padding: 10px 11px;
        border: 1px solid #334155;
        border-radius: 8px;
        background: #1e293b;
        color: #dbeafe;
        font-size: 12px;
        line-height: 1.45;
      }

      .actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 9px;
        margin-top: 18px;
      }

      .btn {
        min-height: 39px;
        padding: 9px 14px;
        border-radius: 8px;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
      }

      .secondary {
        border: 1px solid #475569;
        background: #1e293b;
        color: #f8fafc;
      }

      .primary {
        border: 1px solid #3b82f6;
        background: #2563eb;
        color: #fff;
      }

      .status {
        pointer-events: auto;
        position: fixed;
        right: 16px;
        bottom: 16px;
        display: none;
        width: min(430px, calc(100vw - 32px));
        padding: 13px;
        border: 1px solid #334155;
        border-radius: 12px;
        background: #111827;
        color: #f8fafc;
        box-shadow: 0 10px 40px rgba(0,0,0,.4);
        font-family: Arial, sans-serif;
      }

      .status.show { display: block; }

      .status-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        margin-bottom: 8px;
        font-size: 12px;
        font-weight: 800;
      }

      .status-text {
        white-space: pre-wrap;
        color: #dbeafe;
        font-size: 12px;
        line-height: 1.45;
      }

      .bar {
        height: 7px;
        margin-top: 9px;
        overflow: hidden;
        border-radius: 99px;
        background: #334155;
      }

      .bar > div {
        width: 0;
        height: 100%;
        background: #38bdf8;
      }

      .status-actions {
        display: flex;
        justify-content: flex-end;
        gap: 7px;
        margin-top: 10px;
      }

      .mini {
        padding: 6px 9px;
        border: 1px solid #475569;
        border-radius: 7px;
        background: #1e293b;
        color: #fff;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
    </style>

    <button id="open" class="floating">⬇ Batch videos · v${VERSION}</button>

    <div id="overlay" class="overlay">
      <div class="card">
        <div class="title">
          <h2>Batch Video Downloader</h2>
          <span class="badge">v${VERSION}</span>
        </div>
        <p class="subtitle">${ENGINE}</p>

        <div id="ready" class="ready">Checking Telegram native engine…</div>

        <div class="field">
          <label for="from">From date</label>
          <input id="from" type="date" value="${todayValue()}">
        </div>

        <div class="field">
          <label for="to">To date</label>
          <input id="to" type="date" value="${todayValue()}">
        </div>

        <div class="field">
          <label for="tags">Tags / text phrases</label>
          <textarea id="tags" placeholder="#tag1, #tag2&#10;some phrase"></textarea>
          <div class="help">Comma, semicolon, or new line. Leave empty for ALL videos in the date range.</div>
        </div>

        <div class="field">
          <label for="mode">Matching</label>
          <select id="mode">
            <option value="ANY">Match ANY tag / phrase</option>
            <option value="ALL">Match ALL tags / phrases</option>
          </select>
        </div>

        <div class="folder-box">
          <label>Download destination</label>
          <div class="folder-row">
            <div id="folderName" class="folder-name">Browser Downloads folder</div>
            <button id="chooseFolder" type="button" class="folder-btn primary-folder">Choose folder</button>
            <button id="clearFolder" type="button" class="folder-btn">Use browser Downloads</button>
          </div>
          <div id="folderHelp" class="help" style="margin-top:8px">
            Chrome/Edge: choose a folder once, then matching videos are written directly there.
          </div>
        </div>

        <div class="notice">
          v${VERSION} does not inspect thumbnails or save browser playback blobs.
          It asks Telegram's own message manager for <strong>video messages</strong>,
          validates the returned Document as video, then passes that exact Document
          to Telegram's own download manager.<br><br>
          When a folder is selected, videos up to ${formatBytes(MEM_LIMIT)} are downloaded
          through Telegram's native media downloader and written directly to that folder.
          Larger videos safely fall back to Telegram's normal browser download to avoid
          buffering several GB in this tab.
        </div>

        <div class="actions">
          <button id="close" class="btn secondary">Cancel</button>
          <button id="start" class="btn primary">Start download</button>
        </div>
      </div>
    </div>

    <div id="status" class="status">
      <div class="status-head">
        <span>Telegram Batch Video Downloader · v${VERSION}</span>
      </div>
      <div id="statusText" class="status-text">Idle</div>
      <div class="bar"><div id="progress"></div></div>
      <div class="status-actions">
        <button id="diag" class="mini">Copy diagnostics</button>
        <button id="cancelRun" class="mini">Cancel run</button>
        <button id="hideStatus" class="mini">Hide</button>
      </div>
    </div>
  `;

  const $ = (id) => shadow.getElementById(id);

  function refreshReady() {
    const r = readiness();
    const el = $("ready");

    if (r.ok) {
      el.className = "ready ok";
      el.textContent = `Ready · current chat detected · native video search and downloader available`;
    } else {
      el.className = "ready bad";
      el.textContent = `Not ready: ${r.problems.join("; ")}`;
    }
  }

  function setStatus(text, fraction) {
    $("status").classList.add("show");
    $("statusText").textContent = text;

    if (fraction === null || fraction === undefined) {
      $("progress").style.width = "0%";
    } else {
      $("progress").style.width = `${Math.max(0, Math.min(100, fraction * 100))}%`;
    }
  }

  function updateCancelButton(running) {
    $("cancelRun").disabled = !running;
    $("cancelRun").style.opacity = running ? "1" : ".5";
  }

  function refreshFolderUi() {
    const name = $("folderName");
    const help = $("folderHelp");
    const choose = $("chooseFolder");
    const clear = $("clearFolder");

    if (!folderPickerSupported()) {
      name.textContent = "Browser Downloads folder";
      help.textContent = "This browser does not support direct folder selection. Use Chrome or Edge for this feature.";
      choose.disabled = true;
      choose.style.opacity = ".5";
      clear.style.display = "none";
      return;
    }

    choose.disabled = false;
    choose.style.opacity = "1";
    clear.style.display = "";

    if (state.folderHandle) {
      name.textContent = `Selected: ${state.folderHandle.name || "folder"}`;
      help.textContent =
        `Videos up to ${formatBytes(MEM_LIMIT)} will be written directly here. ` +
        `Very large videos use browser Downloads for memory safety.`;
    } else {
      name.textContent = "Browser Downloads folder";
      help.textContent = "Click Choose folder to save matching videos to a specific directory.";
    }
  }

  $("chooseFolder").addEventListener("click", async () => {
    try {
      await chooseFolder();
    } catch (error) {
      if (error?.name !== "AbortError") {
        log("Folder picker error", error);
        alert(error?.message || String(error));
      }
    }
  });

  $("clearFolder").addEventListener("click", clearFolder);

  $("open").addEventListener("click", () => {
    refreshReady();
    refreshFolderUi();
    $("overlay").classList.add("open");
  });

  $("close").addEventListener("click", () => $("overlay").classList.remove("open"));

  $("overlay").addEventListener("click", (event) => {
    if (event.target === $("overlay")) $("overlay").classList.remove("open");
  });

  $("start").addEventListener("click", async () => {
    const from = parseDate($("from").value, false);
    const to = parseDate($("to").value, true);
    const tags = parseTags($("tags").value);
    const mode = $("mode").value;

    if (!from || !to) {
      alert("Choose both From and To dates.");
      return;
    }

    if (from > to) {
      alert("From date must be before or equal to To date.");
      return;
    }

    const r = readiness();
    if (!r.ok) {
      refreshReady();
      alert(`Telegram native engine is not ready:\n${r.problems.join("\n")}`);
      return;
    }

    $("overlay").classList.remove("open");
    await run({ from, to, tags, mode, folderHandle: state.folderHandle });
  });

  $("diag").addEventListener("click", copyDiagnostics);
  $("cancelRun").addEventListener("click", cancelRun);
  $("hideStatus").addEventListener("click", () => $("status").classList.remove("show"));

  updateCancelButton(false);
  refreshFolderUi();
  setInterval(refreshReady, 2000);

  PAGE.TelegramBatchVideoDownloader = {
    version: VERSION,
    engine: ENGINE,
    readiness,
    diagnostics,
    cancel: cancelRun,
    chooseFolder,
    clearFolder,
    state,
  };

  log("Loaded", VERSION, ENGINE);
})();
