/**
 * @file Cinejoy provider module.
 * @module providers/cinejoy
 * Exports: { getStreams, onSettings } (wrapped by Nuvio metadata/IMDb helpers)
 */

var __async = (__this, __arguments, generator) => {
  return new Promise((resolve, reject) => {
    var fulfilled = (value) => {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    };
    var rejected = (value) => {
      try {
        step(generator.throw(value));
      } catch (e) {
        reject(e);
      }
    };
    var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
    step((generator = generator.apply(__this, __arguments)).next());
  });
};

var TMDB_API_KEY = (typeof require === "function" ? require("../utils/tmdbKey").getTmdbApiKey() : "");
var TMDB_BASE_URL = "https://api.themoviedb.org/3";
var MULTI_DECRYPT_API = "https://enc-dec.app/api";
var CINEJOY_API = "https://api.wing.st";
var CINEJOY_BASE = "https://cinejoy.pk";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

var metaCache = {};

function fetchTmdbMeta(tmdbId, mediaType) {
  return __async(this, null, function* () {
    const type = mediaType === "tv" ? "tv" : "movie";
    const cacheKey = type + ":" + tmdbId;
    if (metaCache[cacheKey]) {
      return metaCache[cacheKey];
    }
    const url = TMDB_BASE_URL + "/" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&append_to_response=external_ids";
    try {
      const res = yield fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" }
      });
      if (!res.ok) {
        throw new Error("TMDB HTTP " + res.status);
      }
      const data = yield res.json();
      const title = type === "movie" ? data.title || data.original_title || "" : data.name || data.original_name || "";
      const originalTitle = data.original_title || data.original_name || title;
      const date = data.release_date || data.first_air_date || "";
      const imdbId = data.external_ids && data.external_ids.imdb_id || null;
      const meta = {
        title: title,
        originalTitle: originalTitle,
        year: date ? parseInt(String(date).substring(0, 4), 10) || null : null,
        imdbId: imdbId,
        tmdbId: parseInt(tmdbId, 10) || null,
        originalLanguage: String(data.original_language || "en").toLowerCase(),
        countries: (data.production_countries || []).map(function (c) {
          return c && (c.name || c.iso_3166_1);
        }).filter(Boolean)
      };
      metaCache[cacheKey] = meta;
      return meta;
    } catch (e) {
      console.log("[Streamline][tmdb] " + e.message);
      return {
        title: "",
        originalTitle: "",
        year: null,
        imdbId: null,
        tmdbId: null,
        originalLanguage: "en",
        countries: []
      };
    }
  });
}

function buildCtx(tmdbId, mediaType, season, episode) {
  return __async(this, null, function* () {
    const isTv = mediaType === "tv";
    const meta = yield fetchTmdbMeta(String(tmdbId), mediaType);
    const countries = meta.countries || [];
    return {
      tmdbId: meta.tmdbId || parseInt(tmdbId, 10) || null,
      imdbId: meta.imdbId,
      title: meta.title,
      originalTitle: meta.originalTitle,
      year: meta.year,
      season: season != null ? season : 1,
      episode: episode != null ? episode : 1,
      isTv: isTv,
      originalLanguage: meta.originalLanguage || "en",
      isBollywood: countries.some(function (c) {
        return /india|\bIN\b/i.test(String(c));
      })
    };
  });
}

function defaultHeaders(extra) {
  return Object.assign({ "User-Agent": UA, "Accept": "*/*" }, extra || {});
}

function hasTimers() {
  try {
    return typeof setTimeout === "function" && typeof clearTimeout === "function";
  } catch (e) {
    return false;
  }
}

function fetchWithTimeout(url, options, timeoutMs) {
  return __async(this, null, function* () {
    if (!hasTimers()) {
      return fetch(url, options || {});
    }
    const timeout = timeoutMs || 2e4;
    let timer = null;
    try {
      const fetchPromise = fetch(url, options || {});
      const timeoutPromise = new Promise(function (_, reject) {
        timer = setTimeout(function () {
          reject(new Error("timeout after " + timeout + "ms: " + url));
        }, timeout);
      });
      const res = yield Promise.race([fetchPromise, timeoutPromise]);
      if (timer) {
        clearTimeout(timer);
      }
      return res;
    } catch (e) {
      if (timer) {
        clearTimeout(timer);
      }
      throw e;
    }
  });
}

function fetchText(url, headers, timeoutMs) {
  return __async(this, null, function* () {
    const res = yield fetchWithTimeout(url, { headers: defaultHeaders(headers) }, timeoutMs);
    if (!res.ok) {
      throw new Error("HTTP " + res.status + " for " + url);
    }
    return yield res.text();
  });
}

function parseQuality(raw) {
  if (raw == null) {
    return "Auto";
  }
  const s = String(raw).toLowerCase().replace(/4khdhub|uhdmovies|vegamovies|moviesmod|moviesdrive|bollyflix|hubcloud|vcloud|pixeldrain|gofile/g, " ");
  const m = s.match(/(\d{3,4})\s*p/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 4e3) return "8K";
    if (n >= 1e3) return "1080p";
    if (n >= 700) return "720p";
    if (n >= 400) return "480p";
    if (n > 0) return "360p";
  }
  if (/\b8k\b/.test(s)) return "8K";
  if (/2160|4k|uhd/.test(s)) return "4K";
  if (/org/.test(s)) return "4K";
  if (/cam|ts|telesync|telecine|hdcam/.test(s)) return "CAM";
  if (/hd/.test(s)) return "720p";
  return "Auto";
}

function makeStream(source, title, url, quality, headers, extra) {
  if (!url) {
    return null;
  }
  const u = String(url);
  if (u.indexOf("http") !== 0 && u.indexOf("magnet:?") !== 0) {
    return null;
  }
  const stream = {
    name: source,
    title: title || source,
    url: u,
    quality: quality || parseQuality(title),
    headers: headers || {}
  };
  if (extra) {
    Object.keys(extra).forEach(function (k) {
      if (k === "subtitles") return;
      if (extra[k] !== void 0 && extra[k] !== null && extra[k] !== "") {
        stream[k] = extra[k];
      }
    });
  }
  return stream;
}

function withTimeout(promise, ms, label) {
  if (!hasTimers()) {
    return promise;
  }
  const timeout = ms || 25e3;
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).finally(function () {
      if (timer) {
        clearTimeout(timer);
      }
    }),
    new Promise(function (resolve) {
      timer = setTimeout(function () {
        console.log("[Streamline] timeout: " + label);
        resolve([]);
      }, timeout);
    })
  ]);
}

function dedupe(streams) {
  const seen = {};
  const out = [];
  (streams || []).forEach(function (s) {
    if (!s || !s.url || seen[s.url]) {
      return;
    }
    seen[s.url] = true;
    out.push(s);
  });
  return out;
}

function qualityRank(quality) {
  const q = String(quality || "").toLowerCase();
  if (/8k|4320/.test(q)) return 5;
  if (/4k|2160/.test(q)) return 4;
  if (/1080|fhd/.test(q)) return 3;
  if (/720|hd/.test(q)) return 2;
  if (/480|sd/.test(q)) return 1;
  return 0;
}

function firstMatch(text, re) {
  const m = String(text || "").match(re);
  return m ? m[0] : null;
}

var SITE_TAGS = /4khdhub|uhdmovies|vegamovies|moviesmod|moviesdrive|bollyflix|rogmovies|topmovies|hubcloud|vcloud|hubdrive|pixeldrain|gofile|driveleech|driveseed|fastdlserver|linksmod|moviemod|hdhub4u|movies4u|dudefilms|mlsbd|multimovies|skymovies|rtally|toonstream/gi;

function parseMeta(raw) {
  const cleaned = String(raw || "").replace(SITE_TAGS, " ");
  const noUrl = cleaned.replace(/https?:\/\/\S+/g, " ");
  const text = cleaned;
  const meta = {
    quality: "Auto",
    rank: 0,
    size: "",
    sizeMB: 0,
    hdr: "",
    codec: "",
    dv: false,
    audio: "",
    atmos: false,
    lang: "",
    source: "",
    container: ""
  };
  const qm = text.match(/(\d{3,4})\s*p/i);
  if (qm) {
    const n = parseInt(qm[1], 10);
    meta.quality = n >= 2e3 ? (n >= 4e3 ? "8K" : "4K") : n >= 1e3 ? "1080p" : n >= 700 ? "720p" : n >= 400 ? "480p" : "360p";
    if (n >= 8e3) {
      meta.quality = "8K";
    }
  } else if (/\b8k\b/i.test(text)) {
    meta.quality = "8K";
  } else if (/2160|4k|uhd/i.test(text)) {
    meta.quality = "4K";
  } else if (/cam|hdcam|telesync|telecine|\bts\b|\btc\b|scr|dvdscr/i.test(text)) {
    meta.quality = "CAM";
  } else if (/\bhd\b/i.test(text)) {
    meta.quality = "720p";
  }
  meta.rank = qualityRank(meta.quality);
  let sm = noUrl.match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i) || text.match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (sm) {
    meta.size = parseFloat(sm[1]).toFixed(sm[2].toUpperCase() === "GB" && sm[1].indexOf(".") === -1 ? 0 : 2).replace(/\.00$/, "") + " " + sm[2].toUpperCase();
    meta.sizeMB = Math.round(parseFloat(sm[1]) * (sm[2].toUpperCase() === "GB" ? 1024 : 1));
  }
  if (/\bdolby[\s-]*vision\b|dovi/i.test(text) || /[.\-_]dv[.\-_]/i.test(text)) {
    meta.dv = true;
    meta.hdr = "DV";
  } else if (/hdr10\+/i.test(text)) {
    meta.hdr = "HDR10+";
  } else if (/hdr10/i.test(text)) {
    meta.hdr = "HDR10";
  } else if (/\bhlg\b/i.test(text)) {
    meta.hdr = "HLG";
  } else if (/\bhdr\b/i.test(text)) {
    meta.hdr = "HDR";
  } else if (/\bsdr\b/i.test(text)) {
    meta.hdr = "SDR";
  }
  if (/\bav1\b/i.test(text)) {
    meta.codec = "AV1";
  } else if (/\b(h\.?265|x265|hevc)\b/i.test(text)) {
    meta.codec = "H.265";
  } else if (/\b(h\.?264|x264|avc)\b/i.test(text)) {
    meta.codec = "H.264";
  } else if (/\bvp9\b/i.test(text)) {
    meta.codec = "VP9";
  } else if (/\bxvid\b/i.test(text)) {
    meta.codec = "XviD";
  } else if (/\bdivx\b/i.test(text)) {
    meta.codec = "DivX";
  }
  if (/truehd[\s.]*7\.1|truehd.*atmos/i.test(text)) {
    meta.audio = "TrueHD 7.1";
  } else if (/atmos/i.test(text)) {
    meta.atmos = true;
  }
  if (!meta.audio) {
    if (/\bddp[\s.]*5\.1\b|eac3|dd\+[\s.]*5\.1/i.test(text)) {
      meta.audio = "DDP5.1";
    } else if (/\bdd5\.1\b|ac3[\s.]*5\.1|dolby[\s.]*digital[\s.]*5\.1/i.test(text)) {
      meta.audio = "DD5.1";
    } else if (/\bac3\b|dolby[\s.]*digital/i.test(text)) {
      meta.audio = "DD";
    } else if (/dts[\s-]*hd[\s.]*ma|dts[\s.]*x/i.test(text)) {
      meta.audio = "DTS-HD MA";
    } else if (/\bdts\b/i.test(text)) {
      meta.audio = "DTS";
    } else if (/\b7\.1\b/i.test(text)) {
      meta.audio = "7.1";
    } else if (/\b5\.1\b/i.test(text)) {
      meta.audio = "5.1";
    } else if (/\baac\b/i.test(text)) {
      meta.audio = "AAC";
    } else if (/\bopus\b/i.test(text)) {
      meta.audio = "Opus";
    } else if (/\bmp3\b/i.test(text)) {
      meta.audio = "MP3";
    }
  }
  if (/atmos/i.test(text)) {
    meta.atmos = true;
  }
  const langs = [];
  function has() {
    for (let i = 0; i < arguments.length; i++) {
      if (new RegExp("\\b" + arguments[i] + "\\b", "i").test(text)) {
        return true;
      }
    }
    return false;
  }
  if (/multi[\s._-]*audio/i.test(text)) {
    langs.push("Multi-Audio");
  } else if (/dual[\s._-]*audio|dual/i.test(text) && /hindi|hin/i.test(text)) {
    langs.push("Dual-Audio");
  } else if (/dual[\s._-]*audio/i.test(text)) {
    langs.push("Dual-Audio");
  }
  if (has("hindi", "hin")) langs.push("Hindi");
  if (has("tamil")) langs.push("Tamil");
  if (has("telugu")) langs.push("Telugu");
  if (has("malayalam")) langs.push("Malayalam");
  if (has("kannada")) langs.push("Kannada");
  if (has("bengali")) langs.push("Bengali");
  if (has("punjabi")) langs.push("Punjabi");
  if (has("korean", "kor")) langs.push("Korean");
  if (has("japanese", "jpn")) langs.push("Japanese");
  if (has("chinese", "chn")) langs.push("Chinese");
  if (has("spanish")) langs.push("Spanish");
  if (has("french")) langs.push("French");
  if (has("german")) langs.push("German");
  if (has("italian")) langs.push("Italian");
  if (has("russian")) langs.push("Russian");
  if (has("arabic")) langs.push("Arabic");
  if (has("english", "eng") && !langs.length) langs.push("English");
  if (/esub/i.test(text)) langs.push("ESub");
  meta.lang = langs.slice(0, 3).join(" + ");
  if (/remux/i.test(text)) {
    meta.source = "REMUX";
  } else if (/bluray|blu[\s._-]*ray|brrip|bdrip/i.test(text)) {
    meta.source = "BluRay";
  } else if (/web[\s._-]*dl/i.test(text)) {
    meta.source = "WEB-DL";
  } else if (/webrip|web[\s._-]*rip/i.test(text)) {
    meta.source = "WEBRip";
  } else if (/hdrip/i.test(text)) {
    meta.source = "HDRip";
  } else if (/hdtv/i.test(text)) {
    meta.source = "HDTV";
  } else if (/pdtv|sdtv|tvrip/i.test(text)) {
    meta.source = "TVRip";
  } else if (/dvdrip|dvdscr/i.test(text)) {
    meta.source = "DVDRip";
  } else if (/\bdvd\b/i.test(text)) {
    meta.source = "DVD";
  } else if (/cam|hdcam|telesync|telecine|\bts\b|\btc\b|\bscr\b/i.test(text)) {
    meta.source = "CAM";
  }
  if (/\.m3u8/i.test(text) || firstMatch(text, /hls/i)) {
    meta.container = "HLS";
  } else if (/\.mpd/i.test(text) || /\bdash\b/i.test(text)) {
    meta.container = "DASH";
  } else if (/\.mp4/i.test(text)) {
    meta.container = "MP4";
  } else if (/\.mkv/i.test(text)) {
    meta.container = "MKV";
  }
  return meta;
}

function headline(title, year, seasonEp) {
  const t = String(title || "Unknown").trim();
  if (seasonEp) {
    return t + " - (" + seasonEp + ")";
  }
  if (year) {
    return t + " (" + year + ")";
  }
  return t;
}

function seasonEpCode(season, episode) {
  if (season == null || episode == null) {
    return "";
  }
  return "S" + String(season).padStart(2, "0") + "E" + String(episode).padStart(2, "0");
}

function richTitle(provider, line1, meta, container) {
  const lines = [line1];
  const l2 = meta.quality + (meta.size ? " | " + meta.size : "") + " | " + (container || meta.container || "VIDEO");
  lines.push(l2);
  const l3parts = [];
  if (meta.hdr) l3parts.push(meta.hdr);
  if (meta.codec) l3parts.push(meta.codec);
  if (meta.dv && meta.hdr !== "DV") l3parts.push("DV");
  if (l3parts.length) lines.push(l3parts.join(" | "));
  const l4parts = [];
  if (meta.lang) l4parts.push(meta.lang);
  if (meta.audio || meta.atmos) {
    l4parts.push((meta.audio || "Audio") + (meta.atmos ? " +Atmos" : ""));
  }
  if (l4parts.length) lines.push(l4parts.join(" | "));
  if (meta.source) lines.push(meta.source);
  return { text: lines.join("\n"), providerTag: provider + " | " + meta.quality };
}

function richName(provider, meta) {
  const bits = [meta.quality];
  if (meta.audio) {
    bits.push(meta.audio + (meta.atmos ? "+Atmos" : ""));
  } else if (meta.lang) {
    bits.push(meta.lang);
  }
  return provider + " | " + bits.join(" | ");
}

function enrichStream(stream, raw, line1, opts) {
  if (!stream || stream._rich) {
    return stream;
  }
  const meta = parseMeta((raw || "") + (opts && opts.skipUrl ? "" : " " + (stream.url || "")));
  const rt = richTitle(stream.name, line1 || stream.title, meta, opts && opts.container);
  const copy = Object.assign({}, stream);
  delete copy.subtitles;
  copy.name = richName(stream.name, meta);
  copy.title = rt.text;
  copy.quality = meta.quality === "Auto" ? stream.quality || "Auto" : meta.quality;
  if (meta.size) {
    copy.size = meta.size;
  }
  if (meta.lang && !copy.language) {
    copy.language = meta.lang.split(" + ")[0];
  }
  copy._rank = meta.rank;
  copy._sizeMB = meta.sizeMB;
  copy._rich = true;
  return copy;
}

function presentStreams(streams, ctx) {
  const line1 = ctx && (ctx.title || ctx.originalTitle) ? headline(
    ctx.originalTitle || ctx.title,
    ctx.isTv ? null : ctx.year,
    ctx.isTv ? seasonEpCode(ctx.season, ctx.episode) : ""
  ) : null;
  const enriched = (streams || []).map(function (s) {
    if (!s || s._rich) {
      return s;
    }
    return enrichStream(s, (s.title || "") + " " + (s.quality || ""), line1 || s.title);
  });
  enriched.sort(function (a, b) {
    const r = (b._rank || 0) - (a._rank || 0);
    if (r !== 0) {
      return r;
    }
    return (b._sizeMB || 0) - (a._sizeMB || 0);
  });
  return enriched.map(function (s) {
    if (!s) {
      return s;
    }
    const copy = Object.assign({}, s);
    delete copy._rank;
    delete copy._sizeMB;
    delete copy._rich;
    delete copy.subtitles;
    return copy;
  });
}

var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64urlDecodeToBytes(s) {
  let std = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
  while (std.length % 4 !== 0) {
    std += "=";
  }
  const pad = std.endsWith("==") ? 2 : std.endsWith("=") ? 1 : 0;
  const out = [];
  for (let i = 0; i < std.length; i += 4) {
    const n = (B64.indexOf(std[i]) << 18) | (B64.indexOf(std[i + 1]) << 12) | ((B64.indexOf(std[i + 2]) & 63) << 6) | (B64.indexOf(std[i + 3]) & 63);
    out.push((n >> 16) & 255, (n >> 8) & 255, n & 255);
  }
  if (pad) {
    out.length -= pad;
  }
  return out;
}

function utf8Decode(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length;) {
    const c = bytes[i++];
    if (c < 0x80) {
      out += String.fromCharCode(c);
    } else if (c < 0xe0) {
      out += String.fromCharCode(((c & 31) << 6) | (bytes[i++] & 63));
    } else if (c < 0xf0) {
      out += String.fromCharCode(((c & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63));
    } else {
      let cp = ((c & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
    }
  }
  return out;
}

var AES_SBOX = new Uint8Array(256);

(function () {
  var p = 1, q = 1;
  do {
    p = (p ^ ((p << 1) & 255) ^ (p & 128 ? 27 : 0)) & 255;
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q &= 255;
    if (q & 128) {
      q ^= 9;
    }
    AES_SBOX[p] = (q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4) ^ 99) & 255;
  } while (p !== 1);
  AES_SBOX[0] = 99;
})();

function aesXtime(x) {
  return ((x << 1) ^ (x & 128 ? 27 : 0)) & 255;
}

function aesMul(a, b) {
  let r = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) {
      r ^= a;
    }
    const hi = a & 128;
    a = (a << 1) & 255;
    if (hi) {
      a ^= 27;
    }
    b >>= 1;
  }
  return r & 255;
}

function aesExpand(key) {
  const Nk = key.length / 4;
  const Nr = Nk + 6;
  const w = new Uint8Array((Nr + 1) * 16);
  w.set(key);
  let rcon = 1;
  for (let i = Nk; i < (Nr + 1) * 4; i++) {
    let t = [w[(i - 1) * 4], w[(i - 1) * 4 + 1], w[(i - 1) * 4 + 2], w[(i - 1) * 4 + 3]];
    if (i % Nk === 0) {
      t = [AES_SBOX[t[1]] ^ rcon, AES_SBOX[t[2]], AES_SBOX[t[3]], AES_SBOX[t[0]]];
      rcon = aesXtime(rcon);
    } else if (Nk > 6 && i % Nk === 4) {
      t = [AES_SBOX[t[0]], AES_SBOX[t[1]], AES_SBOX[t[2]], AES_SBOX[t[3]]];
    }
    for (let j = 0; j < 4; j++) {
      w[i * 4 + j] = w[(i - Nk) * 4 + j] ^ t[j];
    }
  }
  return { w: w, Nr: Nr };
}

function aesEncryptBlock(exp, block) {
  const w = exp.w;
  const Nr = exp.Nr;
  const s = block.slice();
  for (let i = 0; i < 16; i++) {
    s[i] ^= w[i];
  }
  for (let round = 1; round <= Nr; round++) {
    for (let k = 0; k < 16; k++) {
      s[k] = AES_SBOX[s[k]];
    }
    const t = s.slice();
    s[0] = t[0]; s[1] = t[5]; s[2] = t[10]; s[3] = t[15];
    s[4] = t[4]; s[5] = t[9]; s[6] = t[14]; s[7] = t[3];
    s[8] = t[8]; s[9] = t[13]; s[10] = t[2]; s[11] = t[7];
    s[12] = t[12]; s[13] = t[1]; s[14] = t[6]; s[15] = t[11];
    if (round !== Nr) {
      for (let c = 0; c < 4; c++) {
        const a0 = s[c * 4], a1 = s[c * 4 + 1], a2 = s[c * 4 + 2], a3 = s[c * 4 + 3];
        s[c * 4] = aesMul(a0, 2) ^ aesMul(a1, 3) ^ a2 ^ a3;
        s[c * 4 + 1] = a0 ^ aesMul(a1, 2) ^ aesMul(a2, 3) ^ a3;
        s[c * 4 + 2] = a0 ^ a1 ^ aesMul(a2, 2) ^ aesMul(a3, 3);
        s[c * 4 + 3] = aesMul(a0, 3) ^ a1 ^ a2 ^ aesMul(a3, 2);
      }
    }
    const base = round * 16;
    for (let b = 0; b < 16; b++) {
      s[b] ^= w[base + b];
    }
  }
  return s;
}

function ghash(H, aad, ct) {
  const Y = new Uint8Array(16);
  const absorb = function (data) {
    for (let off = 0; off < data.length; off += 16) {
      const blk = new Uint8Array(16);
      blk.set(data.subarray(off, Math.min(off + 16, data.length)));
      for (let i = 0; i < 16; i++) {
        Y[i] ^= blk[i];
      }
      const Z = new Uint8Array(16);
      const V = H.slice();
      for (let bit = 0; bit < 128; bit++) {
        if ((Y[bit >> 3] >> (7 - (bit & 7))) & 1) {
          for (let j = 0; j < 16; j++) {
            Z[j] ^= V[j];
          }
        }
        const lsb = V[15] & 1;
        for (let k = 15; k > 0; k--) {
          V[k] = (V[k] >> 1) | ((V[k - 1] & 1) << 7);
        }
        V[0] = V[0] >> 1;
        if (lsb) {
          V[0] ^= 225;
        }
      }
      Y.set(Z);
    }
  };
  absorb(aad || new Uint8Array(0));
  absorb(ct);
  const lenBlock = new Uint8Array(16);
  const aBits = (aad ? aad.length : 0) * 8;
  const cBits = ct.length * 8;
  const aHi = Math.floor(aBits / 4294967296), aLo = aBits >>> 0;
  const cHi = Math.floor(cBits / 4294967296), cLo = cBits >>> 0;
  lenBlock[0] = (aHi >>> 24) & 255; lenBlock[1] = (aHi >>> 16) & 255; lenBlock[2] = (aHi >>> 8) & 255; lenBlock[3] = aHi & 255;
  lenBlock[4] = (aLo >>> 24) & 255; lenBlock[5] = (aLo >>> 16) & 255; lenBlock[6] = (aLo >>> 8) & 255; lenBlock[7] = aLo & 255;
  lenBlock[8] = (cHi >>> 24) & 255; lenBlock[9] = (cHi >>> 16) & 255; lenBlock[10] = (cHi >>> 8) & 255; lenBlock[11] = cHi & 255;
  lenBlock[12] = (cLo >>> 24) & 255; lenBlock[13] = (cLo >>> 16) & 255; lenBlock[14] = (cLo >>> 8) & 255; lenBlock[15] = cLo & 255;
  absorb(lenBlock);
  return Y;
}

function aesGcmDecrypt(key, iv, dataWithTag, aad) {
  const exp = aesExpand(key);
  const H = aesEncryptBlock(exp, new Uint8Array(16));
  const tag = dataWithTag.subarray(dataWithTag.length - 16);
  const ct = dataWithTag.subarray(0, dataWithTag.length - 16);
  const J0 = new Uint8Array(16);
  J0.set(iv);
  J0[15] = 1;
  const out = new Uint8Array(ct.length);
  const counter = J0.slice();
  for (let off = 0; off < ct.length; off += 16) {
    for (let b = 15; b >= 0; b--) {
      if (++counter[b] & 255) {
        break;
      }
    }
    const ks = aesEncryptBlock(exp, counter);
    const n = Math.min(16, ct.length - off);
    for (let i = 0; i < n; i++) {
      out[off + i] = ct[off + i] ^ ks[i];
    }
  }
  const S = ghash(H, aad, ct);
  const ek = aesEncryptBlock(exp, J0);
  for (let m = 0; m < 16; m++) {
    if ((S[m] ^ ek[m]) !== tag[m]) {
      throw new Error("gcm tag mismatch");
    }
  }
  return out;
}

function decryptCinejoyPayload(gBuf, state) {
  const key = new Uint8Array(b64urlDecodeToBytes(state.responseKey));
  const aad = new Uint8Array(b64urlDecodeToBytes(state.aad));
  const plain = aesGcmDecrypt(key, gBuf.subarray(0, 12), gBuf.subarray(12), aad);
  return JSON.parse(utf8Decode(plain));
}

function enabled() {
  try {
    const s = globalThis.SCRAPER_SETTINGS || {};
    return s.cinejoy !== false;
  } catch (e) {
    return true;
  }
}

function normLang(lang, fallback) {
  var s = String(lang || "").toLowerCase().trim();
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

function resolvePlaylistUrl(uri, masterUrl) {
  if (!uri) return "";
  if (/^https?:\/\//i.test(uri)) return uri;
  try {
    var master = new URL(masterUrl);
    var resolved = new URL(uri, masterUrl);
    if (uri.indexOf("?") === -1 && master.search) {
      resolved.search = master.search;
    }
    return resolved.href;
  } catch (e) {
    return uri;
  }
}

function parseM3u8(text, baseUrl) {
  var variants = [];
  var audioTracks = [];
  var lines = String(text || "").split(/\r?\n/);
  var pending = null;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    if (line.indexOf("#EXT-X-STREAM-INF:") === 0) {
      pending = line;
      continue;
    }
    if (line.indexOf("#EXT-X-MEDIA:TYPE=AUDIO,") === 0) {
      var attrs = line.slice("#EXT-X-MEDIA:TYPE=AUDIO,".length);
      var uriMatch = /URI="([^"]+)"/.exec(attrs);
      if (uriMatch) {
        var nameMatch = /NAME="([^"]+)"/.exec(attrs);
        var langMatch = /LANGUAGE="([^"]+)"/.exec(attrs);
        var defMatch = /DEFAULT=(YES|NO)/.exec(attrs);
        var lang = langMatch ? normLang(langMatch[1]) : "unknown";
        audioTracks.push({
          url: resolvePlaylistUrl(uriMatch[1], baseUrl),
          lang: lang,
          label: nameMatch ? nameMatch[1] : (lang !== "unknown" ? lang.toUpperCase() : "Audio"),
          id: "cinejoy-audio-" + audioTracks.length,
          default: !!(defMatch && defMatch[1] === "YES")
        });
      }
      continue;
    }
    if (pending && line.charAt(0) !== "#") {
      var res = /RESOLUTION=\d+x(\d+)/i.exec(pending);
      var bw = /BANDWIDTH=(\d+)/i.exec(pending);
      var h = res ? parseInt(res[1], 10) : 0;
      var q = h ? (h >= 2160 ? "4K" : h + "p") : "Auto";
      variants.push({
        url: resolvePlaylistUrl(line, baseUrl),
        height: h,
        bandwidth: bw ? parseInt(bw[1], 10) : 0,
        quality: q
      });
      pending = null;
    }
  }
  variants.sort(function (a, b) {
    return (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0);
  });
  return { variants: variants, audioTracks: audioTracks };
}

function extractAudioTracksFromJson(obj, defaultLang) {
  var out = [];
  if (!obj || typeof obj !== "object") return out;
  var raw = obj.audioTracks || obj.audios || obj.audio || obj.dubs || [];
  if (!raw) return out;
  var list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "object") {
    Object.keys(raw).forEach(function (k) {
      var v = raw[k];
      if (typeof v === "string") {
        list.push({ url: v, label: k });
      } else if (v && typeof v === "object") {
        if (!v.label && !v.name) v.label = k;
        list.push(v);
      }
    });
  } else if (typeof raw === "string") {
    list.push({ url: raw });
  }
  var seen = {};
  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    if (!item) continue;
    var url = typeof item === "string" ? item : (item.url || item.file || item.src || item.link);
    if (!url || typeof url !== "string" || !/^https?:\/\//i.test(url)) continue;
    if (seen[url]) continue;
    seen[url] = true;
    var label = typeof item === "object" ? (item.label || item.name || item.language || item.lang || "") : "";
    var lang = normLang(typeof item === "object" ? (item.lang || item.language || label) : "", defaultLang);
    out.push({
      url: url,
      lang: lang,
      label: label || (lang !== "unknown" ? lang.toUpperCase() : "Audio"),
      id: "cinejoy-audio-json-" + out.length
    });
  }
  return out;
}

function expandPlaylistStream(playlistUrl, baseTitle, servLabel, playbackHeaders, ctx, jsonAudio) {
  return __async(this, null, function* () {
    var defaultLang = (ctx && ctx.originalLanguage) || "en";
    var fetchHeaders = Object.assign({ "User-Agent": UA }, playbackHeaders || {});
    try {
      var res = yield fetchWithTimeout(playlistUrl, { headers: fetchHeaders }, 5000);
      if (!res || !res.ok) {
        throw new Error("HTTP " + (res ? res.status : 0));
      }
      var text = yield res.text();
      var parsed = parseM3u8(text, playlistUrl);
      var mergedAudio = [];
      var seenAudio = {};
      (jsonAudio || []).concat(parsed.audioTracks || []).forEach(function (a) {
        if (!a || !a.url || seenAudio[a.url]) return;
        seenAudio[a.url] = true;
        mergedAudio.push(a);
      });
      var out = [];
      function buildOne(url, quality) {
        var extra = {};
        if (mergedAudio.length) {
          extra.audioTracks = mergedAudio;
        }
        var langCode = mergedAudio.length && mergedAudio[0].lang && mergedAudio[0].lang !== "unknown" ? mergedAudio[0].lang : defaultLang;
        extra.language = langCode;
        var title = baseTitle + " " + quality;
        var s = makeStream("Cinejoy", title, url, quality, playbackHeaders, extra);
        if (s) out.push(s);
      }
      if (parsed.variants.length > 0) {
        parsed.variants.forEach(function (v) {
          buildOne(v.url, v.quality);
        });
      } else {
        buildOne(playlistUrl, parseQuality(playlistUrl) || "Auto");
      }
      return out;
    } catch (e) {
      var fallbackExtra = {};
      if (jsonAudio && jsonAudio.length) {
        fallbackExtra.audioTracks = jsonAudio;
      }
      var fallback = makeStream("Cinejoy", baseTitle + " Auto", playlistUrl, parseQuality(playlistUrl) || "Auto", playbackHeaders, fallbackExtra);
      return fallback ? [fallback] : [];
    }
  });
}

function scrapeServer(srv, ctx, type, headers) {
  return __async(this, null, function* () {
    const out = [];
    try {
      const isTv = ctx.isTv;
      const name = srv && srv.name || srv;
      const servLabel = name ? String(name).charAt(0).toUpperCase() + String(name).slice(1) : name;
      const defaultLang = ctx.originalLanguage || "en";
      const playbackHeaders = { "User-Agent": UA, "Referer": CINEJOY_BASE + "/" };
      let target = CINEJOY_API + "/?title=" + encodeURIComponent(ctx.title) + "&type=" + type + "&year=" + (ctx.year || "") + "&imdb=" + (ctx.imdbId || "") + "&tmdb=" + (ctx.tmdbId || "") + "&server=" + encodeURIComponent(name);
      if (isTv) {
        target += "&season=" + ctx.season + "&episode=" + ctx.episode;
      }
      const encJson = JSON.parse(
        yield fetchText(MULTI_DECRYPT_API + "/enc-cinejoy?url=" + encodeURIComponent(target), {}, 6e3)
      );
      const result = encJson && encJson.result || encJson;
      if (!result || !result.data || !result.state) {
        return [];
      }
      const bodyBytes = b64urlDecodeToBytes(result.data);
      const gRes = yield fetchWithTimeout(CINEJOY_API + "/g", {
        method: "POST",
        headers: Object.assign({}, headers, { "Content-Type": "text/plain;charset=UTF-8" }),
        body: new Uint8Array(bodyBytes)
      }, 5e3);
      if (!gRes.ok) {
        throw new Error("HTTP " + gRes.status + " for " + CINEJOY_API + "/g");
      }
      const dec = decryptCinejoyPayload(new Uint8Array(yield gRes.arrayBuffer()), result.state);
      const streams = (dec && dec.data || {}).stream;
      if (!streams) {
        return [];
      }
      const dataObj = (dec && dec.data) || {};
      const list = Array.isArray(streams) ? streams : [streams];
      const tasks = [];
      list.forEach(function (st) {
        if (!st) return;
        var rawAudio = extractAudioTracksFromJson(st, defaultLang).concat(extractAudioTracksFromJson(dataObj, defaultLang));
        var seenA = {};
        rawAudio = rawAudio.filter(function (a) {
          if (!a || !a.url || seenA[a.url]) return false;
          seenA[a.url] = true;
          return true;
        });
        if (st.playlist) {
          tasks.push(expandPlaylistStream(
            st.playlist,
            "Cinejoy - " + servLabel + " [HLS]",
            servLabel,
            playbackHeaders,
            ctx,
            rawAudio
          ));
        }
        const quals = st.qualities || st.files || {};
        Object.keys(quals).forEach(function (k) {
          var u = quals[k];
          if (u && typeof u === "object") {
            u = u.url || u.file || u.src;
          }
          if (!u || String(u).indexOf("https") !== 0) return;
          const extra = {};
          if (rawAudio.length) {
            extra.audioTracks = rawAudio;
          }
          extra.language = rawAudio.length && rawAudio[0].lang ? rawAudio[0].lang : defaultLang;
          const s = makeStream("Cinejoy", "Cinejoy - " + servLabel + " " + k, u, parseQuality(k), playbackHeaders, extra);
          if (s) out.push(s);
        });
      });
      const resolvedArrays = yield Promise.all(tasks);
      resolvedArrays.forEach(function (arr) {
        arr.forEach(function (stream) {
          if (stream) out.push(stream);
        });
      });
    } catch (e) {
      return [];
    }
    return out;
  });
}

function scrape(ctx) {
  return __async(this, null, function* () {
    if (!enabled()) {
      return [];
    }
    if (!ctx.title) {
      return [];
    }
    const type = ctx.isTv ? "series" : "movie";
    const headers = {
      Accept: "*/*",
      Origin: CINEJOY_BASE,
      Referer: CINEJOY_BASE + "/",
      "User-Agent": UA
    };
    try {
      const serversJson = JSON.parse(yield fetchText(CINEJOY_API + "/servers", headers, 15e3));
      const servers = serversJson && serversJson.servers || [];
      if (!servers.length) {
        return [];
      }
      const lists = yield Promise.all(servers.slice(0, 6).map(function (srv) {
        const name = srv && srv.name || srv;
        return withTimeout(scrapeServer(srv, ctx, type, headers), 12e3, "cinejoy-" + name);
      }));
      return [].concat.apply([], lists);
    } catch (e) {
      console.log("[Streamline][cinejoy] " + e.message);
      return [];
    }
  });
}

// ============================================
// Main Export Function
// ============================================

/**
 * Fetch streams from Cinejoy for the given TMDB entry.
 * @param {string|number} tmdbId - TMDB identifier.
 * @param {string} mediaType - Media type ('movie' or 'tv').
 * @param {number} [season] - Season number for TV series.
 * @param {number} [episode] - Episode number for TV series.
 * @returns {Promise<Array<Object>>} Array of stream objects.
 */
function getStreams(tmdbId, mediaType, season, episode) {
  return __async(this, null, function* () {
    try {
      const ctx = yield buildCtx(tmdbId, mediaType, season, episode);
      const out = yield withTimeout(scrape(ctx), 20e3, "cinejoy");
      return presentStreams(dedupe(out), ctx);
    } catch (e) {
      console.log("[Streamline][cinejoy] " + (e && e.message));
      return [];
    }
  });
}

function onSettings() {
  return __async(this, null, function* () {
    return [];
  });
}

module.exports = { getStreams: getStreams, onSettings: onSettings };

(function () {
  function nuvioDecode(value) {
    try {
      return decodeURIComponent(value);
    } catch (e) {
      return value;
    }
  }

  function nuvioUrlParts(url) {
    var path = String(url || '').split('?')[0].split('#')[0];
    var segments = path.split('/').filter(Boolean).map(nuvioDecode);
    var parts = [];
    var tail = segments.slice(-3);
    for (var i = 0; i < tail.length; i++) {
      if (/(?:2160|1080|720|480|360)p|bluray|web[-. ]?dl|webrip|hdtv|remux|x264|x265|hevc|avc|aac|dts|ddp|hdr|atmos/i.test(tail[i])) {
        parts.push(tail[i]);
      }
    }
    var last = tail.length ? tail[tail.length - 1] : '';
    if (/\.(?:mkv|mp4|m4v|avi|mov|webm|ts|m2ts|m3u8|mpd|iso)$/i.test(last)) {
      parts.push(last);
    }
    return parts;
  }

  function nuvioText(stream) {
    var parts = [];
    if (stream.title) parts.push(String(stream.title));
    if (stream.description) parts.push(String(stream.description));
    if (stream.name) parts.push(String(stream.name));
    if (stream.filename) parts.push(String(stream.filename));
    if (stream.file) parts.push(String(stream.file));
    if (stream.url) parts = parts.concat(nuvioUrlParts(stream.url));
    return parts.join(' ');
  }

  function nuvioQuality(text) {
    var value = String(text || '').toLowerCase();
    if (/2160p|4k|uhd/.test(value)) return '4K';
    if (/1080p|fhd/.test(value)) return '1080p';
    if (/720p/.test(value)) return '720p';
    if (/480p/.test(value)) return '480p';
    if (/360p/.test(value)) return '360p';
    return 'HD';
  }

  function nuvioHasQuality(name) {
    return /\b(?:4k|2160p?|1080p?|720p?|480p?|360p?|hd|sd)\b/i.test(String(name || ''));
  }

  function nuvioHasSize(name) {
    return /(?:\d+(?:\.\d+)?\s*(?:TB|GB|MB|KB))/i.test(String(name || ''));
  }

  function nuvioSpecificQuality(text) {
    var match = String(text || '').match(/\b(?:4k|2160p?|1080p?|720p?|480p?|360p?)\b/i);
    return match ? nuvioQuality(match[0]) : '';
  }

  function nuvioLanguages(text) {
    var defs = [
      ['English', /\benglish\b/i, /\b(?:ENG|EN)\b/],
      ['Hindi', /\bhindi\b/i, /\bHIN\b/],
      ['Korean', /\bkorean\b/i, /\bKOR\b/],
      ['Japanese', /\bjapanese\b/i, /\b(?:JAP|JPN)\b/],
      ['Chinese', /\b(?:chinese|mandarin)\b/i, /\b(?:CHI|CHS|CHT)\b/],
      ['Spanish', /\b(?:spanish|castellano|latino)\b/i, /\b(?:SPA|LAT)\b/],
      ['French', /\bfrench\b/i, /\b(?:FRE|FRA)\b/],
      ['German', /\bgerman\b/i, /\b(?:GER|DEU)\b/],
      ['Italian', /\bitalian\b/i, /\bITA\b/],
      ['Portuguese', /\bportuguese\b/i, /\bPOR\b/],
      ['Russian', /\brussian\b/i, /\bRUS\b/],
      ['Arabic', /\barabic\b/i, /\bARA\b/],
      ['Turkish', /\bturkish\b/i, /\b(?:TUR|TR)\b/],
      ['Thai', /\bthai\b/i, /\bTHA\b/],
      ['Tamil', /\btamil\b/i, /\bTAM\b/],
      ['Telugu', /\btelugu\b/i, /\bTEL\b/],
      ['Malayalam', /\bmalayalam\b/i, /\bMAL\b/],
      ['Kannada', /\bkannada\b/i, /\bKAN\b/],
      ['Bengali', /\bbengali\b/i, /\bBEN\b/],
      ['Punjabi', /\bpunjabi\b/i, /\bPUN\b/],
      ['Vietnamese', /\bvietnamese\b/i, /\bVIE\b/],
      ['Indonesian', /\bindonesian\b/i, /\bIND\b/],
      ['Filipino', /\b(?:filipino|tagalog)\b/i, /\bFIL\b/],
      ['Dutch', /\bdutch\b/i, /\b(?:DUT|NLD)\b/],
      ['Polish', /\bpolish\b/i, /\b(?:POL|PL)\b/],
      ['Swedish', /\bswedish\b/i, /\bSWE\b/],
      ['Norwegian', /\bnorwegian\b/i, /\bNOR\b/],
      ['Danish', /\bdanish\b/i, /\bDAN\b/],
      ['Finnish', /\bfinnish\b/i, /\bFIN\b/],
      ['Greek', /\bgreek\b/i, /\b(?:GRE|ELL)\b/],
      ['Hebrew', /\bhebrew\b/i, /\bHEB\b/],
      ['Ukrainian', /\bukrainian\b/i, /\bUKR\b/],
      ['Czech', /\bczech\b/i, /\b(?:CZE|CES)\b/],
      ['Hungarian', /\bhungarian\b/i, /\bHUN\b/],
      ['Romanian', /\bromanian\b/i, /\b(?:RUM|RON)\b/],
      ['Malay', /\bmalay\b/i, /\b(?:MAY|MSA)\b/],
      ['Persian', /\bpersian\b/i, /\b(?:PER|FAS)\b/]
    ];
    var out = [];
    for (var i = 0; i < defs.length; i++) {
      if ((defs[i][1].test(text) || defs[i][2].test(text)) && out.indexOf(defs[i][0]) === -1) {
        out.push(defs[i][0]);
      }
    }
    return out;
  }

  function nuvioFlag(name) {
    return "";
  }

  function nuvioLanguageFromCode(code) {
    var names = {
      en: 'English', eng: 'English', ko: 'Korean', kor: 'Korean', ja: 'Japanese', jpn: 'Japanese',
      zh: 'Chinese', chi: 'Chinese', hi: 'Hindi', hin: 'Hindi', es: 'Spanish', spa: 'Spanish',
      fr: 'French', fre: 'French', fra: 'French', de: 'German', ger: 'German', deu: 'German',
      it: 'Italian', ita: 'Italian', pt: 'Portuguese', por: 'Portuguese', ru: 'Russian', rus: 'Russian',
      ar: 'Arabic', ara: 'Arabic', tr: 'Turkish', tur: 'Turkish', th: 'Thai', tha: 'Thai',
      ta: 'Tamil', tam: 'Tamil', te: 'Telugu', tel: 'Telugu', ml: 'Malayalam', mal: 'Malayalam',
      kn: 'Kannada', kan: 'Kannada', id: 'Indonesian', ind: 'Indonesian', tl: 'Filipino', fil: 'Filipino',
      vi: 'Vietnamese', vie: 'Vietnamese', nl: 'Dutch', dut: 'Dutch', nld: 'Dutch',
      pl: 'Polish', pol: 'Polish', sv: 'Swedish', swe: 'Swedish', da: 'Danish', dan: 'Danish',
      no: 'Norwegian', nor: 'Norwegian', fi: 'Finnish', fin: 'Finnish', el: 'Greek', gre: 'Greek',
      ell: 'Greek', he: 'Hebrew', heb: 'Hebrew', uk: 'Ukrainian', ukr: 'Ukrainian',
      cs: 'Czech', cze: 'Czech', ces: 'Czech', hu: 'Hungarian', hun: 'Hungarian',
      ro: 'Romanian', rum: 'Romanian', ron: 'Romanian', ms: 'Malay', may: 'Malay', msa: 'Malay',
      fa: 'Persian', per: 'Persian', fas: 'Persian'
    };
    return names[String(code || '').toLowerCase()] || '';
  }

  function nuvioLanguage(text, langs) {
    var dual = /\bdual[-. ]?audio\b/i.test(text) || /\bDUAL\b/.test(text) || (/\bdual\b/i.test(text) && langs.length >= 2);
    var multi = /\bmulti[-. ]?audio\b/i.test(text) || /\bMULTI\b/.test(text) || (/\bmulti\b/i.test(text) && langs.length >= 2);
    var prefix = dual ? 'Dual Audio' : (multi ? 'Multi-Audio' : '');
    if (langs.length > 3) return prefix || 'Multi-Audio';
    var list = langs.slice(0, 3).map(function (name) {
      return name;
    }).join(' + ');
    if (prefix && list) return prefix + ' (' + list + ')';
    if (prefix) return prefix;
    return list;
  }

  function nuvioSize(stream, text) {
    var match = String(stream.size || '').match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
    if (!match) match = String(text || '').match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
    return match ? match[1] + ' ' + match[2].toUpperCase() : '';
  }

  function nuvioParse(text) {
    var info = {
      quality: nuvioQuality(text),
      source: '',
      codec: '',
      bitDepth: '',
      hdr: '',
      audio: '',
      subs: '',
      container: '',
      language: '',
      languages: []
    };

    if (/\bremux\b/i.test(text)) info.source = /\b(?:bluray|blu-ray|bdrip|brrip|bdremux)\b/i.test(text) ? 'BluRay REMUX' : 'REMUX';
    else if (/\b(?:bluray|blu-ray|bdrip|brrip|bdremux)\b/i.test(text)) info.source = 'BluRay';
    else if (/\bweb[-. ]?dl\b/i.test(text)) info.source = 'WEB-DL';
    else if (/\bweb[-. ]?rip\b/i.test(text)) info.source = 'WEBRip';
    else if (/\bhdtv\b/i.test(text)) info.source = 'HDTV';
    else if (/\b(?:dvdrip|dvdscr)\b/i.test(text)) info.source = 'DVDRip';
    else if (/\b(?:hdcam|camrip|cam-?rip|telesync|telecine)\b/i.test(text)) info.source = 'CAM';

    if (/\bav1\b/i.test(text)) info.codec = 'AV1';
    else if (/\b(?:hevc|x265|h\.?265)\b/i.test(text)) info.codec = 'HEVC';
    else if (/\b(?:x264|h\.?264|avc)\b/i.test(text)) info.codec = 'H.264';
    else if (/\bvp9\b/i.test(text)) info.codec = 'VP9';
    else if (/\b(?:xvid|divx)\b/i.test(text)) info.codec = 'XviD';
    else if (/\bmpeg-?2\b/i.test(text)) info.codec = 'MPEG-2';

    if (/\b10[ .-]?bit\b/i.test(text)) info.bitDepth = '10-bit';
    else if (/\b8[ .-]?bit\b/i.test(text)) info.bitDepth = '8-bit';

    if (/\b(?:dolby[ ._-]?vision|dovi)\b/i.test(text) || /[._-]dv[._-]/i.test(text)) info.hdr = 'DV';
    else if (/\bhdr10\+\b/i.test(text)) info.hdr = 'HDR10+';
    else if (/\bhdr10\b/i.test(text)) info.hdr = 'HDR10';
    else if (/\bhdr\b/i.test(text)) info.hdr = 'HDR';
    else if (/\bhlg\b/i.test(text)) info.hdr = 'HLG';

    var channels = '';
    if (/\b7[ .]1\b/i.test(text)) channels = '7.1';
    else if (/\b5[ .]1\b/i.test(text)) channels = '5.1';
    else if (/\b2[ .]0\b/i.test(text)) channels = '2.0';
    var atmos = /\batmos\b/i.test(text);
    if (/\btruehd\b/i.test(text)) info.audio = 'TrueHD' + (channels ? ' ' + channels : '');
    else if (/\bdts[-. ]?hd(?:\s*ma)?\b/i.test(text)) info.audio = 'DTS-HD MA' + (channels ? ' ' + channels : '');
    else if (/\bdts[-. ]?x\b/i.test(text)) info.audio = 'DTS:X' + (channels ? ' ' + channels : '');
    else if (/\bdts\b/i.test(text)) info.audio = 'DTS' + (channels ? ' ' + channels : '');
    else if (/\b(?:ddp|dd\+|eac3)\b/i.test(text)) info.audio = 'DDP' + (channels ? ' ' + channels : '');
    else if (/\b(?:dd|ac3|dolby[ .]?digital)\b/i.test(text)) info.audio = 'DD' + (channels ? ' ' + channels : '');
    else if (/\baac\b/i.test(text)) info.audio = 'AAC' + (channels ? ' ' + channels : '');
    else if (/\bopus\b/i.test(text)) info.audio = 'Opus' + (channels ? ' ' + channels : '');
    else if (/\bflac\b/i.test(text)) info.audio = 'FLAC' + (channels ? ' ' + channels : '');
    else if (/\bmp3\b/i.test(text)) info.audio = 'MP3';
    if (atmos && info.audio && info.audio.indexOf('Atmos') === -1) info.audio += ' Atmos';
    else if (atmos && !info.audio) info.audio = 'Atmos';

    if (/\b(?:multi[- ]?sub|softsub|hardsub|subbed)\b/i.test(text)) info.subs = 'Multi-Sub';
    else if (/\bsubs?\b/i.test(text)) info.subs = 'Sub';
    if (/\b(?:dubbed|dub)\b/i.test(text)) info.subs = info.subs ? info.subs + ' + Dub' : 'Dub';

    var ext = String(text || '').match(/\.(mkv|mp4|m4v|avi|mov|webm|ts|m2ts|m3u8|mpd|iso)$/i);
    if (ext) {
      var container = ext[1].toUpperCase();
      if (container === 'M3U8') container = 'HLS';
      else if (container === 'MPD') container = 'DASH';
      info.container = container;
    }

    info.languages = nuvioLanguages(text);
    info.language = nuvioLanguage(text, info.languages);
    return info;
  }

  function nuvioEscape(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function nuvioName(stream, provider, quality, size) {
    var name = String(stream.name || stream.title || '').trim();
    if (!name) name = provider;
    var invisible = name.match(/^[\u200b-\u200f\ufeff]+/);
    var prefix = invisible ? invisible[0] : '';
    if (invisible) name = name.slice(prefix.length);
    var hasProvider = new RegExp('(^|[^a-z0-9])' + nuvioEscape(provider) + '([^a-z0-9]|$)', 'i').test(name);
    if (!hasProvider && name.length < 40) name = provider + ' - ' + name;
    if (quality && quality !== 'HD') {
      var existingQuality = nuvioSpecificQuality(name);
      if (!existingQuality) {
        if (/\b(?:HD|SD)\b/i.test(name)) name = name.replace(/\b(?:HD|SD)\b/i, quality);
        if (!nuvioSpecificQuality(name)) name += ' - ' + quality;
      } else if (existingQuality !== quality) {
        name = name.replace(/\b(?:4k|2160p?|1080p?|720p?|480p?|360p?)\b/i, quality);
      }
    }
    if (size && !nuvioHasSize(name)) name += ' - ' + size;
    return prefix + name;
  }

  function nuvioDetails(info, size) {
    var line1 = [];
    if (info.source) line1.push('Source: ' + info.source);
    if (info.codec) line1.push('Codec: ' + info.codec);
    if (info.bitDepth) line1.push('Depth: ' + info.bitDepth);
    if (info.hdr) line1.push('HDR: ' + info.hdr);
    var line2 = [];
    if (info.audio) line2.push('Audio: ' + info.audio);
    if (size) line2.push('Size: ' + size);
    if (info.container) line2.push('Container: ' + info.container);
    var line3 = [];
    if (info.languages && info.languages.length) line3.push('Language: ' + info.language);
    return [line1.join(' | '), line2.join(' | '), line3.join(' | ')].filter(Boolean).join('\n');
  }

  function nuvioEnrich(stream, provider) {
    if (!stream || typeof stream !== 'object' || stream._nuvioFormatted) return stream;
    var text = nuvioText(stream);
    var info = nuvioParse(text);
    var size = nuvioSize(stream, text);
    var quality = info.quality;
    if (quality === 'HD' && stream.quality) quality = nuvioQuality(stream.quality);
    var language = info.language || (typeof stream.language === 'string' ? stream.language.trim() : '');
    var name = nuvioName(stream, provider, quality, size);
    var rich = String(stream.description || stream.title || '').trim();
    var richLike = rich.indexOf('\n') !== -1 && rich.indexOf('Source:') !== -1;
    var details = richLike ? rich : nuvioDetails(info, size);
    if (!details && !richLike) {
      var fallback = [];
      var typeText = String(stream.type || '') + ' ' + String(stream.url || '');
      var container = info.container;
      if (!container) {
        if (/hls|m3u8/i.test(typeText)) container = 'HLS';
        else if (/dash|mpd/i.test(typeText)) container = 'DASH';
      }
      if (container) fallback.push('Container: ' + container);
      var streamLang = typeof stream.language === 'string' ? stream.language.trim() : '';
      var langLabel = info.language || nuvioLanguageFromCode(streamLang) || streamLang;
      if (langLabel && !(info.languages && info.languages.length)) {
        fallback.push('Language: ' + langLabel);
      }
      details = fallback.join('\n');
    }
    var copy = {};
    for (var key in stream) {
      if (Object.prototype.hasOwnProperty.call(stream, key)) copy[key] = stream[key];
    }
    delete copy.subtitles;
    copy.name = name;
    if (richLike) {
      copy.quality = '';
    } else if (quality && quality !== 'HD') {
      copy.quality = quality;
    } else if (!copy.quality) {
      copy.quality = quality;
    }
    if (details) copy.size = details;
    else if (size) copy.size = size;
    var hasLangLine = details && details.indexOf('Language:') !== -1;
    if (richLike || hasLangLine) {
      copy.language = '';
    } else if (language) {
      copy.language = language;
    }
    copy._nuvioFormatted = true;
    return copy;
  }

  function nuvioRank(stream) {
    var text = String(stream.quality || '') + ' ' + String(stream.name || '');
    if (/8k|4320/.test(text)) return 4320;
    var quality = nuvioQuality(text);
    if (quality === '4K') return 2160;
    if (quality === '1080p') return 1080;
    if (quality === '720p') return 720;
    if (quality === '480p') return 480;
    if (quality === '360p') return 360;
    return 0;
  }

  function nuvioMB(stream) {
    var match = String(stream.size || '').match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i) || String(stream.name || '').match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
    if (!match) return 0;
    var value = parseFloat(match[1]);
    var unit = match[2].toUpperCase();
    if (unit === 'TB') return value * 1024 * 1024;
    if (unit === 'GB') return value * 1024;
    if (unit === 'MB') return value;
    return value / 1024;
  }

  function nuvioEnrichStreams(rows, provider) {
    if (!Array.isArray(rows)) return rows;
    var indexed = rows.map(function (row, index) {
      return { stream: nuvioEnrich(row, provider), index: index };
    });
    indexed.sort(function (a, b) {
      var ra = nuvioRank(a.stream);
      var rb = nuvioRank(b.stream);
      if (ra !== rb) return rb - ra;
      var sa = nuvioMB(a.stream);
      var sb = nuvioMB(b.stream);
      if (sa !== sb) return sb - sa;
      return a.index - b.index;
    });
    return indexed.map(function (item) {
      var s = item.stream;
      if (s) delete s.subtitles;
      return s;
    });
  }

  try {
    var nuvioProviderName = "Cinejoy";
    var nuvioExports = (typeof module !== 'undefined' && module.exports) ? module.exports : null;
    if (nuvioExports && typeof nuvioExports.getStreams === 'function') {
      var nuvioBase = nuvioExports;
      var nuvioWrapped = Object.create(nuvioBase);
      Object.defineProperty(nuvioWrapped, 'getStreams', {
        value: function (tmdbId, mediaType, season, episode) {
          return Promise.resolve(nuvioBase.getStreams.call(nuvioBase, tmdbId, mediaType, season, episode)).then(function (rows) {
            return nuvioEnrichStreams(rows, nuvioProviderName);
          });
        },
        enumerable: true,
        configurable: true,
        writable: true
      });
      module.exports = nuvioWrapped;
    } else if (typeof globalThis !== 'undefined' && typeof globalThis.getStreams === 'function') {
      var nuvioGlobalBase = globalThis.getStreams;
      globalThis.getStreams = function (tmdbId, mediaType, season, episode) {
        return Promise.resolve(nuvioGlobalBase.call(globalThis, tmdbId, mediaType, season, episode)).then(function (rows) {
          return nuvioEnrichStreams(rows, nuvioProviderName);
        });
      };
    }
  } catch (e) {}
})();

(function nuvioImdbBootstrap() {
  var keys = [];
  try { if (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) keys.push(TMDB_API_KEY); } catch (e) {}
  try { if (typeof TMDB_KEY !== "undefined" && TMDB_KEY) keys.push(TMDB_KEY); } catch (e) {}
  try { if (typeof tmdbApiKey !== "undefined" && tmdbApiKey) keys.push(tmdbApiKey); } catch (e) {}
  try {
    if (typeof require === "function") {
      var envTmdbKey = require("../utils/tmdbKey").getTmdbApiKey();
      if (envTmdbKey && keys.indexOf(envTmdbKey) === -1) keys.push(envTmdbKey);
    }
  } catch (e) {}

  function tmdbJson(url) {
    return fetch(url).then(function (res) {
      return res && res.ok && res.json ? res.json() : null;
    }).catch(function () { return null; });
  }

  function tmdbFind(imdb, type) {
    var index = 0;
    function attempt() {
      if (index >= keys.length) return Promise.resolve(null);
      var url = "https://api.themoviedb.org/3/find/" + encodeURIComponent(imdb) +
        "?api_key=" + encodeURIComponent(keys[index++]) + "&external_source=imdb_id";
      return tmdbJson(url).then(function (data) {
        if (!data) return attempt();
        var rows = type === "tv" ? data.tv_results : data.movie_results;
        return rows && rows[0] && rows[0].id ? String(rows[0].id) : null;
      });
    }
    return attempt();
  }

  function wrap(fn) {
    if (typeof fn !== "function" || fn.__nuvioImdbWrapped) return fn;
    function wrapped(id, mediaType, season, episode) {
      var value = String(id == null ? "" : id).trim();
      if (!/^tt\d+$/i.test(value) || typeof fetch !== "function") return fn.apply(this, arguments);
      var type = /^(tv|series|show|anime|tvshow|tv_show)$/i.test(String(mediaType || "")) ? "tv" : "movie";
      var self = this;
      return tmdbFind(value, type).then(function (tmdbId) {
        return tmdbId ? fn.call(self, tmdbId, mediaType, season, episode) : [];
      });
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
  var CONCURRENCY = 6;
  var PROBE_TIMEOUT = 3000;
  var BUDGET = 6000;
  var DEAD_STATUS = { 404: 1, 410: 1, 451: 1 };
  var MEDIA_URL = /\.(?:m3u8|mpd|mp4|mkv|m4v|webm|ts|m2ts|avi|mov)(?:$|[?#])/i;

  function isHttp(url) {
    return /^https?:\/\//i.test(String(url || ""));
  }

  function isLocal(url) {
    return /^https?:\/\/(?:localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(String(url || ""));
  }

  function streamHeaders(stream) {
    var out = {};
    var source = stream && (stream.headers ||
      (stream.behaviorHints && stream.behaviorHints.proxyHeaders && stream.behaviorHints.proxyHeaders.request) ||
      (stream.proxyHeaders && stream.proxyHeaders.request));
    if (source && typeof source === "object" && !Array.isArray(source)) {
      for (var key in source) {
        if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
        var value = source[key];
        if (typeof value === "string" && value.trim()) out[key] = value;
      }
    }
    if (!out["User-Agent"] && !out["user-agent"]) {
      out["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    }
    return out;
  }

  function request(url, headers, method) {
    if (typeof fetch !== "function") return Promise.resolve(0);
    var copy = {};
    for (var name in headers) {
      if (Object.prototype.hasOwnProperty.call(headers, name)) copy[name] = headers[name];
    }
    if (method === "GET") copy.Range = "bytes=0-1";
    var opts = { method: method, headers: copy, redirect: "follow" };
    var controller = null;
    var timer = null;
    try {
      if (typeof AbortController === "function") {
        controller = new AbortController();
        opts.signal = controller.signal;
      }
    } catch (e) {}
    if (controller && typeof setTimeout === "function") {
      timer = setTimeout(function () {
        try { controller.abort(); } catch (e) {}
      }, PROBE_TIMEOUT);
    }
    return fetch(url, opts).then(function (res) {
      if (timer) clearTimeout(timer);
      if (method === "GET" && res && res.body && typeof res.body.cancel === "function") {
        try {
          var cancelled = res.body.cancel();
          if (cancelled && typeof cancelled.catch === "function") cancelled.catch(function () {});
        } catch (e) {}
      }
      return res ? Number(res.status) || 0 : 0;
    }).catch(function () {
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
    var url = String(stream && stream.url || "");
    if (!isHttp(url) || isLocal(url)) return Promise.resolve("unknown");
    var headers = streamHeaders(stream);
    return request(url, headers, "HEAD").then(function (headStatus) {
      if (verdict(headStatus, url) === "live") return "live";
      return request(url, headers, "GET").then(function (getStatus) {
        if (verdict(getStatus, url) === "live") return "live";
        if (verdict(headStatus, url) === "dead" || verdict(getStatus, url) === "dead") return "dead";
        if (!headStatus && !getStatus) return "unknown";
        return "unknown";
      });
    });
  }

  function filterRows(rows) {
    if (!Array.isArray(rows) || !rows.length) return Promise.resolve(rows);
    var verdicts = new Array(rows.length);
    var cache = {};
    var next = 0;
    var active = 0;
    var done = 0;
    var finished = false;
    var timer = null;

    return new Promise(function (resolve) {
      function finish() {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        var out = [];
        for (var i = 0; i < rows.length; i++) {
          if (verdicts[i] !== "dead") out.push(rows[i]);
        }
        resolve(out);
      }
      if (typeof setTimeout === "function") timer = setTimeout(finish, BUDGET);
      function launch() {
        while (active < CONCURRENCY && next < rows.length) {
          (function (index) {
            var row = rows[index];
            var key = String(row && row.url || "");
            if (!cache[key]) {
              try { cache[key] = probe(row); } catch (e) { cache[key] = Promise.resolve("unknown"); }
            }
            active++;
            cache[key].then(function (value) {
              verdicts[index] = value;
            }, function () {
              verdicts[index] = "unknown";
            }).then(function () {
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
      var self = this;
      var args = arguments;
      var result;
      try {
        result = fn.apply(self, args);
      } catch (e) {
        return Promise.resolve([]);
      }
      return Promise.resolve(result).then(function (rows) {
        return filterRows(rows);
      }, function () {
        return [];
      });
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