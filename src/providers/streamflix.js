/**
 * @file Streamflix provider module (vixsrc HLS provider).
 * @module providers/streamflix
 * Exports: { getStreams, parseEmbed, parseMaster }
 *
 * Flow:
 *   /api/{movie/<tmdb> | tv/<tmdb>/<season>/<episode>}  -> embed path + token
 *   /embed/<video>?token=...                           -> playlist id + token
 *   /playlist/<id>?token=...&expires=...&h=1&lang=en   -> HLS master
 *
 * Enhancements:
 *   - Fetch original language from TMDB (with in-memory cache)
 *   - Parse HLS master playlist: variants (all qualities), audioTracks, subtitles
 *   - Return one stream per quality variant with language, dub, audioTracks, subtitles
 *   - Proper behaviorHints.notWebReady + proxyHeaders for Referer/UA
 *   - Fallback to master playlist stream if parsing fails
 *
 * Runtime notes (Nuvio / QuickJS):
 *   - Promise-chain based (no async/await)
 *   - Only fetch assumed; no Node built-ins
 *   - Fail soft: any error returns []
 */

var PROVIDER_NAME = "Streamflix";
var BASE = "https://vixsrc.to";
var LANG = "en";
var UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

var TMDB_API_KEY =
  (typeof require === "function" ? require("../utils/tmdbKey").getTmdbApiKey() : "");

var tmdbLangCache = {};

function log(message) {
  try {
    console.log("[Streamflix] " + message);
  } catch (e) {}
}

function warn(message) {
  try {
    console.error("[Streamflix] " + message);
  } catch (e) {}
}

function buildHeaders(referer) {
  var headers = {
    "User-Agent": UA,
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "X-Requested-With": "XMLHttpRequest",
  };
  if (referer) {
    headers["Referer"] = referer;
  }
  return headers;
}

function request(url, referer) {
  var options = { headers: buildHeaders(referer) };
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    try {
      options.signal = AbortSignal.timeout(20000);
    } catch (e) {}
  }
  return fetch(url, options).then(function (response) {
    return response.text().then(function (text) {
      return { status: response.status, ok: response.ok, text: text };
    });
  });
}

function getJson(url, referer) {
  return request(url, referer).then(function (response) {
    if (!response.ok) {
      var error = new Error("HTTP " + response.status + " for " + url);
      error.status = response.status;
      throw error;
    }
    try {
      return JSON.parse(response.text);
    } catch (e) {
      throw new Error("Invalid JSON from " + url);
    }
  });
}

// --- Language helpers -------------------------------------------------------

function guessLanguage(label, fallback) {
  var l = String(label || "").toLowerCase().trim();
  if (/укра|ukrain|укр|\bua\b/.test(l)) return "uk";
  if (/english|англ|\ben\b/.test(l)) return "en";
  if (/рус|russ|рос|російськ/.test(l)) return "ru";
  if (/italian|italiano|\bit\b/.test(l)) return "it";
  if (/spanish|español|\bes\b/.test(l)) return "es";
  if (/french|français|\bfr\b/.test(l)) return "fr";
  if (/german|deutsch|\bde\b/.test(l)) return "de";
  if (/portuguese|português|\bpt\b/.test(l)) return "pt";
  if (/japanese|日本語|\bja\b/.test(l)) return "ja";
  if (/korean|한국어|\bko\b/.test(l)) return "ko";
  if (/chinese|中文|\bzh\b/.test(l)) return "zh";
  if (/hindi|हिन्दी|\bhi\b/.test(l)) return "hi";
  if (/arabic|العربية|\bar\b/.test(l)) return "ar";
  if (fallback) return String(fallback).toLowerCase().slice(0, 2);
  return "en";
}

function buildDisplayLabel(dubLabel, langCode) {
  var code = String(langCode || "en").toUpperCase();
  var raw = String(dubLabel || "").trim();
  if (!raw) return "Original (" + code + ")";
  if (/^\(UA\)/i.test(raw)) return raw;
  if (code === "UK") return "(UA) " + raw;
  if (raw.toUpperCase().indexOf("(" + code + ")") >= 0) return raw;
  return raw + " (" + code + ")";
}

// --- TMDB original language -------------------------------------------------

function getOriginalLanguage(tmdbId, mediaType) {
  var kind = mediaType === "tv" || mediaType === "series" ? "tv" : "movie";
  var cacheKey = kind + ":" + tmdbId;
  if (tmdbLangCache[cacheKey]) {
    return Promise.resolve(tmdbLangCache[cacheKey]);
  }
  var url =
    "https://api.themoviedb.org/3/" +
    kind +
    "/" +
    encodeURIComponent(String(tmdbId)) +
    "?api_key=" +
    TMDB_API_KEY;
  return fetch(url)
    .then(function (r) {
      return r.json();
    })
    .then(function (data) {
      var lang =
        data && data.original_language
          ? String(data.original_language).toLowerCase()
          : "en";
      tmdbLangCache[cacheKey] = lang;
      return lang;
    })
    .catch(function () {
      return "en";
    });
}

// --- embed page parsing -----------------------------------------------------

function after(text, marker) {
  var index = text.indexOf(marker);
  return index < 0 ? "" : text.slice(index + marker.length);
}

function before(text, marker) {
  var index = text.indexOf(marker);
  return index < 0 ? "" : text.slice(0, index);
}

function parseEmbed(page) {
  var videoRegion = after(page, "window.video = {");
  var videoId = before(after(videoRegion, "id: '"), "',").trim();

  var masterRegion = after(page, "window.masterPlaylist");
  var token = before(after(masterRegion, "'token': '"), "',").trim();
  var expires = before(after(masterRegion, "'expires': '"), "',").trim();

  var urlPart =
    masterRegion.indexOf("url:") >= 0
      ? before(after(masterRegion, "url:"), ",")
      : "";
  var hasB = urlPart.indexOf("b=1") >= 0;
  var canFhd = page.indexOf("window.canPlayFHD = true") >= 0;

  return {
    videoId: videoId,
    token: token,
    expires: expires,
    hasB: hasB,
    canFhd: canFhd,
  };
}

function playlistQuery(parsed) {
  var parts = [
    "token=" + encodeURIComponent(parsed.token),
    "expires=" + encodeURIComponent(parsed.expires),
  ];
  if (parsed.hasB) parts.push("b=1");
  if (parsed.canFhd) parts.push("h=1");
  parts.push("lang=" + encodeURIComponent(LANG));
  return parts.join("&");
}

// --- URL resolver -----------------------------------------------------------

function resolveUrl(uri, base) {
  if (!uri) return uri;
  if (/^https?:\/\//i.test(uri)) return uri;
  try {
    if (typeof URL !== "undefined" && typeof URL === "function") {
      return new URL(uri, base).href;
    }
  } catch (e) {}
  if (!base) return uri;
  var baseNoQuery = String(base).split("?")[0];
  if (uri.charAt(0) === "/") {
    var m = baseNoQuery.match(/^https?:\/\/[^\/]+/);
    return m ? m[0] + uri : baseNoQuery + uri;
  }
  var dir = baseNoQuery.substring(0, baseNoQuery.lastIndexOf("/") + 1);
  return dir + uri;
}

// --- master playlist parser (variants + audio + subtitles) ------------------

function parseMaster(text, playlistUrl) {
  var variants = [];
  var audio = [];
  var subtitles = [];
  var lines = String(text || "").split(/\r?\n/);
  var pending = null;
  var idx = 0;

  for (var i = 0; i < lines.length; i++) {
    var raw = lines[i];
    var line = raw.trim();
    if (!line) continue;

    if (line.indexOf("#EXT-X-STREAM-INF") === 0) {
      pending = line;
      continue;
    }

    if (line.indexOf("#EXT-X-MEDIA:TYPE=AUDIO,") === 0) {
      var aAttrs = line.slice("#EXT-X-MEDIA:TYPE=AUDIO,".length);
      var aUri = /URI="([^"]+)"/.exec(aAttrs);
      if (aUri) {
        var aName = /NAME="([^"]+)"/.exec(aAttrs);
        var aLang = /LANGUAGE="([^"]+)"/.exec(aAttrs);
        var aDefault = /DEFAULT=(YES|NO)/.exec(aAttrs);
        audio.push({
          url: resolveUrl(aUri[1], playlistUrl),
          lang: aLang ? aLang[1].toLowerCase().substring(0, 2) : "unknown",
          label: aName ? aName[1] : "Audio",
          id: "vixsrc-audio-" + audio.length,
          default: !!(aDefault && aDefault[1] === "YES"),
        });
      }
      continue;
    }

    if (line.indexOf("#EXT-X-MEDIA:TYPE=SUBTITLES,") === 0) {
      var sAttrs = line.slice("#EXT-X-MEDIA:TYPE=SUBTITLES,".length);
      var sUri = /URI="([^"]+)"/.exec(sAttrs);
      if (sUri) {
        var sName = /NAME="([^"]+)"/.exec(sAttrs);
        var sLang = /LANGUAGE="([^"]+)"/.exec(sAttrs);
        subtitles.push({
          url: resolveUrl(sUri[1], playlistUrl),
          language: sLang ? sLang[1].toLowerCase().substring(0, 2) : "unknown",
          name: sName ? sName[1] : "Subtitles",
        });
      }
      continue;
    }

    if (pending && line.charAt(0) !== "#") {
      var match = pending.match(/RESOLUTION=\d+x(\d+)/i);
      var bwMatch = pending.match(/BANDWIDTH=(\d+)/i);
      variants.push({
        url: resolveUrl(line, playlistUrl),
        height: match ? parseInt(match[1], 10) : 0,
        bandwidth: bwMatch ? parseInt(bwMatch[1], 10) : 0,
      });
      pending = null;
    }
  }

  variants.sort(function (a, b) {
    return (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0);
  });

  return { variants: variants, audio: audio, subtitles: subtitles };
}

function qualityLabelFor(variant) {
  if (variant.height) {
    if (variant.height >= 2160) return "4K";
    return variant.height + "p";
  }
  if (variant.bandwidth) {
    var bps = variant.bandwidth;
    if (bps >= 6000000) return "2160p";
    if (bps >= 4000000) return "1440p";
    if (bps >= 2500000) return "1080p";
    if (bps >= 1500000) return "720p";
    if (bps >= 800000) return "480p";
    if (bps >= 400000) return "360p";
    return "240p";
  }
  return "Auto";
}

function heightsLabel(variants) {
  var seen = {};
  var heights = [];
  for (var i = 0; i < variants.length; i++) {
    var h = variants[i].height;
    if (h && !seen[h]) {
      seen[h] = true;
      heights.push(h);
    }
  }
  heights.sort(function (a, b) {
    return b - a;
  });
  if (!heights.length) return "Auto";
  return heights
    .map(function (h) {
      return h + "p";
    })
    .join("/");
}

function bestQualityLabel(variants) {
  var best = 0;
  for (var i = 0; i < variants.length; i++) {
    if ((variants[i].height || 0) > best) best = variants[i].height;
  }
  return best ? best + "p" : "Auto";
}

// --- provider entry point ---------------------------------------------------

function apiPath(tmdbId, mediaType, season, episode) {
  var id = encodeURIComponent(String(tmdbId));
  if (mediaType === "tv" || mediaType === "series") {
    var seasonNumber = season === null || season === undefined ? 1 : season;
    var episodeNumber = episode === null || episode === undefined ? 1 : episode;
    return "/api/tv/" + id + "/" + seasonNumber + "/" + episodeNumber;
  }
  return "/api/movie/" + id;
}

function buildFallbackStream(playlistUrl, embedUrl, quality, available, langCode) {
  var playerHeaders = {
    "User-Agent": UA,
    "Referer": embedUrl,
  };
  var displayLabel = buildDisplayLabel(null, langCode);
  return {
    name: PROVIDER_NAME + " | " + quality + " (" + langCode.toUpperCase() + ")",
    title:
      PROVIDER_NAME +
      "\nHLS \u2022 " +
      available +
      " \u2022 " +
      langCode.toUpperCase(),
    description: PROVIDER_NAME + " vixsrc stream (" + available + ")",
    url: playlistUrl,
    quality: quality,
    headers: playerHeaders,
    language: langCode,
    dub: displayLabel,
    audioTracks: [
      {
        url: playlistUrl,
        lang: langCode,
        label: displayLabel,
        id: "vixsrc-audio-fallback-" + langCode,
      },
    ],
    behaviorHints: {
      notWebReady: true,
      proxyHeaders: {
        request: playerHeaders,
      },
    },
  };
}

// ============================================
// Main Export Function
// ============================================

/**
 * Fetch HLS streams from Streamflix for the given TMDB entry.
 * @param {string|number} tmdbId - TMDB identifier.
 * @param {string} mediaType - Media type ('movie' or 'tv').
 * @param {number} [season] - Season number for TV series.
 * @param {number} [episode] - Episode number for TV series.
 * @returns {Promise<Array<Object>>} Array of stream objects.
 */
function getStreams(tmdbId, mediaType, season, episode) {
  var apiUrl = BASE + apiPath(tmdbId, mediaType, season, episode) + "?lang=" + LANG;
  var embedUrl = "";
  log("resolving " + mediaType + " " + tmdbId);

  return getOriginalLanguage(tmdbId, mediaType)
    .then(function (originalLanguage) {
      var langCode = originalLanguage || "en";
      var displayLabel = buildDisplayLabel(null, langCode);

      return getJson(apiUrl, BASE + "/")
        .catch(function (error) {
          if (error && error.status === 410) {
            return getJson(apiUrl, BASE + "/");
          }
          throw error;
        })
        .then(function (data) {
          if (!data || !data.src) {
            throw new Error("API response missing src");
          }
          embedUrl = BASE + "/" + String(data.src).replace(/^\/+/, "");
          return request(embedUrl, BASE + "/");
        })
        .then(function (embed) {
          if (!embed.ok) {
            throw new Error("embed page HTTP " + embed.status);
          }
          var parsed = parseEmbed(embed.text);
          if (!parsed.videoId || !parsed.token || !parsed.expires) {
            throw new Error("embed page missing playlist data");
          }
          var playlistUrl =
            BASE + "/playlist/" + parsed.videoId + "?" + playlistQuery(parsed);

          return request(playlistUrl, embedUrl).then(function (master) {
            if (!master.ok) {
              throw new Error("master playlist HTTP " + master.status);
            }

            var parsedMaster = parseMaster(master.text, playlistUrl);
            var variants = parsedMaster.variants || [];
            var audioTracks = parsedMaster.audio || [];
            var subtitles = parsedMaster.subtitles || [];

            if (!variants.length) {
              // Fallback: single stream pointing to master playlist
              log("master playlist has no variants — using fallback");
              return [
                buildFallbackStream(
                  playlistUrl,
                  embedUrl,
                  "Auto",
                  "Auto",
                  langCode
                ),
              ];
            }

            var playerHeaders = {
              "User-Agent": UA,
              "Referer": embedUrl,
            };
            var available = heightsLabel(variants);

            // Build subtitle objects with headers
            var subtitlesWithHeaders = subtitles.map(function (s) {
              return {
                url: s.url,
                language: s.language || langCode,
                name: s.name || (s.language || langCode).toUpperCase(),
                headers: playerHeaders,
              };
            });

            var streams = variants.map(function (v, i) {
              var quality = qualityLabelFor(v);
              var streamLang = audioTracks.length
                ? (audioTracks[0].lang && audioTracks[0].lang !== "unknown"
                    ? audioTracks[0].lang
                    : langCode)
                : langCode;
              var streamDub = buildDisplayLabel(null, streamLang);

              var audioList = audioTracks.length
                ? audioTracks.map(function (a) {
                    return {
                      url: a.url,
                      lang:
                        a.lang && a.lang !== "unknown" ? a.lang : streamLang,
                      label: a.label || streamDub,
                      id: a.id,
                      default: a.default,
                    };
                  })
                : [
                    {
                      url: v.url,
                      lang: streamLang,
                      label: streamDub,
                      id: "vixsrc-audio-" + streamLang + "-" + quality,
                    },
                  ];

              var streamObj = {
                name:
                  PROVIDER_NAME +
                  " | " +
                  quality +
                  " (" +
                  streamLang.toUpperCase() +
                  ")",
                title:
                  PROVIDER_NAME +
                  "\nHLS \u2022 " +
                  quality +
                  " \u2022 " +
                  streamLang.toUpperCase(),
                description:
                  PROVIDER_NAME + " vixsrc stream (" + available + ")",
                url: v.url,
                quality: quality,
                headers: playerHeaders,
                language: streamLang,
                dub: streamDub,
                audioTracks: audioList,
                behaviorHints: {
                  notWebReady: true,
                  proxyHeaders: {
                    request: playerHeaders,
                  },
                },
              };

              if (subtitlesWithHeaders.length) {
                streamObj.subtitles = subtitlesWithHeaders;
              }

              return streamObj;
            });

            log(
              "resolved " +
                mediaType +
                " " +
                tmdbId +
                " (" +
                available +
                ") → " +
                streams.length +
                " variant stream(s)"
            );
            return streams;
          });
        });
    })
    .catch(function (error) {
      warn(
        "failed for " +
          mediaType +
          " " +
          tmdbId +
          ": " +
          (error && error.message ? error.message : String(error))
      );
      return [];
    });
}

// Match the export shape Nuvio's loader expects
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    getStreams: getStreams,
    parseEmbed: parseEmbed,
    parseMaster: parseMaster,
  };
} else {
  global["getStreams"] = getStreams;
}