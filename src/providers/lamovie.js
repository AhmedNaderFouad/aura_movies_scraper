/**
 * @file LaMovie provider module.
 * @module providers/lamovie
 * Exports: { getStreams } (wrapped by Nuvio metadata/IMDb helpers)
 */

// ============================================
// Constants
// ============================================

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const UA2 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const UA3 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const UA4 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const UA5 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const UA6 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

const TMDB_API_KEY = (typeof require === "function" ? require("../utils/tmdbKey").getTmdbApiKey() : "");
const HEADERS = { "User-Agent": UA6, "Accept": "application/json" };
const BASE_URL = "https://lamovie.org";
const ANIME_COUNTRIES = ["JP", "CN", "KR"];
const GENRE_ANIMATION = 16;

const TIER_MAPS = {
  vimeos: { h: "720p", n: "480p" },
  goodstream: { x: "1080p", h: "720p", n: "480p", l: "360p" },
  vidhide: { n: "720p", l: "480p" },
  streamwish: { x: "1080p", h: "1080p", n: "720p", l: "480p" },
  voe: { n: "720p", l: "360p" }
};

const TIER_PRIORITY = ["x", "o", "h", "n", "l"];

const DOMAIN_MAP = {
  "hglink.to": "vibuxer.com"
};

const HTML_HEADERS = {
  "User-Agent": UA6,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "es-MX,es;q=0.9",
  "Connection": "keep-alive",
  "Upgrade-Insecure-Requests": "1"
};

const IGNORED_HOSTS = [];

// ============================================
// Utility Helpers
// ============================================

function normLang(lang, fallback) {
  const s = String(lang || "").toLowerCase().trim();
  if (!s || s === "unknown" || s === "und") return fallback || "en";
  if (s === "fre" || s === "fra" || s === "french" || s === "vf" || s === "vff" || s === "vfq") return "fr";
  if (s === "eng" || s === "english" || s === "vo") return "en";
  if (s === "spa" || s === "spanish" || s === "es" || s === "latino") return "es";
  if (s === "ger" || s === "deu" || s === "german" || s === "de") return "de";
  if (s === "ita" || s === "italian" || s === "it") return "it";
  if (s === "por" || s === "portuguese" || s === "pt") return "pt";
  if (s === "rus" || s === "russian" || s === "ru") return "ru";
  if (s === "ara" || s === "arabic" || s === "ar") return "ar";
  if (s === "hin" || s === "hindi" || s === "hi") return "hi";
  if (s === "tam" || s === "tamil" || s === "ta") return "ta";
  if (s === "tel" || s === "telugu" || s === "te") return "te";
  if (s === "jpn" || s === "japanese" || s === "ja") return "ja";
  if (s === "kor" || s === "korean" || s === "ko") return "ko";
  if (s === "chi" || s === "zho" || s === "chinese" || s === "zh") return "zh";
  if (s === "tur" || s === "turkish" || s === "tr") return "tr";
  if (s === "pol" || s === "polish" || s === "pl") return "pl";
  if (s === "dut" || s === "nld" || s === "dutch" || s === "nl") return "nl";
  if (s === "ukr" || s === "ukrainian" || s === "uk") return "uk";
  return s.length >= 2 ? s.slice(0, 2) : (fallback || "en");
}

function buildDubLabel(langCode, rawLabel) {
  const lc = String(langCode || "en").toUpperCase();
  const raw = String(rawLabel || "").trim();
  if (!raw) {
    if (lc === "FR") return "VF (FR)";
    return "Original (" + lc + ")";
  }
  if (lc === "FR") {
    if (/^\(VF\)/i.test(raw) || /^VF\b/i.test(raw)) return raw;
    return "VF (" + lc + ")";
  }
  if (raw.toUpperCase().indexOf(lc) === -1) return raw + " (" + lc + ")";
  return raw;
}

function qualityRank(quality) {
  const q = String(quality || "").toLowerCase();
  if (/8k|4320/.test(q)) return 5;
  if (/4k|2160/.test(q)) return 4;
  if (/1080|fhd/.test(q)) return 3;
  if (/720|hd/.test(q)) return 2;
  if (/480|sd/.test(q)) return 1;
  if (/360/.test(q)) return 0.5;
  return 0;
}

function sortStreamsByQuality(streams) {
  return streams.sort((a, b) => {
    const diff = qualityRank(b.quality) - qualityRank(a.quality);
    if (diff !== 0) return diff;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

function resolveUrl(uri, base) {
  if (!uri) return "";
  if (/^https?:\/\//i.test(uri)) return uri;
  try {
    return new URL(uri, base).href;
  } catch (e) {
    return uri;
  }
}

// ============================================
// HLS Master Playlist Parser (Variants + Audio Tracks)
// ============================================

function parseM3u8(text, baseUrl) {
  const variants = [];
  const audioTracks = [];
  const lines = String(text || "").split(/\r?\n/);
  let pending = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.indexOf("#EXT-X-STREAM-INF:") === 0) {
      pending = line;
      continue;
    }

    if (line.indexOf("#EXT-X-MEDIA:TYPE=AUDIO,") === 0) {
      const attrs = line.slice("#EXT-X-MEDIA:TYPE=AUDIO,".length);
      const uriMatch = /URI="([^"]+)"/.exec(attrs);
      if (uriMatch) {
        const nameMatch = /NAME="([^"]+)"/.exec(attrs);
        const langMatch = /LANGUAGE="([^"]+)"/.exec(attrs);
        const defMatch = /DEFAULT=(YES|NO)/.exec(attrs);
        const lang = langMatch ? normLang(langMatch[1]) : "unknown";
        audioTracks.push({
          url: resolveUrl(uriMatch[1], baseUrl),
          lang: lang,
          label: nameMatch ? nameMatch[1] : (lang !== "unknown" ? lang.toUpperCase() : "Audio"),
          id: "lamovie-audio-" + audioTracks.length,
          default: !!(defMatch && defMatch[1] === "YES")
        });
      }
      continue;
    }

    if (pending && line.charAt(0) !== "#") {
      const resMatch = /RESOLUTION=\d+x(\d+)/i.exec(pending);
      const bwMatch = /BANDWIDTH=(\d+)/i.exec(pending);
      const height = resMatch ? parseInt(resMatch[1], 10) : 0;
      const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0;
      const quality = height
        ? (height >= 2160 ? "4K" : height >= 1080 ? "1080p" : height >= 720 ? "720p" : height >= 480 ? "480p" : height + "p")
        : inferQuality(line);
      variants.push({
        url: resolveUrl(line, baseUrl),
        height: height,
        bandwidth: bandwidth,
        quality: quality
      });
      pending = null;
    }
  }

  variants.sort((a, b) => {
    return (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0);
  });

  return { variants: variants, audioTracks: audioTracks };
}

// ============================================
// Quality Detection Helpers
// ============================================

function getCdnTierMap(url) {
  if (url.includes("vimeos")) return TIER_MAPS.vimeos;
  if (url.includes("goodstream")) return TIER_MAPS.goodstream;
  if (url.includes("cloudwindow-route")) return TIER_MAPS.voe;
  if (url.includes("minochinos") || url.includes("vidhide") || url.includes("dintezuvio") || url.includes("dramiyos")) return TIER_MAPS.vidhide;
  if (url.includes("premilkyway") || url.includes("hlswish") || url.includes("vibuxer") || url.includes("streamwish")) return TIER_MAPS.streamwish;
  return null;
}

function inferQuality(url) {
  if (!url) return "Unknown";
  const tierMap = getCdnTierMap(url);
  if (tierMap) {
    const tierMatch = url.match(/_,([a-z,]+),\.urlset/);
    if (tierMatch) {
      const tiers = tierMatch[1].split(",").filter(Boolean);
      for (const t of TIER_PRIORITY) {
        if (tiers.includes(t) && tierMap[t]) return tierMap[t];
      }
    }
  }
  const numMatch = url.match(/[_\-\/](\d{3,4})p/);
  if (numMatch) return numMatch[1] + "p";
  if (/2160|4k|uhd/i.test(url)) return "4K";
  if (/1080/i.test(url)) return "1080p";
  if (/720/i.test(url)) return "720p";
  if (/480/i.test(url)) return "480p";
  if (/360/i.test(url)) return "360p";
  return "Unknown";
}

function normalizeResolution(width, height) {
  if (width >= 3840 || height >= 2160) return "4K";
  if (width >= 1920 || height >= 1080) return "1080p";
  if (width >= 1280 || height >= 720) return "720p";
  if (width >= 854 || height >= 480) return "480p";
  return "360p";
}

async function detectQuality(m3u8Url, headers = {}) {
  try {
    const res = await fetch(m3u8Url, {
      headers: Object.assign({ "User-Agent": UA }, headers),
      redirect: "follow"
    });
    const data = await res.text();
    if (!data.includes("#EXT-X-STREAM-INF")) {
      const match = m3u8Url.match(/[_-](\d{3,4})p/);
      return match ? `${match[1]}p` : "Unknown";
    }
    let bestWidth = 0;
    let bestHeight = 0;
    for (const line of data.split("\n")) {
      const m = line.match(/RESOLUTION=(\d+)x(\d+)/);
      if (m) {
        const h = parseInt(m[2], 10);
        if (h > bestHeight) {
          bestHeight = h;
          bestWidth = parseInt(m[1], 10);
        }
      }
    }
    return bestHeight > 0 ? normalizeResolution(bestWidth, bestHeight) : "Unknown";
  } catch (e) {
    return "Unknown";
  }
}

async function smartQuality(url, headers = {}) {
  const inferred = inferQuality(url);
  if (inferred !== "Unknown") return inferred;
  return await detectQuality(url, headers);
}

// ============================================
// Resolvers
// ============================================

// GoodStream Resolver
async function resolveGoodStream(embedUrl) {
  try {
    console.log(`[GoodStream] Resolving: ${embedUrl}`);
    const response = await fetch(embedUrl, {
      headers: {
        "User-Agent": UA2,
        "Referer": "https://goodstream.one",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      },
      redirect: "follow"
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const html = await response.text();
    const match = html.match(/file:\s*"([^"]+)"/);
    if (!match) {
      console.log("[GoodStream] Pattern file:\"...\" not found");
      return null;
    }
    const videoUrl = match[1];
    const refererHeaders = { "Referer": embedUrl, "Origin": "https://goodstream.one", "User-Agent": UA2 };
    const quality = inferQuality(videoUrl);
    console.log(`[GoodStream] URL found (${quality}): ${videoUrl.substring(0, 80)}...`);
    return { url: videoUrl, quality, headers: refererHeaders };
  } catch (err) {
    console.log(`[GoodStream] Error: ${err.message}`);
    return null;
  }
}

// VOE Resolver
function b64toString(str) {
  try {
    if (typeof atob !== "undefined") return atob(str);
    return Buffer.from(str, "base64").toString("utf8");
  } catch (e) {
    return null;
  }
}

function voeDecode(ct, luts) {
  try {
    const rawLuts = luts.replace(/^\[|\]$/g, "").split("','").map((s) => s.replace(/^'+|'+$/g, ""));
    const escapedLuts = rawLuts.map((i) => i.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    let txt = "";
    for (let ch of ct) {
      let x = ch.charCodeAt(0);
      if (x > 64 && x < 91) x = ((x - 52) % 26) + 65;
      else if (x > 96 && x < 123) x = ((x - 84) % 26) + 97;
      txt += String.fromCharCode(x);
    }
    for (const pat of escapedLuts) txt = txt.replace(new RegExp(pat, "g"), "_");
    txt = txt.split("_").join("");
    const decoded1 = b64toString(txt);
    if (!decoded1) return null;
    let step4 = "";
    for (let i = 0; i < decoded1.length; i++) {
      step4 += String.fromCharCode((decoded1.charCodeAt(i) - 3 + 256) % 256);
    }
    const revBase64 = step4.split("").reverse().join("");
    const finalStr = b64toString(revBase64);
    if (!finalStr) return null;
    return JSON.parse(finalStr);
  } catch (e) {
    console.log("[VOE] voeDecode error:", e.message);
    return null;
  }
}

async function fetchUrl(url, headers = {}) {
  const resp = await fetch(url, {
    method: "GET",
    headers: Object.assign({
      "User-Agent": UA3,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    }, headers),
    redirect: "follow"
  });
  return resp;
}

async function resolveVoe(embedUrl) {
  try {
    console.log(`[VOE] Resolving: ${embedUrl}`);
    let pageResp = await fetchUrl(embedUrl, { Referer: embedUrl });
    if (!pageResp.ok) throw new Error(`HTTP ${pageResp.status}`);
    let data = await pageResp.text();
    if (/permanentToken/i.test(data)) {
      const m2 = data.match(/window\.location\.href\s*=\s*'([^']+)'/i);
      if (m2) {
        console.log(`[VOE] Permanent token redirect -> ${m2[1]}`);
        const r2 = await fetchUrl(m2[1], { Referer: embedUrl });
        if (r2.ok) data = await r2.text();
      }
    }
    const rMain = data.match(/json">\s*\[\s*['"]([^'"]+)['"]\s*\]\s*<\/script>\s*<script[^>]*src=['"]([^'"]+)['"]/i);
    if (rMain) {
      const encodedArray = rMain[1];
      const loaderUrl = rMain[2].startsWith("http") ? rMain[2] : new URL(rMain[2], embedUrl).href;
      console.log(`[VOE] Found encoded array + loader: ${loaderUrl}`);
      const jsResp = await fetchUrl(loaderUrl, { Referer: embedUrl });
      const jsData = jsResp.ok ? await jsResp.text() : "";
      const replMatch = jsData.match(/(\[(?:'[^']{1,10}'[\s,]*){4,12}\])/i) || jsData.match(/(\[(?:"[^"]{1,10}"[,\s]*){4,12}\])/i);
      if (replMatch) {
        const decoded = voeDecode(encodedArray, replMatch[1]);
        if (decoded && (decoded.source || decoded.direct_access_url)) {
          const url = decoded.source || decoded.direct_access_url;
          const quality = inferQuality(url);
          console.log(`[VOE] URL found: ${url.substring(0, 80)}...`);
          return { url, quality, headers: { Referer: embedUrl } };
        }
      }
    }
    const re1 = /(?:mp4|hls)'\s*:\s*'([^']+)'/gi;
    const re2 = /(?:mp4|hls)"\s*:\s*"([^"]+)"/gi;
    const matches = [];
    let m;
    while ((m = re1.exec(data)) !== null) matches.push(m);
    while ((m = re2.exec(data)) !== null) matches.push(m);
    for (const match of matches) {
      const candidate = match[1];
      if (!candidate) continue;
      let url = candidate;
      if (url.startsWith("aHR0")) {
        try { url = atob(url); } catch (e) {}
      }
      console.log(`[VOE] URL found (fallback): ${url.substring(0, 80)}...`);
      return { url, quality: inferQuality(url), headers: { Referer: embedUrl } };
    }
    console.log("[VOE] No URL found");
    return null;
  } catch (err) {
    console.log(`[VOE] Error: ${err.message}`);
    return null;
  }
}

// HLSWish / StreamWish Resolver
function unpackEval(payload, radix, symtab) {
  const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const unbase = (str) => {
    let result = 0;
    for (let i = 0; i < str.length; i++) {
      const pos = chars.indexOf(str[i]);
      if (pos === -1) return NaN;
      result = result * radix + pos;
    }
    return result;
  };
  return payload.replace(/\b([0-9a-zA-Z]+)\b/g, (match) => {
    const idx = unbase(match);
    if (isNaN(idx) || idx >= symtab.length) return match;
    return symtab[idx] && symtab[idx] !== "" ? symtab[idx] : match;
  });
}

function extractHlsUrl(unpacked, embedHost) {
  const objMatch = unpacked.match(/\{[^{}]*"hls[234]"\s*:\s*"([^"]+)"[^{}]*\}/);
  if (objMatch) {
    try {
      const normalized = objMatch[0].replace(/(\w+)\s*:/g, '"$1":');
      const obj = JSON.parse(normalized);
      const url = obj.hls4 || obj.hls3 || obj.hls2;
      if (url) return url.startsWith("/") ? embedHost + url : url;
    } catch (e) {
      const urlMatch = objMatch[0].match(/"hls[234]"\s*:\s*"([^"]+\.m3u8[^"]*)"/);
      if (urlMatch) {
        const url = urlMatch[1];
        return url.startsWith("/") ? embedHost + url : url;
      }
    }
  }
  const m3u8Match = unpacked.match(/["']([^"']{30,}\.m3u8[^"']*)['"]/i);
  if (m3u8Match) {
    const url = m3u8Match[1];
    return url.startsWith("/") ? embedHost + url : url;
  }
  return null;
}

async function resolveHlsWish(embedUrl) {
  try {
    let fetchUrlTarget = embedUrl;
    for (const [from, to] of Object.entries(DOMAIN_MAP)) {
      if (fetchUrlTarget.includes(from)) {
        fetchUrlTarget = fetchUrlTarget.replace(from, to);
        break;
      }
    }
    const embedHost = (fetchUrlTarget.match(/^(https?:\/\/[^/]+)/) || [])[1] || "https://hlswish.com";
    console.log(`[HLSWish] Resolving: ${embedUrl}`);
    if (fetchUrlTarget !== embedUrl) console.log(`[HLSWish] Mapped to: ${fetchUrlTarget}`);
    const resp = await fetch(fetchUrlTarget, {
      headers: {
        "User-Agent": UA4,
        "Referer": "https://embed69.org/",
        "Origin": "https://embed69.org",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "es-MX,es;q=0.9"
      },
      redirect: "follow"
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.text();
    const fileMatch = data.match(/file\s*:\s*["']([^"']+)["']/i);
    if (fileMatch) {
      let url = fileMatch[1];
      if (url.startsWith("/")) url = embedHost + url;
      if (url.includes("vibuxer.com/stream/")) {
        console.log(`[HLSWish] Following redirect: ${url.substring(0, 80)}...`);
        try {
          const redirectResp = await fetch(url, {
            headers: { "User-Agent": UA4, "Referer": embedHost + "/" },
            redirect: "follow"
          });
          const finalUrl = redirectResp.url;
          if (finalUrl && finalUrl.includes(".m3u8")) url = finalUrl;
        } catch (e) {}
      }
      console.log(`[HLSWish] URL found: ${url.substring(0, 80)}...`);
      return { url, quality: await smartQuality(url), headers: { "User-Agent": UA4, "Referer": embedHost + "/" } };
    }
    const packMatch = data.match(/eval\(function\(p,a,c,k,e,[a-z]\)\{[^}]+\}\s*\('([\s\S]+?)',\s*(\d+),\s*(\d+),\s*'([\s\S]+?)'\.split\('\|'\)/);
    if (packMatch) {
      const unpacked = unpackEval(packMatch[1], parseInt(packMatch[2], 10), packMatch[4].split("|"));
      const url = extractHlsUrl(unpacked, embedHost);
      if (url) {
        console.log(`[HLSWish] URL found: ${url.substring(0, 80)}...`);
        return { url, quality: await smartQuality(url), headers: { "User-Agent": UA4, "Referer": embedHost + "/" } };
      }
    }
    const rawM3u8 = data.match(/https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*/i);
    if (rawM3u8) {
      console.log(`[HLSWish] URL found: ${rawM3u8[0].substring(0, 80)}...`);
      return { url: rawM3u8[0], quality: await smartQuality(rawM3u8[0]), headers: { "User-Agent": UA4, "Referer": embedHost + "/" } };
    }
    console.log("[HLSWish] No URL found");
    return null;
  } catch (err) {
    console.log(`[HLSWish] Error: ${err.message}`);
    return null;
  }
}

// Vimeos Resolver
async function resolveVimeos(embedUrl) {
  try {
    console.log(`[Vimeos] Resolving: ${embedUrl}`);
    const embedOrigin = (() => {
      try { return new URL(embedUrl).origin; } catch (e) { return "https://vimeos.net"; }
    })();
    const resp = await fetch(embedUrl, {
      headers: {
        "User-Agent": UA5,
        "Referer": embedOrigin + "/",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      },
      redirect: "follow"
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    let data = await resp.text();
    const form = new URLSearchParams();
    const inputRe = /<input\b[^>]*>/gi;
    let inputMatch;
    while ((inputMatch = inputRe.exec(data)) !== null) {
      const tag = inputMatch[0];
      const nameMatch = /\bname=["']([^"']+)["']/i.exec(tag);
      if (!nameMatch) continue;
      const valueMatch = /\bvalue=["']([^"']*)["']/i.exec(tag);
      form.set(nameMatch[1], valueMatch ? valueMatch[1] : "");
    }
    if (form.has("pg_challenge") || form.has("op")) {
      let action = embedUrl;
      const formTag = /<form\b[^>]*\bid=["']playback["'][^>]*>/i.exec(data);
      if (formTag) {
        const actionMatch = /\baction=["']([^"']+)["']/i.exec(formTag[0]);
        if (actionMatch) action = new URL(actionMatch[1], embedUrl).toString();
      }
      const postResp = await fetch(action, {
        method: "POST",
        headers: {
          "User-Agent": UA5,
          "Referer": embedUrl,
          "Origin": embedOrigin,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: form.toString(),
        redirect: "follow"
      });
      if (!postResp.ok) throw new Error(`HTTP ${postResp.status}`);
      data = await postResp.text();
    }
    const guardMatch = /XVSPlaybackGuard\.create\((\{[\s\S]*?\})\)\s*;/.exec(data);
    if (guardMatch) {
      try {
        const guard = JSON.parse(guardMatch[1]);
        if (guard && guard.url) {
          const headers = { "User-Agent": UA5, "Referer": embedOrigin + "/" };
          if (guard.credential) headers["X-XVS-Playback"] = guard.credential;
          const quality = inferQuality(guard.url);
          console.log(`[Vimeos] URL found: ${guard.url.substring(0, 80)}...`);
          return { url: guard.url, quality, headers };
        }
      } catch (e) {}
    }
    const packMatch = data.match(/eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]+?\}\('([\s\S]+?)',(\d+),(\d+),'([\s\S]+?)'\.split\('\|'\)/);
    if (packMatch) {
      const payload = packMatch[1];
      const radix = parseInt(packMatch[2], 10);
      const symtab = packMatch[4].split("|");
      const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
      const unbase = (str) => {
        let result = 0;
        for (let i = 0; i < str.length; i++) result = result * radix + chars.indexOf(str[i]);
        return result;
      };
      const unpacked = payload.replace(/\b(\w+)\b/g, (match) => {
        const idx = unbase(match);
        return symtab[idx] && symtab[idx] !== "" ? symtab[idx] : match;
      });
      const m3u8Match = unpacked.match(/["']([^"']+\.m3u8[^"']*)['"]/i);
      if (m3u8Match) {
        const url = m3u8Match[1];
        const refererHeaders = { "User-Agent": UA5, "Referer": "https://vimeos.net/" };
        const quality = inferQuality(url);
        console.log(`[Vimeos] URL found: ${url.substring(0, 80)}...`);
        return { url, quality, headers: refererHeaders };
      }
    }
    console.log("[Vimeos] No URL found");
    return null;
  } catch (err) {
    console.log(`[Vimeos] Error: ${err.message}`);
    return null;
  }
}

// ============================================
// Resolver Map & Helpers
// ============================================

const RESOLVERS = {
  "goodstream.one": resolveGoodStream,
  "hlswish.com": resolveHlsWish,
  "streamwish.com": resolveHlsWish,
  "streamwish.to": resolveHlsWish,
  "strwish.com": resolveHlsWish,
  "voe.sx": resolveVoe,
  "vimeos.net": resolveVimeos
};

const getServerName = (url) => {
  if (url.includes("goodstream")) return "GoodStream";
  if (url.includes("hlswish") || url.includes("streamwish")) return "StreamWish";
  if (url.includes("voe.sx")) return "VOE";
  if (url.includes("filemoon")) return "Filemoon";
  if (url.includes("vimeos.net")) return "Vimeos";
  return "Online";
};

const getResolver = (url) => {
  try {
    if (IGNORED_HOSTS.some((h) => url.includes(h))) return null;
    for (const [pattern, resolver] of Object.entries(RESOLVERS)) {
      if (url.includes(pattern)) return resolver;
    }
  } catch (e) {}
  return null;
};

// ============================================
// HTTP & TMDB Helpers
// ============================================

async function httpGet(url, options = {}) {
  const res = await fetch(url, {
    headers: Object.assign({ "User-Agent": UA6 }, options.headers),
    redirect: "follow"
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const contentType = res.headers.get("content-type") || "";
  return contentType.includes("json") ? res.json() : res.text();
}

function buildSlug(title, year) {
  const slug = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return year ? `${slug}-${year}` : slug;
}

function getCategories(mediaType, genres, originCountries) {
  if (mediaType === "movie") return ["peliculas"];
  const isAnimation = (genres || []).includes(GENRE_ANIMATION);
  if (!isAnimation) return ["series"];
  const isAnimeCountry = (originCountries || []).some((c) => ANIME_COUNTRIES.includes(c));
  if (isAnimeCountry) return ["animes"];
  return ["animes", "series"];
}

async function getTmdbData(tmdbId, mediaType) {
  const langs = [
    { lang: "es-MX", name: "Latino" },
    { lang: "en-US", name: "Ingles" }
  ];
  const [esMx, enUs] = await Promise.all(
    langs.map(({ lang }) =>
      httpGet(`https://api.themoviedb.org/3/${mediaType}/${tmdbId}?api_key=${TMDB_API_KEY}&language=${lang}`, { headers: HEADERS }).catch(() => null)
    )
  );
  const data = esMx && !/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(esMx.title || esMx.name) ? esMx : enUs;
  if (!data) return null;
  const title = mediaType === "movie" ? data.title : data.name;
  const originalTitle = mediaType === "movie" ? data.original_title : data.original_name;
  const name = data === esMx ? "Latino" : "Ingles";
  console.log(`[LaMovie] TMDB (${name}): "${title}"${title !== originalTitle ? ` | Original: "${originalTitle}"` : ""}`);
  return {
    title,
    originalTitle,
    year: (data.release_date || data.first_air_date || "").substring(0, 4),
    genres: (data.genres || []).map((g) => g.id),
    originalLanguage: String(data.original_language || "en").toLowerCase(),
    originCountries: data.origin_country || (data.production_countries ? data.production_countries.map((c) => c.iso_3166_1) : []) || []
  };
}

function extractIdFromHtml(html) {
  const match = html.match(/rel=['"]shortlink['"]\s+href=['"][^'"]*\?p=(\d+)['"]/);
  return match ? match[1] : null;
}

async function getIdBySlug(category, slug) {
  const url = `${BASE_URL}/${category}/${slug}/`;
  try {
    const html = await httpGet(url, { headers: HTML_HEADERS });
    const id = extractIdFromHtml(html);
    if (id) {
      console.log(`[LaMovie] Slug direct: /${category}/${slug} -> id:${id}`);
      return { id };
    }
    return null;
  } catch (e) {
    return null;
  }
}

async function findBySlug(tmdbInfo, mediaType) {
  const { title, originalTitle, year, genres, originCountries } = tmdbInfo;
  const categories = getCategories(mediaType, genres, originCountries);
  const slugs = [];
  if (title) slugs.push(buildSlug(title, year));
  if (originalTitle && originalTitle !== title) slugs.push(buildSlug(originalTitle, year));
  const allCombinations = slugs.flatMap((slug) => categories.map((cat) => getIdBySlug(cat, slug)));
  try {
    const results = await Promise.all(allCombinations);
    return results.find(Boolean) || null;
  } catch (e) {
    return null;
  }
}

async function getEpisodeId(seriesId, seasonNum, episodeNum) {
  const url = `${BASE_URL}/wp-api/v1/single/episodes/list?_id=${seriesId}&season=${seasonNum}&page=1&postsPerPage=50`;
  try {
    const data = await httpGet(url, { headers: HEADERS });
    if (!data || !data.data || !data.data.posts) return null;
    const ep = data.data.posts.find((e) => e.season_number == seasonNum && e.episode_number == episodeNum);
    return (ep && ep._id) || null;
  } catch (e) {
    console.log(`[LaMovie] Episode error: ${e.message}`);
    return null;
  }
}

// ============================================
// Stream Expansion (Qualities + Audio Tracks)
// ============================================

async function expandHlsStream(streamUrl, serverName, baseQuality, headers, ctx) {
  const defaultLang = (ctx && ctx.originalLanguage) || "en";
  const fetchHeaders = Object.assign({ "User-Agent": UA6 }, headers || {});

  async function buildSingle(url, quality, audioList) {
    const langCode = audioList && audioList.length && audioList[0].lang && audioList[0].lang !== "unknown"
      ? audioList[0].lang
      : defaultLang;
    const dubLabel = buildDubLabel(langCode);
    const stream = {
      name: "LaMovie",
      title: `${quality} | ${serverName}`,
      url: url,
      quality: quality,
      headers: headers || {},
      language: langCode,
      dub: dubLabel,
      audioTracks: audioList && audioList.length
        ? audioList
        : [{
            url: url,
            lang: langCode,
            label: dubLabel,
            id: "lamovie-audio-" + langCode + "-" + quality
          }],
      behaviorHints: {
        notWebReady: true,
        proxyHeaders: { request: headers || {} }
      }
    };
    return stream;
  }

  if (!/\.m3u8(\?|$)/i.test(streamUrl)) {
    return [await buildSingle(streamUrl, baseQuality || inferQuality(streamUrl) || "Unknown", [])];
  }

  try {
    const res = await fetch(streamUrl, { headers: fetchHeaders, redirect: "follow" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const parsed = parseM3u8(text, streamUrl);
    const audio = parsed.audioTracks || [];

    if (parsed.variants.length > 0) {
      const out = [];
      for (const v of parsed.variants) {
        const q = v.quality && v.quality !== "Unknown" ? v.quality : (baseQuality || "Auto");
        out.push(await buildSingle(v.url, q, audio));
      }
      return out;
    }

    return [await buildSingle(streamUrl, baseQuality || inferQuality(streamUrl) || "Auto", audio)];
  } catch (e) {
    return [await buildSingle(streamUrl, baseQuality || inferQuality(streamUrl) || "Auto", [])];
  }
}

async function processEmbed(embed, ctx) {
  try {
    const resolver = getResolver(embed.url);
    if (!resolver) {
      console.log(`[LaMovie] No resolver for: ${embed.url}`);
      return [];
    }
    const result = await resolver(embed.url);
    if (!result || !result.url) return [];
    const serverName = getServerName(embed.url);
    const baseQuality = result.quality && result.quality !== "Unknown" ? result.quality : inferQuality(result.url) || "Auto";
    return await expandHlsStream(result.url, serverName, baseQuality, result.headers || {}, ctx);
  } catch (e) {
    console.log(`[LaMovie] Error processing embed: ${e.message}`);
    return [];
  }
}

// ============================================
// Main Entry Point
// ============================================

/**
 * Fetch streams from LaMovie for the given TMDB entry.
 * @param {string|number} tmdbId - TMDB identifier.
 * @param {string} mediaType - Media type ('movie' or 'tv').
 * @param {number} [season] - Season number for TV series.
 * @param {number} [episode] - Episode number for TV series.
 * @returns {Promise<Array<Object>>} Array of stream objects.
 */
async function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId || !mediaType) return [];
  const startTime = Date.now();
  console.log(`[LaMovie] Searching: TMDB ${tmdbId} (${mediaType})${season ? ` S${season}E${episode}` : ""}`);
  try {
    const tmdbInfo = await getTmdbData(tmdbId, mediaType);
    if (!tmdbInfo) return [];
    const found = await findBySlug(tmdbInfo, mediaType);
    if (!found) {
      console.log("[LaMovie] Not found by slug");
      return [];
    }
    let targetId = found.id;
    if (mediaType === "tv" && season && episode) {
      const epId = await getEpisodeId(targetId, season, episode);
      if (!epId) {
        console.log(`[LaMovie] Episode S${season}E${episode} not found`);
        return [];
      }
      targetId = epId;
    }
    const data = await httpGet(`${BASE_URL}/wp-api/v1/player?postId=${targetId}&demo=0`, { headers: HEADERS });
    if (!data || !data.data || !data.data.embeds) {
      console.log("[LaMovie] No embeds available");
      return [];
    }
    const ctx = {
      tmdbId: parseInt(tmdbId, 10) || null,
      title: tmdbInfo.title,
      originalTitle: tmdbInfo.originalTitle,
      year: tmdbInfo.year,
      season: season || 1,
      episode: episode || 1,
      isTv: mediaType === "tv",
      originalLanguage: tmdbInfo.originalLanguage || "en"
    };
    const nested = await Promise.allSettled(data.data.embeds.map((embed) => processEmbed(embed, ctx)));
    let streams = [];
    nested.forEach((r) => {
      if (r.status === "fulfilled" && Array.isArray(r.value)) {
        streams.push(...r.value);
      }
    });
    const seen = new Set();
    streams = streams.filter((s) => {
      if (!s || !s.url) return false;
      const key = s.url + "|" + s.quality;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    sortStreamsByQuality(streams);
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`[LaMovie] Found ${streams.length} streams in ${elapsed}s`);
    return streams;
  } catch (e) {
    console.log(`[LaMovie] Error: ${e.message}`);
    return [];
  }
}

module.exports = { getStreams };

// ============================================
// Nuvio Compatibility Wrappers (No Emojis, No Subtitles)
// ============================================

(function () {
  function nuvioDecode(value) {
    try { return decodeURIComponent(value); } catch (e) { return value; }
  }

  function nuvioUrlParts(url) {
    const path = String(url || "").split("?")[0].split("#")[0];
    const segments = path.split("/").filter(Boolean).map(nuvioDecode);
    const parts = [];
    const tail = segments.slice(-3);
    for (let i = 0; i < tail.length; i++) {
      if (/(?:2160|1080|720|480|360)p|bluray|web[-. ]?dl|webrip|hdtv|remux|x264|x265|hevc|avc|aac|dts|ddp|hdr|atmos/i.test(tail[i])) {
        parts.push(tail[i]);
      }
    }
    const last = tail.length ? tail[tail.length - 1] : "";
    if (/\.(?:mkv|mp4|m4v|avi|mov|webm|ts|m2ts|m3u8|mpd|iso)$/i.test(last)) parts.push(last);
    return parts;
  }

  function nuvioText(stream) {
    let parts = [];
    if (stream.title) parts.push(String(stream.title));
    if (stream.description) parts.push(String(stream.description));
    if (stream.name) parts.push(String(stream.name));
    if (stream.filename) parts.push(String(stream.filename));
    if (stream.file) parts.push(String(stream.file));
    if (stream.url) parts = parts.concat(nuvioUrlParts(stream.url));
    return parts.join(" ");
  }

  function nuvioQuality(text) {
    const value = String(text || "").toLowerCase();
    if (/2160p|4k|uhd/.test(value)) return "4K";
    if (/1080p|fhd/.test(value)) return "1080p";
    if (/720p/.test(value)) return "720p";
    if (/480p/.test(value)) return "480p";
    if (/360p/.test(value)) return "360p";
    return "HD";
  }

  function nuvioHasQuality(name) {
    return /\b(?:4k|2160p?|1080p?|720p?|480p?|360p?|hd|sd)\b/i.test(String(name || ""));
  }

  function nuvioHasSize(name) {
    return /(?:\d+(?:\.\d+)?\s*(?:TB|GB|MB|KB))/i.test(String(name || ""));
  }

  function nuvioSpecificQuality(text) {
    const match = String(text || "").match(/\b(?:4k|2160p?|1080p?|720p?|480p?|360p?)\b/i);
    return match ? nuvioQuality(match[0]) : "";
  }

  function nuvioLanguages(text) {
    const defs = [
      ["English", /\benglish\b/i, /\b(?:ENG|EN)\b/],
      ["Hindi", /\bhindi\b/i, /\bHIN\b/],
      ["Korean", /\bkorean\b/i, /\bKOR\b/],
      ["Japanese", /\bjapanese\b/i, /\b(?:JAP|JPN)\b/],
      ["Chinese", /\b(?:chinese|mandarin)\b/i, /\b(?:CHI|CHS|CHT)\b/],
      ["Spanish", /\b(?:spanish|castellano|latino)\b/i, /\b(?:SPA|LAT)\b/],
      ["French", /\bfrench\b/i, /\b(?:FRE|FRA)\b/],
      ["German", /\bgerman\b/i, /\b(?:GER|DEU)\b/],
      ["Italian", /\bitalian\b/i, /\bITA\b/],
      ["Portuguese", /\bportuguese\b/i, /\bPOR\b/],
      ["Russian", /\brussian\b/i, /\bRUS\b/],
      ["Arabic", /\barabic\b/i, /\bARA\b/],
      ["Turkish", /\bturkish\b/i, /\b(?:TUR|TR)\b/],
      ["Thai", /\bthai\b/i, /\bTHA\b/],
      ["Tamil", /\btamil\b/i, /\bTAM\b/],
      ["Telugu", /\btelugu\b/i, /\bTEL\b/],
      ["Malayalam", /\bmalayalam\b/i, /\bMAL\b/],
      ["Kannada", /\bkannada\b/i, /\bKAN\b/],
      ["Bengali", /\bbengali\b/i, /\bBEN\b/],
      ["Punjabi", /\bpunjabi\b/i, /\bPUN\b/],
      ["Vietnamese", /\bvietnamese\b/i, /\bVIE\b/],
      ["Indonesian", /\bindonesian\b/i, /\bIND\b/],
      ["Filipino", /\b(?:filipino|tagalog)\b/i, /\bFIL\b/],
      ["Dutch", /\bdutch\b/i, /\b(?:DUT|NLD)\b/],
      ["Polish", /\bpolish\b/i, /\b(?:POL|PL)\b/],
      ["Swedish", /\bswedish\b/i, /\bSWE\b/],
      ["Norwegian", /\bnorwegian\b/i, /\bNOR\b/],
      ["Danish", /\bdanish\b/i, /\bDAN\b/],
      ["Finnish", /\bfinnish\b/i, /\bFIN\b/],
      ["Greek", /\bgreek\b/i, /\b(?:GRE|ELL)\b/],
      ["Hebrew", /\bhebrew\b/i, /\bHEB\b/],
      ["Ukrainian", /\bukrainian\b/i, /\bUKR\b/],
      ["Czech", /\bczech\b/i, /\b(?:CZE|CES)\b/],
      ["Hungarian", /\bhungarian\b/i, /\bHUN\b/],
      ["Romanian", /\bromanian\b/i, /\b(?:RUM|RON)\b/],
      ["Malay", /\bmalay\b/i, /\b(?:MAY|MSA)\b/],
      ["Persian", /\bpersian\b/i, /\b(?:PER|FAS)\b/]
    ];
    const out = [];
    for (let i = 0; i < defs.length; i++) {
      if ((defs[i][1].test(text) || defs[i][2].test(text)) && out.indexOf(defs[i][0]) === -1) out.push(defs[i][0]);
    }
    return out;
  }

  function nuvioFlag() {
    return "";
  }

  function nuvioLanguageFromCode(code) {
    const names = {
      en: "English", eng: "English", ko: "Korean", kor: "Korean", ja: "Japanese", jpn: "Japanese",
      zh: "Chinese", chi: "Chinese", hi: "Hindi", hin: "Hindi", es: "Spanish", spa: "Spanish",
      fr: "French", fre: "French", fra: "French", de: "German", ger: "German", deu: "German",
      it: "Italian", ita: "Italian", pt: "Portuguese", por: "Portuguese", ru: "Russian", rus: "Russian",
      ar: "Arabic", ara: "Arabic", tr: "Turkish", tur: "Turkish", th: "Thai", tha: "Thai",
      ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam",
      kn: "Kannada", kan: "Kannada", id: "Indonesian", ind: "Indonesian", tl: "Filipino", fil: "Filipino",
      vi: "Vietnamese", vie: "Vietnamese", nl: "Dutch", dut: "Dutch", nld: "Dutch",
      pl: "Polish", pol: "Polish", sv: "Swedish", swe: "Swedish", da: "Danish", dan: "Danish",
      no: "Norwegian", nor: "Norwegian", fi: "Finnish", fin: "Finnish", el: "Greek", gre: "Greek",
      ell: "Greek", he: "Hebrew", heb: "Hebrew", uk: "Ukrainian", ukr: "Ukrainian",
      cs: "Czech", cze: "Czech", ces: "Czech", hu: "Hungarian", hun: "Hungarian",
      ro: "Romanian", rum: "Romanian", ron: "Romanian", ms: "Malay", may: "Malay", msa: "Malay",
      fa: "Persian", per: "Persian", fas: "Persian"
    };
    return names[String(code || "").toLowerCase()] || "";
  }

  function nuvioLanguage(text, langs) {
    const dual = /\bdual[-. ]?audio\b/i.test(text) || /\bDUAL\b/.test(text) || (/\bdual\b/i.test(text) && langs.length >= 2);
    const multi = /\bmulti[-. ]?audio\b/i.test(text) || /\bMULTI\b/.test(text) || (/\bmulti\b/i.test(text) && langs.length >= 2);
    const prefix = dual ? "Dual Audio" : (multi ? "Multi-Audio" : "");
    if (langs.length > 3) return prefix || "Multi-Audio";
    const list = langs.slice(0, 3).join(" + ");
    if (prefix && list) return prefix + " (" + list + ")";
    if (prefix) return prefix;
    return list;
  }

  function nuvioSize(stream, text) {
    let match = String(stream.size || "").match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
    if (!match) match = String(text || "").match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
    return match ? match[1] + " " + match[2].toUpperCase() : "";
  }

  function nuvioParse(text) {
    const info = {
      quality: nuvioQuality(text),
      source: "",
      codec: "",
      bitDepth: "",
      hdr: "",
      audio: "",
      container: "",
      language: "",
      languages: []
    };

    if (/\bremux\b/i.test(text)) info.source = /\b(?:bluray|blu-ray|bdrip|brrip|bdremux)\b/i.test(text) ? "BluRay REMUX" : "REMUX";
    else if (/\b(?:bluray|blu-ray|bdrip|brrip|bdremux)\b/i.test(text)) info.source = "BluRay";
    else if (/\bweb[-. ]?dl\b/i.test(text)) info.source = "WEB-DL";
    else if (/\bweb[-. ]?rip\b/i.test(text)) info.source = "WEBRip";
    else if (/\bhdtv\b/i.test(text)) info.source = "HDTV";
    else if (/\b(?:dvdrip|dvdscr)\b/i.test(text)) info.source = "DVDRip";
    else if (/\b(?:hdcam|camrip|cam-?rip|telesync|telecine)\b/i.test(text)) info.source = "CAM";

    if (/\bav1\b/i.test(text)) info.codec = "AV1";
    else if (/\b(?:hevc|x265|h\.?265)\b/i.test(text)) info.codec = "HEVC";
    else if (/\b(?:x264|h\.?264|avc)\b/i.test(text)) info.codec = "H.264";
    else if (/\bvp9\b/i.test(text)) info.codec = "VP9";
    else if (/\b(?:xvid|divx)\b/i.test(text)) info.codec = "XviD";
    else if (/\bmpeg-?2\b/i.test(text)) info.codec = "MPEG-2";

    if (/\b10[ .-]?bit\b/i.test(text)) info.bitDepth = "10-bit";
    else if (/\b8[ .-]?bit\b/i.test(text)) info.bitDepth = "8-bit";

    if (/\b(?:dolby[ ._-]?vision|dovi)\b/i.test(text) || /[._-]dv[._-]/i.test(text)) info.hdr = "DV";
    else if (/\bhdr10\+\b/i.test(text)) info.hdr = "HDR10+";
    else if (/\bhdr10\b/i.test(text)) info.hdr = "HDR10";
    else if (/\bhdr\b/i.test(text)) info.hdr = "HDR";
    else if (/\bhlg\b/i.test(text)) info.hdr = "HLG";

    let channels = "";
    if (/\b7[ .]1\b/i.test(text)) channels = "7.1";
    else if (/\b5[ .]1\b/i.test(text)) channels = "5.1";
    else if (/\b2[ .]0\b/i.test(text)) channels = "2.0";
    const atmos = /\batmos\b/i.test(text);
    if (/\btruehd\b/i.test(text)) info.audio = "TrueHD" + (channels ? " " + channels : "");
    else if (/\bdts[-. ]?hd(?:\s*ma)?\b/i.test(text)) info.audio = "DTS-HD MA" + (channels ? " " + channels : "");
    else if (/\bdts[-. ]?x\b/i.test(text)) info.audio = "DTS:X" + (channels ? " " + channels : "");
    else if (/\bdts\b/i.test(text)) info.audio = "DTS" + (channels ? " " + channels : "");
    else if (/\b(?:ddp|dd\+|eac3)\b/i.test(text)) info.audio = "DDP" + (channels ? " " + channels : "");
    else if (/\b(?:dd|ac3|dolby[ .]?digital)\b/i.test(text)) info.audio = "DD" + (channels ? " " + channels : "");
    else if (/\baac\b/i.test(text)) info.audio = "AAC" + (channels ? " " + channels : "");
    else if (/\bopus\b/i.test(text)) info.audio = "Opus" + (channels ? " " + channels : "");
    else if (/\bflac\b/i.test(text)) info.audio = "FLAC" + (channels ? " " + channels : "");
    else if (/\bmp3\b/i.test(text)) info.audio = "MP3";
    if (atmos && info.audio && info.audio.indexOf("Atmos") === -1) info.audio += " Atmos";
    else if (atmos && !info.audio) info.audio = "Atmos";

    const ext = String(text || "").match(/\.(mkv|mp4|m4v|avi|mov|webm|ts|m2ts|m3u8|mpd|iso)$/i);
    if (ext) {
      let container = ext[1].toUpperCase();
      if (container === "M3U8") container = "HLS";
      else if (container === "MPD") container = "DASH";
      info.container = container;
    }

    info.languages = nuvioLanguages(text);
    info.language = nuvioLanguage(text, info.languages);
    return info;
  }

  function nuvioEscape(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function nuvioName(stream, provider, quality, size) {
    let name = String(stream.name || stream.title || "").trim();
    if (!name) name = provider;
    const invisible = name.match(/^[\u200b-\u200f\ufeff]+/);
    const prefix = invisible ? invisible[0] : "";
    if (invisible) name = name.slice(prefix.length);
    const hasProvider = new RegExp("(^|[^a-z0-9])" + nuvioEscape(provider) + "([^a-z0-9]|$)", "i").test(name);
    if (!hasProvider && name.length < 40) name = provider + " - " + name;
    if (quality && quality !== "HD") {
      const existingQuality = nuvioSpecificQuality(name);
      if (!existingQuality) {
        if (/\b(?:HD|SD)\b/i.test(name)) name = name.replace(/\b(?:HD|SD)\b/i, quality);
        if (!nuvioSpecificQuality(name)) name += " - " + quality;
      } else if (existingQuality !== quality) {
        name = name.replace(/\b(?:4k|2160p?|1080p?|720p?|480p?|360p?)\b/i, quality);
      }
    }
    if (size && !nuvioHasSize(name)) name += " - " + size;
    return prefix + name;
  }

  function nuvioDetails(info, size) {
    const line1 = [];
    if (info.source) line1.push("Source: " + info.source);
    if (info.codec) line1.push("Codec: " + info.codec);
    if (info.bitDepth) line1.push("Depth: " + info.bitDepth);
    if (info.hdr) line1.push("HDR: " + info.hdr);
    const line2 = [];
    if (info.audio) line2.push("Audio: " + info.audio);
    if (size) line2.push("Size: " + size);
    if (info.container) line2.push("Container: " + info.container);
    const line3 = [];
    if (info.languages && info.languages.length) line3.push("Language: " + info.language);
    return [line1.join(" | "), line2.join(" | "), line3.join(" | ")].filter(Boolean).join("\n");
  }

  function nuvioEnrich(stream, provider) {
    if (!stream || typeof stream !== "object" || stream._nuvioFormatted) return stream;
    const text = nuvioText(stream);
    const info = nuvioParse(text);
    const size = nuvioSize(stream, text);
    let quality = info.quality;
    if (quality === "HD" && stream.quality) quality = nuvioQuality(stream.quality);
    const language = info.language || (typeof stream.language === "string" ? stream.language.trim() : "");
    const name = nuvioName(stream, provider, quality, size);
    const rich = String(stream.description || stream.title || "").trim();
    const richLike = rich.indexOf("\n") !== -1 && rich.indexOf("Source:") !== -1 && rich.indexOf("Codec:") !== -1;
    let details = richLike ? rich : nuvioDetails(info, size);
    if (!details && !richLike) {
      const fallback = [];
      const typeText = String(stream.type || "") + " " + String(stream.url || "");
      let container = info.container;
      if (!container) {
        if (/hls|m3u8/i.test(typeText)) container = "HLS";
        else if (/dash|mpd/i.test(typeText)) container = "DASH";
      }
      if (container) fallback.push("Container: " + container);
      const streamLang = typeof stream.language === "string" ? stream.language.trim() : "";
      const langLabel = info.language || nuvioLanguageFromCode(streamLang) || streamLang;
      if (langLabel && !(info.languages && info.languages.length)) fallback.push("Language: " + langLabel);
      details = fallback.join("\n");
    }
    const copy = Object.assign({}, stream);
    delete copy.subtitles;
    copy.name = name;
    if (richLike) copy.quality = "";
    else if (quality && quality !== "HD") copy.quality = quality;
    else if (!copy.quality) copy.quality = quality;
    if (details) copy.size = details;
    else if (size) copy.size = size;
    const hasLangLine = details && details.indexOf("Language:") !== -1;
    if (richLike || hasLangLine) copy.language = "";
    else if (language) copy.language = language;
    copy._nuvioFormatted = true;
    return copy;
  }

  function nuvioRank(stream) {
    const text = String(stream.quality || "") + " " + String(stream.name || "");
    if (/8k|4320/.test(text)) return 4320;
    const quality = nuvioQuality(text);
    if (quality === "4K") return 2160;
    if (quality === "1080p") return 1080;
    if (quality === "720p") return 720;
    if (quality === "480p") return 480;
    if (quality === "360p") return 360;
    return 0;
  }

  function nuvioMB(stream) {
    const match = String(stream.size || "").match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i) || String(stream.name || "").match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
    if (!match) return 0;
    const value = parseFloat(match[1]);
    const unit = match[2].toUpperCase();
    if (unit === "TB") return value * 1024 * 1024;
    if (unit === "GB") return value * 1024;
    if (unit === "MB") return value;
    return value / 1024;
  }

  function nuvioEnrichStreams(rows, provider) {
    if (!Array.isArray(rows)) return rows;
    const indexed = rows.map((row, index) => ({ stream: nuvioEnrich(row, provider), index }));
    indexed.sort((a, b) => {
      const ra = nuvioRank(a.stream);
      const rb = nuvioRank(b.stream);
      if (ra !== rb) return rb - ra;
      const sa = nuvioMB(a.stream);
      const sb = nuvioMB(b.stream);
      if (sa !== sb) return sb - sa;
      return a.index - b.index;
    });
    return indexed.map((item) => {
      const s = item.stream;
      if (s) delete s.subtitles;
      return s;
    });
  }

  try {
    const nuvioProviderName = "LaMovie";
    const nuvioExports = (typeof module !== "undefined" && module.exports) ? module.exports : null;
    if (nuvioExports && typeof nuvioExports.getStreams === "function") {
      const nuvioBase = nuvioExports;
      const nuvioWrapped = Object.create(nuvioBase);
      Object.defineProperty(nuvioWrapped, "getStreams", {
        value: function (tmdbId, mediaType, season, episode) {
          return Promise.resolve(nuvioBase.getStreams.call(nuvioBase, tmdbId, mediaType, season, episode)).then((rows) => nuvioEnrichStreams(rows, nuvioProviderName));
        },
        enumerable: true,
        configurable: true,
        writable: true
      });
      module.exports = nuvioWrapped;
    } else if (typeof globalThis !== "undefined" && typeof globalThis.getStreams === "function") {
      const nuvioGlobalBase = globalThis.getStreams;
      globalThis.getStreams = function (tmdbId, mediaType, season, episode) {
        return Promise.resolve(nuvioGlobalBase.call(globalThis, tmdbId, mediaType, season, episode)).then((rows) => nuvioEnrichStreams(rows, nuvioProviderName));
      };
    }
  } catch (e) {}
})();

(function nuvioImdbBootstrap() {
  const keys = [];
  try { if (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) keys.push(TMDB_API_KEY); } catch (e) {}
  try { if (typeof TMDB_KEY !== "undefined" && TMDB_KEY) keys.push(TMDB_KEY); } catch (e) {}
  try { if (typeof tmdbApiKey !== "undefined" && tmdbApiKey) keys.push(tmdbApiKey); } catch (e) {}
  try {
    if (typeof require === "function") {
      const envTmdbKey = require("../utils/tmdbKey").getTmdbApiKey();
      if (envTmdbKey && keys.indexOf(envTmdbKey) === -1) keys.push(envTmdbKey);
    }
  } catch (e) {}

  function tmdbJson(url) {
    return fetch(url).then((res) => (res && res.ok && res.json ? res.json() : null)).catch(() => null);
  }

  function tmdbFind(imdb, type) {
    let index = 0;
    function attempt() {
      if (index >= keys.length) return Promise.resolve(null);
      const url = "https://api.themoviedb.org/3/find/" + encodeURIComponent(imdb) + "?api_key=" + encodeURIComponent(keys[index++]) + "&external_source=imdb_id";
      return tmdbJson(url).then((data) => {
        if (!data) return attempt();
        const rows = type === "tv" ? data.tv_results : data.movie_results;
        return rows && rows[0] && rows[0].id ? String(rows[0].id) : null;
      });
    }
    return attempt();
  }

  function wrap(fn) {
    if (typeof fn !== "function" || fn.__nuvioImdbWrapped) return fn;
    function wrapped(id, mediaType, season, episode) {
      const value = String(id == null ? "" : id).trim();
      if (!/^tt\d+$/i.test(value) || typeof fetch !== "function") return fn.apply(this, arguments);
      const type = /^(tv|series|show|anime|tvshow|tv_show)$/i.test(String(mediaType || "")) ? "tv" : "movie";
      const self = this;
      return tmdbFind(value, type).then((tmdbId) => (tmdbId ? fn.call(self, tmdbId, mediaType, season, episode) : []));
    }
    wrapped.__nuvioImdbWrapped = true;
    return wrapped;
  }

  if (typeof module !== "undefined" && module.exports && typeof module.exports.getStreams === "function") {
    module.exports.getStreams = wrap(module.exports.getStreams);
  }
  if (typeof globalThis !== "undefined" && typeof globalThis.getStreams === "function") {
    globalThis.getStreams = wrap(globalThis.getStreams);
  }
  if (typeof window !== "undefined" && typeof window.getStreams === "function") {
    window.getStreams = wrap(window.getStreams);
  }
})();

(function nuvioLivenessBootstrap() {
  const CONCURRENCY = 6;
  const PROBE_TIMEOUT = 3000;
  const BUDGET = 6000;
  const DEAD_STATUS = { 404: 1, 410: 1, 451: 1 };
  const MEDIA_URL = /\.(?:m3u8|mpd|mp4|mkv|m4v|webm|ts|m2ts|avi|mov)(?:$|[?#])/i;

  function isHttp(url) { return /^https?:\/\//i.test(String(url || "")); }
  function isLocal(url) { return /^https?:\/\/(?:localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(String(url || "")); }

  function streamHeaders(stream) {
    const out = {};
    const source = stream && (stream.headers || (stream.behaviorHints && stream.behaviorHints.proxyHeaders && stream.behaviorHints.proxyHeaders.request) || (stream.proxyHeaders && stream.proxyHeaders.request));
    if (source && typeof source === "object" && !Array.isArray(source)) {
      for (const key in source) {
        if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
        const value = source[key];
        if (typeof value === "string" && value.trim()) out[key] = value;
      }
    }
    if (!out["User-Agent"] && !out["user-agent"]) out["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    return out;
  }

  function request(url, headers, method) {
    if (typeof fetch !== "function") return Promise.resolve(0);
    const copy = Object.assign({}, headers);
    if (method === "GET") copy.Range = "bytes=0-1";
    const opts = { method, headers: copy, redirect: "follow" };
    let controller = null;
    let timer = null;
    try {
      if (typeof AbortController === "function") {
        controller = new AbortController();
        opts.signal = controller.signal;
      }
    } catch (e) {}
    if (controller && typeof setTimeout === "function") {
      timer = setTimeout(() => { try { controller.abort(); } catch (e) {} }, PROBE_TIMEOUT);
    }
    return fetch(url, opts).then((res) => {
      if (timer) clearTimeout(timer);
      if (method === "GET" && res && res.body && typeof res.body.cancel === "function") {
        try {
          const cancelled = res.body.cancel();
          if (cancelled && typeof cancelled.catch === "function") cancelled.catch(() => {});
        } catch (e) {}
      }
      return res ? Number(res.status) || 0 : 0;
    }).catch(() => {
      if (timer) clearTimeout(timer);
      return 0;
    });
  }

  function verdict(status, url) {
    if (!status) return "unknown";
    if (status >= 200 && status < 400) return "live";
    if (DEAD_STATUS[status]) return "dead";
    if ((status === 401 || status === 403) && MEDIA_URL.test(String(url || ""))) return "dead";
    return "unknown";
  }

  function probe(stream) {
    const url = String(stream && stream.url || "");
    if (!isHttp(url) || isLocal(url)) return Promise.resolve("unknown");
    const headers = streamHeaders(stream);
    return request(url, headers, "HEAD").then((headStatus) => {
      if (verdict(headStatus, url) === "live") return "live";
      return request(url, headers, "GET").then((getStatus) => {
        if (verdict(getStatus, url) === "live") return "live";
        if (verdict(headStatus, url) === "dead" || verdict(getStatus, url) === "dead") return "dead";
        return "unknown";
      });
    });
  }

  function filterRows(rows) {
    if (!Array.isArray(rows) || !rows.length) return Promise.resolve(rows);
    const verdicts = new Array(rows.length);
    const cache = {};
    let next = 0;
    let active = 0;
    let done = 0;
    let finished = false;
    let timer = null;

    return new Promise((resolve) => {
      function finish() {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        const out = [];
        for (let i = 0; i < rows.length; i++) {
          if (verdicts[i] !== "dead") out.push(rows[i]);
        }
        resolve(out);
      }
      if (typeof setTimeout === "function") timer = setTimeout(finish, BUDGET);
      function launch() {
        while (active < CONCURRENCY && next < rows.length) {
          (function (index) {
            const row = rows[index];
            const key = String(row && row.url || "");
            if (!cache[key]) {
              try { cache[key] = probe(row); } catch (e) { cache[key] = Promise.resolve("unknown"); }
            }
            active++;
            cache[key].then((value) => { verdicts[index] = value; }, () => { verdicts[index] = "unknown"; }).then(() => {
              active--;
              done++;
              if (done >= rows.length) finish();
              else launch();
            });
          })(next++);
        }
      }
      launch();
    });
  }

  function wrap(fn) {
    if (typeof fn !== "function" || fn.__nuvioLivenessWrapped) return fn;
    function wrapped() {
      const self = this;
      const args = arguments;
      let result;
      try { result = fn.apply(self, args); } catch (e) { return Promise.resolve([]); }
      return Promise.resolve(result).then((rows) => filterRows(rows), () => []);
    }
    wrapped.__nuvioLivenessWrapped = true;
    return wrapped;
  }

  if (typeof module !== "undefined" && module.exports && typeof module.exports.getStreams === "function") {
    module.exports.getStreams = wrap(module.exports.getStreams);
  }
  if (typeof globalThis !== "undefined" && typeof globalThis.getStreams === "function") {
    globalThis.getStreams = wrap(globalThis.getStreams);
  }
  if (typeof window !== "undefined" && typeof window.getStreams === "function") {
    window.getStreams = wrap(window.getStreams);
  }
})();