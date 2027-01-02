/**
 * @file VidSrc provider module (Cloudscraper & Proxy-assisted HLS stream resolver).
 * @module providers/vidsrc
 * Exports: { getStreams, scrape }
 */

const axios = require('axios');
const https = require('https');
const cloudscraper = require('cloudscraper');

// ============================================
// Configuration & Constants
// ============================================

const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:124.0) Gecko/20100101 Firefox/124.0',
];

let uaIndex = 0;
function getRandomUserAgent() {
    return USER_AGENTS[uaIndex++ % USER_AGENTS.length];
}

// Fallback proxy services if Vercel datacenter IPs get blocked by Cloudflare
const PROXY_SERVICES = [
    (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    (url) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
];

// ============================================
// Robust HTTP Fetcher (Cloudscraper + Axios + Proxy Fallback)
// ============================================

async function httpRequest(url, options = {}) {
    const { headers = {}, isJson = false, timeout = 15000 } = options;

    const reqHeaders = {
        'User-Agent': headers['User-Agent'] || getRandomUserAgent(),
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...headers,
    };

    // 1. Try cloudscraper first (handles Cloudflare challenges)
    try {
        const res = await cloudscraper({
            method: 'GET',
            url,
            headers: reqHeaders,
            timeout,
            gzip: true,
            followRedirect: true,
        });

        if (res) {
            if (isJson) {
                try {
                    return typeof res === 'object' ? res : JSON.parse(res);
                } catch {
                    const jsonMatch = String(res).match(/\{[\s\S]*\}/);
                    if (jsonMatch) {
                        try { return JSON.parse(jsonMatch[0]); } catch { /* ignore */ }
                    }
                }
            } else {
                return String(res);
            }
        }
    } catch (err) {
        console.log(`[VidSrc] Cloudscraper attempt failed for ${url.substring(0, 60)}: ${err.message}`);
    }

    // 2. Try standard Axios with rejectUnauthorized: false
    try {
        const client = axios.create({
            httpsAgent: new https.Agent({ rejectUnauthorized: false }),
            timeout,
        });
        const res = await client.get(url, { headers: reqHeaders });
        if (res.data) {
            if (isJson) {
                return typeof res.data === 'object' ? res.data : JSON.parse(String(res.data));
            }
            return String(res.data);
        }
    } catch (err) {
        console.log(`[VidSrc] Axios attempt failed for ${url.substring(0, 60)}: ${err.message}`);
    }

    // 3. Try CORS proxies as last resort (bypasses Vercel datacenter IP bans)
    for (const proxyFn of PROXY_SERVICES) {
        try {
            const proxyUrl = proxyFn(url);
            console.log(`[VidSrc] Trying proxy fallback: ${proxyUrl.substring(0, 80)}...`);
            const res = await axios.get(proxyUrl, { timeout });
            if (res.data) {
                if (isJson) {
                    return typeof res.data === 'object' ? res.data : JSON.parse(String(res.data));
                }
                return String(res.data);
            }
        } catch (e) {
            console.log(`[VidSrc] Proxy fallback failed: ${e.message}`);
        }
    }

    return null;
}

// ============================================
// Helper Utilities
// ============================================

function parseSubtitles(html, baseUrl) {
    const subtitles = [];
    if (!html || typeof html !== 'string') return subtitles;

    const trackRegex = /<track[^>]+src=["']([^"']+)["'][^>]*>/gi;
    let match;
    while ((match = trackRegex.exec(html)) !== null) {
        const trackTag = match[0];
        const src = match[1];
        const lang = trackTag.match(/srclang=["']([^"']+)["']/i)?.[1] || 'unknown';
        const label = trackTag.match(/label=["']([^"']+)["']/i)?.[1] || lang.toUpperCase();

        let fullUrl = src;
        if (src.startsWith('/')) {
            fullUrl = `${baseUrl}${src}`;
        }

        subtitles.push({
            url: fullUrl,
            label: label,
            language: lang,
            format: 'vtt',
            type: 'subtitle',
        });
    }

    return subtitles;
}

/**
 * Resolve master m3u8 playlist into absolute variant index URLs to prevent ExoPlayer UnknownHostException on data: URIs.
 * @param {string} masterUrl
 * @param {string} referer
 * @returns {Promise<Array<{url: string, quality: string}>>}
 */
async function resolveMasterVariants(masterUrl, referer) {
    try {
        const client = axios.create({
            httpsAgent: new https.Agent({ rejectUnauthorized: false }),
            timeout: 7000,
        });

        const res = await client.get(masterUrl, {
            headers: {
                'User-Agent': getRandomUserAgent(),
                'Referer': referer,
            },
        });

        if (!res.data || typeof res.data !== 'string' || !res.data.includes('#EXT-X-STREAM-INF')) {
            return [{ url: masterUrl, quality: 'Auto' }];
        }

        const baseUrl = masterUrl.substring(0, masterUrl.lastIndexOf('/') + 1);
        const queryParams = masterUrl.includes('?') ? masterUrl.substring(masterUrl.indexOf('?')) : '';

        const lines = res.data.split('\n');
        const variants = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (line.startsWith('#EXT-X-STREAM-INF:')) {
                const resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
                const resHeight = resMatch ? `${resMatch[1]}p` : 'Auto';
                const nextLine = (lines[i + 1] || '').trim();
                if (nextLine && !nextLine.startsWith('#')) {
                    const absUrl = nextLine.startsWith('http')
                        ? nextLine
                        : `${baseUrl}${nextLine}${queryParams}`;
                    variants.push({
                        url: absUrl,
                        quality: resHeight,
                    });
                }
            }
        }

        if (variants.length > 0) {
            return variants;
        }
    } catch (e) {
        console.log(`[VidSrc] Master playlist resolution note for ${masterUrl.substring(0, 50)}: ${e.message}`);
    }

    return [{ url: masterUrl, quality: 'Auto' }];
}

// ============================================
// Core Scraper Strategy (KeepFast / Stellardraft)
// ============================================

async function scrapeKeepfastEngine(tmdbId, mediaType, seasonNum, episodeNum) {
    const isTv = mediaType === 'tv' || mediaType === 'series';
    const apiPath = isTv
        ? `type=tv&id=${tmdbId}&s=${seasonNum}&e=${episodeNum}`
        : `type=movie&id=${tmdbId}`;

    const streams = [];

    try {
        // Step 1: Call KeepFast gateway API
        const dataApiUrl = `https://data.keepfast.st/embed/src?${apiPath}`;
        console.log(`[VidSrc] Step 1: Calling KeepFast API: ${dataApiUrl}`);

        const apiRes = await httpRequest(dataApiUrl, {
            isJson: true,
            headers: {
                'Referer': 'https://keepfast.st/',
                'Origin': 'https://keepfast.st',
            },
        });

        const playerUrl = apiRes?.src;
        if (!playerUrl) {
            console.log('[VidSrc] KeepFast API returned no player src');
            return streams;
        }

        const playerHost = new URL(playerUrl).origin;
        console.log(`[VidSrc] Step 2: Fetching player frame HTML: ${playerUrl}`);

        // Step 2: Fetch Player SRC HTML
        const playerHtml = await httpRequest(playerUrl, {
            isJson: false,
            headers: {
                'Referer': 'https://keepfast.st/',
            },
        });

        if (!playerHtml) {
            console.log('[VidSrc] Could not fetch player HTML');
            return streams;
        }

        const subtitles = parseSubtitles(playerHtml, playerHost);

        // Step 3: Extract window.__LSV hash & key map
        const lsvMatch = playerHtml.match(/window\.__LSV\s*=\s*([\s\S]*?);<\/script>/);
        if (!lsvMatch) {
            console.log('[VidSrc] Could not locate window.__LSV in player page (Title likely unavailable)');
            return streams;
        }

        let lsvData;
        try {
            lsvData = JSON.parse(lsvMatch[1]);
        } catch {
            try {
                lsvData = eval(lsvMatch[1]);
            } catch {
                lsvData = null;
            }
        }

        const hashesObj = lsvData?.[1];
        if (!hashesObj || typeof hashesObj !== 'object') {
            console.log('[VidSrc] Empty or invalid hashes object in __LSV');
            return streams;
        }

        const hashKeys = Object.keys(hashesObj);
        console.log(`[VidSrc] Step 3: Extracted ${hashKeys.length} stream hash(es) from __LSV`);

        for (const hash of hashKeys) {
            const hashItem = hashesObj[hash];
            const pVal = hashItem?.k;
            if (!pVal) continue;

            const edgeUrl = `${playerHost}/lightserv/edge?h=${hash}&p=${pVal}`;
            console.log(`[VidSrc] Step 4: Resolving HLS edge manifest: ${edgeUrl}`);

            const edgeRes = await httpRequest(edgeUrl, {
                isJson: true,
                headers: {
                    'Referer': playerUrl,
                },
            });

            const rawMasterUrls = edgeRes?.u || [];

            // Resolve master2.m3u8 into absolute sub-playlists to prevent ExoPlayer data: URI relative path resolution crashes
            for (let idx = 0; idx < rawMasterUrls.length; idx++) {
                const masterUrl = rawMasterUrls[idx];
                const resolvedVariants = await resolveMasterVariants(masterUrl, playerHost + '/');

                resolvedVariants.forEach((variant) => {
                    const qualityLabel = variant.quality !== 'Auto'
                        ? variant.quality
                        : (hashItem.r ? `${hashItem.r.join('/')}p` : 'Auto');

                    streams.push({
                        name: `VidSrc (Server ${idx + 1} - ${qualityLabel})`,
                        title: `VidSrc - ${qualityLabel}`,
                        url: variant.url,
                        quality: qualityLabel,
                        type: 'hls',
                        provider: 'vidsrc',
                        subtitles,
                        hasSubtitles: subtitles.length > 0,
                        headers: {
                            'Referer': playerHost + '/',
                            'User-Agent': getRandomUserAgent(),
                        },
                    });
                });
            }
        }
    } catch (e) {
        console.error(`[VidSrc Error] KeepFast engine failure: ${e.message}`);
    }

    return streams;
}

// ============================================
// Main Provider Entry Point
// ============================================

/**
 * Fetch streams from VidSrc provider for TMDB movie or TV show.
 * @param {string|number} tmdbId - TMDB content identifier.
 * @param {string} [mediaType='movie'] - Media type ('movie' or 'tv').
 * @param {number} [seasonNum=1] - Season number for TV shows.
 * @param {number} [episodeNum=1] - Episode number for TV shows.
 * @returns {Promise<Array<Object>>} Resolved stream sources array.
 */
async function getStreams(tmdbId, mediaType = 'movie', seasonNum = 1, episodeNum = 1) {
    console.log(`[VidSrc] Resolving streams for TMDB: ${tmdbId}, Type: ${mediaType}, S: ${seasonNum}, E: ${episodeNum}`);

    // Resolve direct HLS m3u8 streams using Cloudscraper / Axios / Proxy fallback
    const rawStreams = await scrapeKeepfastEngine(tmdbId, mediaType, seasonNum, episodeNum);

    // Strictly filter out non-media / HTML embed URLs to prevent ExoPlayer UnrecognizedInputFormatException crashes
    const validMediaStreams = rawStreams.filter(s =>
        s && s.url && (s.type === 'hls' || s.url.includes('.m3u8') || s.url.includes('.mp4') || s.url.includes('.mkv'))
    );

    // Deduplicate streams by URL
    const uniqueStreams = [];
    const seenUrls = new Set();
    for (const stream of validMediaStreams) {
        if (!seenUrls.has(stream.url)) {
            seenUrls.add(stream.url);
            uniqueStreams.push(stream);
        }
    }

    console.log(`[VidSrc] Successfully resolved ${uniqueStreams.length} playable media stream(s).`);
    return uniqueStreams;
}

module.exports = {
    getStreams,
    scrape: getStreams,
};
