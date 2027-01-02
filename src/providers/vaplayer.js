/**
 * @file VaPlayer provider module.
 * @module providers/vaplayer
 * Exports: { getStreams, extractQualitiesFromM3u8, parseM3u8Variants }
 */

const { resolveImdbId } = require('../utils/tmdb');

// ============================================
// Constants & Configuration
// ============================================

const STREAM_API = 'https://streamdata.vaplayer.ru/api.php';
const PLAYER_ORIGIN = 'https://nextgencloudfabric.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/**
 * Fetch raw stream data from VaPlayer API.
 */
async function fetchStreamData(imdb, type, season, episode) {
    const params = new URLSearchParams({ imdb, type });
    if (type === 'tv' && season != null && episode != null) {
        params.set('season', String(season));
        params.set('episode', String(episode));
    }

    const url = `${STREAM_API}?${params.toString()}`;
    const referer = type === 'tv'
        ? `${PLAYER_ORIGIN}/embed/tv/${imdb}/${season}/${episode}`
        : `${PLAYER_ORIGIN}/embed/movie/${imdb}`;

    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);

        const resp = await fetch(url, {
            signal: controller.signal,
            headers: {
                'User-Agent': USER_AGENT,
                'Referer': referer,
                'Origin': PLAYER_ORIGIN
            }
        });
        clearTimeout(timer);

        if (!resp.ok) {
            throw new Error(`VaPlayer API HTTP ${resp.status}`);
        }

        const json = await resp.json();
        if (json.status_code !== '200' && json.status_code !== 200) {
            throw new Error(`VaPlayer API error: ${json.error || `status_code=${json.status_code}`}`);
        }

        const data = json.data || {};
        data.subtitles = json.default_subs || json.subtitles || data.subtitles || [];
        return data;
    } catch (err) {
        console.warn(`[VaPlayer] fetch failed for ${imdb}: ${err.message}`);
        return {};
    }
}

/**
 * Parse quality variants from raw HLS M3U8 content.
 * @param {string} content - M3U8 text content.
 * @param {string} masterUrl - Original M3U8 URL.
 * @returns {Array<Object>} Array of variant objects { label, url, width, height, bandwidth }.
 */
function parseM3u8Variants(content, masterUrl) {
    if (!content || typeof content !== 'string' || !content.includes('#EXT-X-STREAM-INF')) {
        return [];
    }

    const variants = [];
    const baseUrl = masterUrl.substring(0, masterUrl.lastIndexOf('/') + 1);
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line.startsWith('#EXT-X-STREAM-INF')) continue;

        const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
        const bwMatch = line.match(/BANDWIDTH=(\d+)/i);

        const nextLine = (lines[i + 1] || '').trim();
        if (!nextLine || nextLine.startsWith('#')) continue;

        const variantUrl = nextLine.startsWith('http') ? nextLine : `${baseUrl}${nextLine}`;

        let height = 0;
        let width = 0;
        let label = 'Auto';

        if (resMatch) {
            width = parseInt(resMatch[1], 10);
            height = parseInt(resMatch[2], 10);
            label = `${height}p`;
        } else if (bwMatch) {
            label = `${Math.round(parseInt(bwMatch[1], 10) / 1000)}kbps`;
        }

        variants.push({
            label,
            url: variantUrl,
            width,
            height,
            bandwidth: bwMatch ? parseInt(bwMatch[1], 10) : 0
        });
    }

    // Sort highest quality first
    variants.sort((a, b) => b.height - a.height);
    return variants;
}

/**
 * Fetch and extract quality variants from an HLS M3U8 playlist URL.
 * Also validates whether the URL is reachable (HTTP 200 & contains valid #EXTM3U manifest).
 * @param {string} m3u8Url - Master M3U8 URL.
 * @param {Object} [customHeaders={}] - Optional request headers.
 * @returns {Promise<{isValid: boolean, variants: Array<Object>}>}
 */
async function extractQualitiesFromM3u8(m3u8Url, customHeaders = {}) {
    if (!m3u8Url || typeof m3u8Url !== 'string' || !/\.m3u8(\?|$)/i.test(m3u8Url)) {
        return { isValid: false, variants: [] };
    }

    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);

        const response = await fetch(m3u8Url, {
            signal: controller.signal,
            headers: {
                'User-Agent': USER_AGENT,
                'Referer': `${PLAYER_ORIGIN}/`,
                'Origin': PLAYER_ORIGIN,
                ...customHeaders
            }
        });
        clearTimeout(timer);

        if (!response.ok) return { isValid: false, variants: [] };
        const content = await response.text();
        if (!content || !content.includes('#EXTM3U')) {
            return { isValid: false, variants: [] };
        }

        const variants = parseM3u8Variants(content, m3u8Url);
        return { isValid: true, variants };
    } catch (err) {
        return { isValid: false, variants: [] };
    }
}

/**
 * Convert API data into stream objects with quality variants.
 * Discards any Cloudflare-blocked / 403 non-playable URLs to protect client players.
 */
async function toStreams(data, labelSuffix = '') {
    const streamUrls = data.cast_urls || data.stream_urls || data.urls || [];
    
    const audioTracks = (data.audioTracks || data.audios || data.audio || [])
        .filter((a) => (typeof a === 'object' && (a.url || a.file)) || typeof a === 'string')
        .map((a, i) => ({
            url: typeof a === 'string' ? a : a.url || a.file,
            lang: a.lang || a.language || a.label || a.name || 'Unknown',
            label: a.label || a.name || a.lang || 'Unknown',
            id: `vaplayer-audio-${i}`
        }));

    const subtitles = (data.subtitles || [])
        .filter((s) => (typeof s === 'object' && (s.url || s.file)) || typeof s === 'string')
        .map((s, i) => ({
            url: typeof s === 'string' ? s : s.url || s.file,
            lang: s.lang || s.language || s.label || s.name || 'Unknown',
            id: `vaplayer-sub-${i}`
        }));

    const defaultHeaders = {
        'Referer': `${PLAYER_ORIGIN}/`,
        'Origin': PLAYER_ORIGIN,
        'User-Agent': USER_AGENT
    };

    const streams = [];

    for (let i = 0; i < streamUrls.length; i++) {
        const url = streamUrls[i];
        const baseTitle = `VaPlayer${labelSuffix ? ` ${labelSuffix}` : ''} · HLS ${i + 1}`;

        // Attempt to extract resolution variants & validate m3u8 accessibility
        let result = { isValid: false, variants: [] };
        try {
            result = await extractQualitiesFromM3u8(url, defaultHeaders);
        } catch (e) {
            // Ignored
        }

        if (result.isValid) {
            if (result.variants.length > 0) {
                // Add variant streams for each extracted quality (e.g. 1080p, 720p, 480p)
                for (const variant of result.variants) {
                    streams.push({
                        name: 'VaPlayer',
                        title: `${baseTitle} (${variant.label})`,
                        url: variant.url,
                        quality: variant.label,
                        provider: 'VaPlayer',
                        headers: defaultHeaders,
                        ...(audioTracks.length ? { audioTracks } : {}),
                        ...(subtitles.length ? { subtitles } : {})
                    });
                }
            } else {
                // Add master Auto stream if valid M3U8 manifest was retrieved
                streams.push({
                    name: 'VaPlayer',
                    title: `${baseTitle} (Auto)`,
                    url,
                    quality: 'Auto',
                    provider: 'VaPlayer',
                    headers: defaultHeaders,
                    ...(audioTracks.length ? { audioTracks } : {}),
                    ...(subtitles.length ? { subtitles } : {})
                });
            }
        } else {
            console.log(`[VaPlayer] Filtered out non-playable / Cloudflare-blocked URL: ${url.substring(0, 60)}...`);
        }
    }

    return streams;
}

// ============================================
// Main Export Function
// ============================================

/**
 * Fetch streams from VaPlayer for the given TMDB entry.
 * @param {string|number} tmdbId - TMDB identifier.
 * @param {string} [mediaType='movie'] - Media type ('movie' or 'tv').
 * @param {number|null} [seasonNum=null] - Season number for TV series.
 * @param {number|null} [episodeNum=null] - Episode number for TV series.
 * @returns {Promise<Array<Object>>} Array of stream objects.
 */
async function getVaplayerStreams(tmdbId, mediaType = 'movie', seasonNum = null, episodeNum = null) {
    console.log(`[VaPlayer] Fetching streams for TMDB ID: ${tmdbId}, Type: ${mediaType}`);

    try {
        const imdbId = await resolveImdbId(mediaType === 'tv' ? 'tv' : 'movie', tmdbId);
        if (!imdbId || !imdbId.startsWith('tt')) {
            console.log(`[VaPlayer] No IMDB ID resolved for TMDB ${tmdbId}`);
            return [];
        }

        const data = mediaType === 'tv' && seasonNum !== null && episodeNum !== null
            ? await fetchStreamData(imdbId, 'tv', seasonNum, episodeNum)
            : await fetchStreamData(imdbId, 'movie');

        const streams = await toStreams(data, mediaType === 'tv' ? `S${seasonNum}E${episodeNum}` : '');
        console.log(`[VaPlayer] Got ${streams.length} stream(s) for ${imdbId}`);
        return streams;
    } catch (err) {
        console.error(`[VaPlayer] Error: ${err.message}`);
        return [];
    }
}

module.exports = {
    getStreams: getVaplayerStreams,
    extractQualitiesFromM3u8,
    parseM3u8Variants
};
