// ==UserScript==
// @name         YouTube Playlist Offline Exporter
// @namespace    https://github.com/REMOLP/yt-offline-playlist-exporter
// @supportURL   https://github.com/REMOLP/yt-offline-playlist-exporter/issues
// @version      1.2.0
// @description  YouTube any playlist exporter with smart random and original UI. Keep the bloat away 😎
// @author       REMOLP
// @license      MIT
// @match        https://www.youtube.com/*
// @grant        none
// ==/UserScript==

(function () {
    "use strict";

    const MAX_DURATION_SECONDS = 0;
    // Taken from @version above; the fallback is for running without a userscript manager.
    const VERSION = typeof GM_info !== "undefined" ? GM_info.script.version : "1.2.0";

    const btn = document.createElement("button");
    btn.innerText = "⬇ Export Offline HTML";

    Object.assign(btn.style, {
        position: "fixed",
        bottom: "20px",
        right: "20px",
        zIndex: "99999",
        padding: "12px 16px",
        borderRadius: "12px",
        border: "none",
        cursor: "pointer",
        background: "#222",
        color: "#fff",
        fontSize: "14px",
        boxShadow: "0 0 12px rgba(0,0,0,0.4)"
    });

    btn.onmouseenter = () => btn.style.background = "#444";
    btn.onmouseleave = () => btn.style.background = "#222";

    const controls = document.createElement("div");
    Object.assign(controls.style, {
        position: "fixed", bottom: "20px", right: "20px", zIndex: "99999"
    });
    Object.assign(btn.style, { position: "static" });
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "×";
    closeBtn.title = "Ukryj eksporter do odświeżenia strony";
    closeBtn.setAttribute("aria-label", closeBtn.title);
    Object.assign(closeBtn.style, {
        marginLeft: "6px", padding: "8px 12px", borderRadius: "50%",
        border: "1px solid #666", background: "#222", color: "#fff",
        fontSize: "20px", cursor: "pointer"
    });
    closeBtn.onclick = () => {
        controls.remove();
        document.removeEventListener("yt-navigate-finish", syncButton);
    };
    controls.append(btn, closeBtn);
    document.body.appendChild(controls);

    // YouTube navigates without reloading the document.
    function syncButton() {
        controls.hidden = location.pathname !== "/playlist";
    }
    document.addEventListener("yt-navigate-finish", syncButton);
    syncButton();

    function durationFrom(text) {
        const value = String(text || "").replace(/[\u200e\u200f\u202a-\u202e]/g, "");
        const match = value.match(/(?:^|[^\d:])(\d{1,3}:\d{2}(?::\d{2})?)(?![\d:])/);
        if (match) {
            const parts = match[1].split(":").map(Number);
            if (parts.slice(1).every(n => n < 60)) return match[1];
        }
        // Only call this with duration badges/labels, never a video title.
        const units = [
            [/(\d+)\s*(?:hours?|godzin\w*|godz\.?)(?=\s|[,.;]|$)/iu, 3600],
            [/(\d+)\s*(?:minutes?|minut\w*|min\.?)(?=\s|[,.;]|$)/iu, 60],
            [/(\d+)\s*(?:seconds?|sekund\w*|sek\.?)(?=\s|[,.;]|$)/iu, 1]
        ];
        let seconds = 0, found = false;
        for (const [pattern, multiplier] of units) {
            const unit = value.match(pattern);
            if (unit) { seconds += Number(unit[1]) * multiplier; found = true; }
        }
        return found ? formatDuration(seconds) : null;
    }

    function formatDuration(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0) return null;
        seconds = Math.floor(seconds);
        const h = Math.floor(seconds / 3600);
        const m = Math.floor(seconds % 3600 / 60);
        const sec = String(seconds % 60).padStart(2, "0");
        return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
    }

    function parseDuration(text) {
        const time = durationFrom(text);
        return time ? time.split(":").reduce((sum, n) => sum * 60 + Number(n), 0) : null;
    }

    function channelURL(href) {
        if (!href) return null;
        try {
            const url = new URL(href, location.href);
            if (url.origin !== "https://www.youtube.com" ||
                !/^\/(?:@[^/]+|(?:channel|user|c)\/[^/]+)\/?$/.test(url.pathname)) return null;
            return url.origin + url.pathname;
        } catch { return null; }
    }

    function readMetadata(row, videoId) {
        let duration = null, author = null, authorUrl = null;
        const nodes = row?.querySelectorAll(
            'ytd-thumbnail-overlay-time-status-renderer, yt-thumbnail-overlay-badge-view-model, ' +
            'yt-thumbnail-badge-view-model, yt-badge-view-model, .yt-badge-shape__text, ' +
            '[class*="badge-shape"]') || [];
        for (const node of nodes) {
            const labels = [node.textContent, node.getAttribute("aria-label"),
                ...Array.from(node.querySelectorAll("[aria-label]"), el => el.getAttribute("aria-label"))];
            duration = labels.map(durationFrom).find(Boolean) || null;
            if (duration) break;
        }
        for (const anchor of row?.querySelectorAll('a[href]') || []) {
            const url = channelURL(anchor.getAttribute("href"));
            const name = (anchor.textContent || anchor.getAttribute("title") || "").trim();
            if (url && name) { author = name; authorUrl = url; break; }
        }
        if (!author) {
            author = row?.querySelector('ytd-channel-name #text, #channel-name #text, #byline')
                ?.textContent?.trim() || null;
        }
        // Older renderers may expose metadata even when their visible badge is absent.
        const raw = row?.data || row?.__data?.data;
        const data = raw?.playlistVideoRenderer || raw;
        if (data?.videoId === videoId) {
            const text = value => value?.simpleText || value?.runs?.map(run => run.text).join("") || "";
            if (!duration) duration = durationFrom(text(data.lengthText));
            if (!duration && /^\d+$/.test(String(data.lengthSeconds ?? ""))) {
                duration = formatDuration(Number(data.lengthSeconds));
            }
            if (!author) {
                const byline = data.shortBylineText || data.longBylineText || data.ownerText;
                author = text(byline).trim() || null;
                const endpoint = byline?.runs?.[0]?.navigationEndpoint;
                const browse = endpoint?.browseEndpoint;
                authorUrl = channelURL(browse?.canonicalBaseUrl ||
                    endpoint?.commandMetadata?.webCommandMetadata?.url ||
                    (browse?.browseId?.startsWith("UC") ? `/channel/${browse.browseId}` : null));
            }
        }
        return { duration, durationSeconds: parseDuration(duration), author, authorUrl };
    }

    function escapeHTML(text) {
        return String(text).replace(/[&<>"']/g, char => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
        })[char]);
    }

    function videoLink(anchor) {
        try {
            const url = new URL(anchor.getAttribute("href"), location.href);
            if (url.origin !== location.origin) return null;
            const id = url.pathname === "/watch" ? url.searchParams.get("v")
                : url.pathname.match(/^\/shorts\/([\w-]{11})(?:\/|$)/)?.[1];
            return /^[\w-]{11}$/.test(id || "") ? { id, url } : null;
        } catch { return null; }
    }

    function collectPlaylist() {
        const playlistId = new URL(location.href).searchParams.get("list");
        const page = document.querySelector('ytd-browse[page-subtype="playlist"]:not([hidden])')
            || document.querySelector('ytd-browse:not([hidden])') || document;
        const list = page.querySelector("ytd-playlist-video-list-renderer");
        const scope = list || page;
        const rowSelector = "ytd-playlist-video-renderer, yt-lockup-view-model, " +
            "yt-lockup-view-model-v2, ytd-rich-item-renderer";
        const rows = new Map();
        const results = [];
        let skipped = 0;
        for (const anchor of scope.querySelectorAll('a[href*="/watch?"], a[href*="/shorts/"]')) {
            if (anchor.closest('[hidden], [aria-hidden="true"], ytd-reel-shelf-renderer')) continue;
            const link = videoLink(anchor);
            if (!link) continue;
            const row = anchor.closest(rowSelector);
            const classic = row?.matches("ytd-playlist-video-renderer");
            // Outside the dedicated list, require playlist membership and position.
            // This excludes recommendations, the playlist header and Play All.
            if (!list && !classic && !(playlistId &&
                link.url.searchParams.get("list") === playlistId &&
                /^\d+$/.test(link.url.searchParams.get("index") || ""))) continue;
            const index = link.url.searchParams.get("index");
            const key = row || `${index || ""}:${link.id}`;
            if (!rows.has(key)) rows.set(key, { row, links: [] });
            rows.get(key).links.push({ anchor, ...link });
        }
        for (const { row, links } of rows.values()) {
            const chosen = links.find(({ anchor }) => anchor.matches(
                '#video-title, h3 a, a.yt-lockup-metadata-view-model__title, ' +
                'a.yt-lockup-metadata-view-model-wiz__title'))
                || links.find(({ anchor }) => anchor.textContent.trim()) || links[0];
            const titleNode = row?.querySelector('#video-title, h3, [role="heading"]');
            const title = (titleNode?.textContent || chosen.anchor.getAttribute("title") ||
                chosen.anchor.textContent || chosen.anchor.getAttribute("aria-label") || "").trim();
            if (!title) { skipped++; continue; }
            const metadata = readMetadata(row, chosen.id);
            if (MAX_DURATION_SECONDS > 0 && metadata.durationSeconds !== null &&
                metadata.durationSeconds > MAX_DURATION_SECONDS) continue;
            results.push({ title, cleanUrl: `https://www.youtube.com/watch?v=${chosen.id}`,
                thumbnail: `https://i.ytimg.com/vi/${chosen.id}/hqdefault.jpg`, ...metadata });
        }
        console.info("[YT Offline Exporter]", {
            version: VERSION, dedicatedList: Boolean(list),
            classicRows: scope.querySelectorAll("ytd-playlist-video-renderer").length,
            modernRows: scope.querySelectorAll("yt-lockup-view-model, yt-lockup-view-model-v2").length,
            candidates: rows.size, exported: results.length, skipped,
            missingDuration: results.filter(v => v.durationSeconds === null).length,
            missingAuthor: results.filter(v => !v.author).length
        });
        return results;
    }

    function playlistTitle() {
        const page = document.querySelector('ytd-browse[page-subtype="playlist"]:not([hidden])');
        // YouTube has two header layouts; hidden leftovers have no client rects.
        for (const selector of ["yt-page-header-renderer h1", "ytd-playlist-header-renderer #title",
            "ytd-playlist-header-renderer h1", "ytd-playlist-header-renderer yt-dynamic-sizing-formatted-string"]) {
            for (const node of page?.querySelectorAll(selector) || []) {
                const text = node.textContent.replace(/\s+/g, " ").trim();
                if (text && node.getClientRects().length) return text;
            }
        }
        // Fallback: the tab title, without the notification counter and site name.
        const tab = document.title.replace(/^\(\d+\+?\)\s*/, "").replace(/\s*-\s*YouTube$/, "").trim();
        return tab && tab !== "YouTube" ? tab : "Offline Playlist Export";
    }

    function slugify(text) {
        const slug = text.toLowerCase()
            .replace(/ł/g, "l")
            .normalize("NFKD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
            .normalize("NFC")
            .replace(/[^\p{L}\p{N}]+/gu, "-")
            .replace(/^-+|-+$/g, "");
        return Array.from(slug).slice(0, 80).join("").replace(/-+$/, "") || "playlist";
    }

    async function exportPlaylist() {
        const results = collectPlaylist();
        if (!results.length) {
            alert("Nie znaleziono filmów do eksportu. Otwórz playlistę i poczekaj na jej załadowanie. " +
                "Jeśli filmy są widoczne, sprawdź wpis [YT Offline Exporter] w konsoli (F12). " +
                "Brak wyników nie oznacza, że trzeba przewinąć stronę.");
            return;
        }

        const title = playlistTitle();
        const fileName = slugify(title);

        const htmlContent = `
<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="UTF-8">
<title>${escapeHTML(title)}</title>
<style>
body {
    font-family: sans-serif;
    background: #111;
    color: #eee;
    padding: 20px;
    counter-reset: playlist-position;
}
h1 {
    display: flex;
    align-items: baseline;
    gap: 8px;
}
.version {
    margin-left: auto;
    margin-right: -12px;
    flex-shrink: 0;
    color: #2fbf63;
    font-size: 16px;
}
.top-panel {
    background: #1a1a1a;
    padding: 15px;
    border-radius: 12px;
    margin-bottom: 20px;
}
textarea {
    width: 100%;
    height: 100px;
    background: #000;
    color: #0f0;
    border: none;
    padding: 10px;
    border-radius: 8px;
}
.item {
    display: flex;
    gap: 15px;
    padding: 10px;
    margin-bottom: 10px;
    border-radius: 12px;
    background: #1c1c1c;
    align-items: center;
    counter-increment: playlist-position;
}
.item::after {
    content: "#" counter(playlist-position);
    margin-left: auto;
    padding-left: 16px;
    flex-shrink: 0;
    color: #999;
    font-size: 18px;
    font-weight: bold;
    font-variant-numeric: tabular-nums;
}
.metadata { color: #aaa; font-size: 14px; margin-top: 8px; }
.metadata a { font-size: inherit; }
img {
    width: 120px;
    border-radius: 8px;
}
a {
    color: #4fc3ff;
    font-size: 18px;
    text-decoration: none;
}
button {
    margin-left: 10px;
    padding: 6px 10px;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    background: #333;
    color: #eee;
}
button:hover {
    background: #555;
}

input {
    background: #222;
    color: #eee;
    border: 1px solid #444;
    border-radius: 8px;
    padding: 5px 8px;
    margin-left: 5px;
    outline: none;
    transition: 0.2s;
}

input:hover {
    border-color: #666;
}

input:focus {
    border-color: #4fc3ff;
    box-shadow: 0 0 5px rgba(79,195,255,0.5);
}

input[type="checkbox"] {
    accent-color: #4fc3ff;
    transform: scale(1.1);
    cursor: pointer;
}

.item.drawn-hidden {
    height: 0;
    overflow: hidden;
    visibility: hidden;
    padding-top: 0;
    padding-bottom: 0;
    margin: 0;
}
</style>
</head>
<body>

<h1>🎶 ${escapeHTML(title)} <span class="version">v${escapeHTML(VERSION)}</span></h1>
<p>Saved: ${results.length} videos</p>

<div class="top-panel">
    <h3>🎲 Smart Random</h3>

    Count: <input id="count" type="number" value="5" style="width:60px">
    Max sec: <input id="maxDur" type="number" value="0" style="width:80px">
    <label><input type="checkbox" id="weighted"> Prefer short</label>

    <br><br>

    <button onclick="generate()">Generate</button>
    <button onclick="copyMPV()">📋 mpv</button>
    <button onclick="copyMusic()">🎧 music</button>
    <button onclick="resetUsed()">Reset</button>

    <p id="stats"></p>
    <textarea id="output"></textarea>

    <br><br>

Min sec: <input id="minDur" type="number" value="0" style="width:80px">

Index range: <input id="range" type="text" placeholder="e.g. 1-50" style="width:100px">

<label>
    <input type="checkbox" id="lastPercentToggle">
    Last %
</label>
<input id="lastPercent" type="number" value="33" style="width:60px">

<br><br>

<button onclick="exportMPVAll()">📦 All → mpv</button>
<button onclick="exportM3U()">📦 Export .m3u</button>

<br><br>

<button onclick="copyOutput()">📋 Copy result</button>
<button onclick="playOnYouTube()">▶ Play on YouTube</button>
<button onclick="undoGenerate()">↩ Undo draw</button>
<button id="hideDrawnBtn" onclick="toggleDrawn()" aria-pressed="false">🙈 Hide drawn</button>
<button onclick="playOnYouTube(true)">🧘 Zen play</button>
<button onclick="exportSelectedM3U()">💾 Selected → .m3u</button>
<p id="qolStatus" role="status"></p>
</div>

<hr>

<script>
const ALL = ${JSON.stringify(results).replace(/</g, "\\u003c")};
let USED = new Set();
let HISTORY = [];
let hideDrawn = false;

function toSec(t){
 if(!t) return 0;
 let p=t.split(":").map(Number);
 return p.length===3?p[0]*3600+p[1]*60+p[2]:p[0]*60+p[1];
}

function weightedPick(arr){
 let weights = arr.map(v=>{
   let d = v.durationSeconds ?? 1;
   return 1/(d+1);
 });

 let sum = weights.reduce((a,b)=>a+b,0);
 let r = Math.random()*sum;

 for(let i=0;i<arr.length;i++){
   if((r-=weights[i])<=0) return arr[i];
 }
 return arr[0];
}

function generate(){
 let count = +document.getElementById("count").value || 5;
 let maxDur = +document.getElementById("maxDur").value || 0;
 let weighted = document.getElementById("weighted").checked;

let pool = applyAdvancedFilters(ALL).filter(v=>{
   if(USED.has(v.cleanUrl)) return false;
   return true;
});

 let selected = [];

 while(selected.length < count && pool.length){
   let pick = weighted ? weightedPick(pool) : pool[Math.floor(Math.random()*pool.length)];
   selected.push(pick);
   USED.add(pick.cleanUrl);
   pool = pool.filter(v=>v.cleanUrl !== pick.cleanUrl);
 }

 document.getElementById("output").value =
   selected.map(v=>v.cleanUrl).join("\\n");

 if(selected.length) HISTORY.push(selected.map(v=>v.cleanUrl));
 refreshDrawn();

 document.getElementById("stats").innerText =
   "Remaining: " + (ALL.length - USED.size);
}

function copyMPV(){
 let links = document.getElementById("output").value.split("\\n").filter(Boolean);
 navigator.clipboard.writeText("mpv " + links.join(" "));
}

function copyMusic(){
 let links = document.getElementById("output").value.split("\\n").filter(Boolean);
 navigator.clipboard.writeText("mpv --no-video --volume=68 " + links.join(" "));
}

function resetUsed(){
 USED.clear();
 HISTORY = [];
 refreshDrawn();
 document.getElementById("stats").innerText = "History reset";
}

function copyText(text) {
    navigator.clipboard.writeText(text);
}

function applyAdvancedFilters(list){
    let minDur = +document.getElementById("minDur").value || 0;
    let maxDur = +document.getElementById("maxDur").value || 0;
    let range = document.getElementById("range").value.trim();
    let lastToggle = document.getElementById("lastPercentToggle").checked;
    let lastPercent = +document.getElementById("lastPercent").value || 0;

    let filtered = [...list];

    // Index range filter
    if(range.match(/^\\d+-\\d+$/)){
        let [start, end] = range.split("-").map(n=>parseInt(n)-1);
        filtered = filtered.slice(start, end+1);
    }

    // Last % filter
    if(lastToggle && lastPercent > 0){
        let startIndex = Math.floor(filtered.length * (1 - lastPercent/100));
        filtered = filtered.slice(startIndex);
    }

    // Duration filters
    filtered = filtered.filter(v=>{
        let d = v.durationSeconds;
        if(d === null) return minDur <= 0 && maxDur <= 0;
        if(minDur > 0 && d < minDur) return false;
        if(maxDur > 0 && d > maxDur) return false;
        return true;
    });

    return filtered;
}

function exportMPVAll(){
    let list = applyAdvancedFilters(ALL);
    let cmd = "mpv " + list.map(v=>v.cleanUrl).join(" ");
    navigator.clipboard.writeText(cmd);
}

function exportM3U(list = applyAdvancedFilters(ALL), suffix = ""){

    let content = "#EXTM3U\\n" +
        list.map(v=>"#EXTINF:" + (v.durationSeconds ?? -1) + "," +
            (v.author ? v.author + " - " : "") .replace(/[\\r\\n]+/g, " ") +
            v.title.replace(/[\\r\\n]+/g, " ") + "\\n" + v.cleanUrl).join("\\n");

    let blob = new Blob([content], {type: "audio/x-mpegurl"});
    let a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "${fileName}" + suffix + ".m3u";
    a.click();
}

function say(message){
    document.getElementById("qolStatus").innerText = message;
}

function outputLinks(){
    return document.getElementById("output").value.split("\\n").map(l=>l.trim()).filter(Boolean);
}

function exportSelectedM3U(){
    let list = outputLinks().map(url=>ALL.find(v=>v.cleanUrl === url)).filter(Boolean);
    if(!list.length) return say("Nothing to export. Click Generate first.");
    exportM3U(list, "-selected");
    say("Exported to .m3u: " + list.length);
}

function copyOutput(){
    let links = outputLinks();
    if(!links.length) return say("Nothing to copy. Click Generate first.");
    navigator.clipboard.writeText(links.join("\\n"))
        .then(()=>say("Copied links: " + links.length))
        .catch(()=>say("Copy failed. Select the text and press Ctrl+C."));
}

function playOnYouTube(zen){
    let ids = outputLinks()
        .map(l=>(l.match(/[?&]v=([\\w-]{11})/) || [])[1])
        .filter(Boolean);
    if(!ids.length) return say("Nothing to play. Click Generate first.");
    window.open("https://www.youtube.com/watch_videos?video_ids=" + ids.slice(0,50).join(",") + (zen ? "#yt-zen" : ""), "_blank", "noopener");
    say(ids.length > 50 ? "Opened the first 50 of " + ids.length : "Opened videos: " + ids.length);
}

function undoGenerate(){
    let last = HISTORY.pop();
    if(!last) return say("Nothing to undo.");
    last.forEach(url=>USED.delete(url));
    document.getElementById("output").value = (HISTORY[HISTORY.length-1] || []).join("\\n");
    document.getElementById("stats").innerText = "Remaining: " + (ALL.length - USED.size);
    refreshDrawn();
    say("Returned to the pool: " + last.length);
}

function toggleDrawn(){
    hideDrawn = !hideDrawn;
    let button = document.getElementById("hideDrawnBtn");
    button.innerText = hideDrawn ? "👁 Show drawn" : "🙈 Hide drawn";
    button.setAttribute("aria-pressed", hideDrawn);
    refreshDrawn();
}

function refreshDrawn(){
    document.querySelectorAll(".item").forEach((item,i)=>{
        item.classList.toggle("drawn-hidden", hideDrawn && USED.has(ALL[i].cleanUrl));
    });
}
</script>

${results.map(r => `
<div class="item">
    <img src="${r.thumbnail}">
    <div>
        <a href="${r.cleanUrl}" target="_blank">${escapeHTML(r.title)}</a>

        <button onclick="copyText('${r.cleanUrl}')">
            📋 Copy
        </button>

        <button onclick="copyText('mpv --vid=no --volume=68 ${r.cleanUrl}')">
            🎧 mpv
        </button>
        <div class="metadata">
            ⏱ ${escapeHTML(r.duration || "Brak danych o długości")} ·
            Kanał: ${r.authorUrl && r.author
                ? `<a href="${escapeHTML(r.authorUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(r.author)}</a>`
                : escapeHTML(r.author || "Brak danych")}
        </div>
    </div>
</div>
`).join("")}

</body>
</html>
        `;

        const blob = new Blob([htmlContent], { type: "text/html" });
        const link = document.createElement("a");

        link.href = URL.createObjectURL(blob);
        link.download = `${fileName}.html`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }

    btn.onclick = exportPlaylist;

})();

// Zen mode: only the video, its title and the playlist.
(function () {
    "use strict";

    const KEY = "yto-zen";
    // YouTube may rewrite the address, so also check the URL the page was loaded with.
    const loadedURL = performance.getEntriesByType("navigation")[0]?.name || "";
    if (location.hash !== "#yt-zen" && !loadedURL.endsWith("#yt-zen") && !sessionStorage.getItem(KEY)) return;
    sessionStorage.setItem(KEY, "1"); // this tab only, survives reloads

    const style = document.createElement("style");
    style.textContent = `
        html.yto-zen #masthead-container,
        html.yto-zen ytd-watch-flexy #secondary-inner > :not(#playlist),
        html.yto-zen ytd-watch-flexy #below > :not(ytd-watch-metadata):not(#playlist),
        html.yto-zen ytd-watch-metadata > :not(#above-the-fold),
        html.yto-zen ytd-watch-metadata #above-the-fold > :not(#title),
        html.yto-zen .ytp-ce-element { display: none !important; }
        html.yto-zen #page-manager { margin-top: 0 !important; }
    `;

    const exit = document.createElement("button");
    exit.type = "button";
    exit.textContent = "Exit zen";
    exit.style.cssText = "position:fixed;bottom:12px;left:12px;z-index:99999;padding:6px 10px;" +
        "border:none;border-radius:8px;background:#222;color:#fff;opacity:.5;cursor:pointer";

    function sync() {
        const active = location.pathname === "/watch";
        document.documentElement.classList.toggle("yto-zen", active);
        exit.hidden = !active;
        window.dispatchEvent(new Event("resize")); // lets the player recalculate its size
    }

    exit.onclick = () => {
        sessionStorage.removeItem(KEY);
        document.documentElement.classList.remove("yto-zen");
        document.removeEventListener("yt-navigate-finish", sync);
        style.remove();
        exit.remove();
        window.dispatchEvent(new Event("resize"));
    };

    document.head.appendChild(style);
    document.body.appendChild(exit);
    document.addEventListener("yt-navigate-finish", sync);
    sync();
})();
