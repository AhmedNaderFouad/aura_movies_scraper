/**
 * @file VidSrc provider module (Pure HTTP stream resolver for VidSrc / KeepFast family).
 * @module providers/vidsrc
 * Exports: { getStreams, scrape }
 */

const axios = require('axios');
const https = require('https');

// ============================================
// Configuration & Constants
// ============================================

const VIDSRC_DOMAINS = [
    'https://vidsrc.to',
    'https://vidsrc.me',
    'https://vidsrc.cc',
    'https://vidsrc.pm',
    'https://vidsrc.net',
];

const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

const axiosClient = axios.create({
    httpsAgent: new https.Agent({ rejectUnauthorized: false }),
    timeout: 15000,
    headers: DEFAULT_HEADERS,
});

// ============================================
// Helper Utilities
// ============================================

/**
 * Extract subtitles from the Player HTML page.
 * @param {string} html
 * @param {string} baseUrl
 * @returns {Array<Object>}
 */
function parseSubtitles(html, baseUrl) {
    const subtitles = [];
    if (!html) return subtitles;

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

// ============================================
// Primary Scraper Strategy (KeepFast / Stellardraft Engine)
// ============================================

async function scrapeKeepfastEngine(tmdbId, mediaType, seasonNum, episodeNum) {
    const isTv = mediaType === 'tv' || mediaType === 'series';
    const embedPath = isTv
        ? `/embed/tv/${tmdbId}/${seasonNum}/${episodeNum}`
        : `/embed/movie/${tmdbId}`;

    const apiPath = isTv
        ? `type=tv&id=${tmdbId}&s=${seasonNum}&e=${episodeNum}`
        : `type=movie&id=${tmdbId}`;

    const streams = [];

    try {
        // Step 1: Call KeepFast API to get the gateway player URL
        const dataApiUrl = `https://data.keepfast.st/embed/src?${apiPath}`;
        console.log(`[VidSrc] Step 1: Requesting KeepFast gateway: ${dataApiUrl}`);

        const apiRes = await axiosClient.get(dataApiUrl, {
            headers: {
                ...DEFAULT_HEADERS,
                'Referer': 'https://keepfast.st/',
                'Origin': 'https://keepfast.st',
            },
        });

        const playerUrl = apiRes.data?.src;
        if (!playerUrl) {
            console.log('[VidSrc] KeepFast API returned no src');
            return streams;
        }

        const playerHost = new URL(playerUrl).origin;
        console.log(`[VidSrc] Step 2: Fetching player frame: ${playerUrl}`);

        // Step 2: Fetch Player SRC page
        const playerRes = await axiosClient.get(playerUrl, {
            headers: {
                ...DEFAULT_HEADERS,
                'Referer': 'https://keepfast.st/',
            },
        });

        const playerHtml = playerRes.data;
        const subtitles = parseSubtitles(playerHtml, playerHost);

        // Step 3: Extract window.__LSV hash & key
        const lsvMatch = playerHtml.match(/window\.__LSV\s*=\s*([\s\S]*?);<\/script>/);
        if (!lsvMatch) {
            console.log('[VidSrc] Could not locate window.__LSV in player page');
            return streams;
        }

        let lsvData;
        try {
            lsvData = JSON.parse(lsvMatch[1]);
        } catch {
            lsvData = eval(lsvMatch[1]);
        }

        const hashesObj = lsvData?.[1];
        if (!hashesObj) {
            console.log('[VidSrc] Empty hashes object in __LSV');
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

            try {
                const edgeRes = await axiosClient.get(edgeUrl, {
                    headers: {
                        ...DEFAULT_HEADERS,
                        'Referer': playerUrl,
                    },
                });

                const urls = edgeRes.data?.u || [];
                urls.forEach((m3u8Url, idx) => {
                    const qualityLabel = hashItem.r ? `${hashItem.r.join('/')}p` : 'Auto';
                    streams.push({
                        name: `VidSrc (Server ${idx + 1} - ${qualityLabel})`,
                        title: `VidSrc - ${qualityLabel}`,
                        url: m3u8Url,
                        quality: qualityLabel,
                        type: 'hls',
                        provider: 'vidsrc',
                        subtitles,
                        hasSubtitles: subtitles.length > 0,
                        headers: {
                            'Referer': playerHost + '/',
                            'User-Agent': DEFAULT_HEADERS['User-Agent'],
                        },
                    });
                });
            } catch (err) {
                console.log(`[VidSrc] Edge fetch error for hash ${hash}: ${err.message}`);
            }
        }
    } catch (e) {
        console.error(`[VidSrc] KeepFast engine error: ${e.message}`);
    }

    return streams;
}

// ============================================
// Multi-Server Fallback (keepfast.st / multi)
// ============================================

async function fetchMultiServers(tmdbId, mediaType, seasonNum, episodeNum) {
    const isTv = mediaType === 'tv' || mediaType === 'series';
    const multiPath = isTv
        ? `/embed/multi/tv/${tmdbId}/${seasonNum}/${episodeNum}?json=1`
        : `/embed/multi/movie/${tmdbId}?json=1`;

    const extraStreams = [];
    try {
        const multiUrl = `https://keepfast.st${multiPath}`;
        console.log(`[VidSrc] Fetching multi-server options: ${multiUrl}`);

        const res = await axiosClient.get(multiUrl, {
            headers: {
                ...DEFAULT_HEADERS,
                'Referer': 'https://keepfast.st/',
            },
        });

        const servers = res.data?.servers || [];
        const langs = res.data?.langs || [];
        const all = [...servers, ...langs];

        all.slice(0, 8).forEach((srv) => {
            if (srv.u) {
                extraStreams.push({
                    name: `VidSrc Mirror (${srv.n})`,
                    title: `VidSrc - ${srv.n}`,
                    url: srv.u,
                    quality: 'Auto',
                    type: srv.u.includes('.m3u8') ? 'hls' : 'embed',
                    provider: 'vidsrc',
                    headers: {
                        'Referer': 'https://keepfast.st/',
                        'User-Agent': DEFAULT_HEADERS['User-Agent'],
                    },
                });
            }
        });
    } catch (e) {
        console.log(`[VidSrc] Multi-server fetch note: ${e.message}`);
    }

    return extraStreams;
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
    console.log(`[VidSrc] Fetching streams for TMDB: ${tmdbId}, Type: ${mediaType}, S: ${seasonNum}, E: ${episodeNum}`);

    // Primary: Get direct HLS streams from KeepFast engine
    let streams = await scrapeKeepfastEngine(tmdbId, mediaType, seasonNum, episodeNum);

    // Fallback: If primary engine returned 0 or few streams, fetch multi-server mirrors
    if (streams.length < 2) {
        console.log('[VidSrc] Fetching multi-server mirrors to supplement streams...');
        const mirrors = await fetchMultiServers(tmdbId, mediaType, seasonNum, episodeNum);
        streams = [...streams, ...mirrors];
    }

    // Deduplicate streams by URL
    const uniqueStreams = [];
    const seenUrls = new Set();
    for (const stream of streams) {
        if (stream.url && !seenUrls.has(stream.url)) {
            seenUrls.add(stream.url);
            uniqueStreams.push(stream);
        }
    }

    console.log(`[VidSrc] Successfully resolved ${uniqueStreams.length} stream(s).`);
    return uniqueStreams;
}

module.exports = {
    getStreams,
    scrape: getStreams,
};
