// src/providers/vixsrc.js
// VixSrc Provider - HLS stream resolver
// Supports movies, TV episodes, audio tracks, subtitles and quality detection.
// Part of AuraMovies scrapers collection.

'use strict';

const axios = require('axios');

// ============================================
// Configuration
// ============================================

const BASE_URL = 'https://vixsrc.to';

const REQUEST_TIMEOUT = 15000;
const MAX_RETRIES = 2;
const RETRY_BASE_DELAY = 1000;
const MAX_RETRY_DELAY = 10000;

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const COMMON_HEADERS = {
    'User-Agent': USER_AGENT,
    'Accept-Language': 'en-US,en;q=0.9',
};

const API_HEADERS = {
    ...COMMON_HEADERS,
    'Accept': 'application/json, text/plain, */*',
    'Referer': `${BASE_URL}/`,
};

const EMBED_HEADERS = {
    ...COMMON_HEADERS,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Referer': `${BASE_URL}/`,
};

const PLAYLIST_HEADERS = {
    ...COMMON_HEADERS,
    'Accept': '*/*',
    'Referer': `${BASE_URL}/`,
};

// ============================================
// Language Mapping
// ============================================

const LANGUAGE_MAP = {
    en: 'English',
    eng: 'English',
    english: 'English',

    ar: 'Arabic',
    ara: 'Arabic',
    arabic: 'Arabic',

    es: 'Spanish',
    spa: 'Spanish',
    spanish: 'Spanish',
    español: 'Spanish',
    latino: 'Spanish (Latino)',

    it: 'Italian',
    ita: 'Italian',
    italian: 'Italian',
    italiano: 'Italian',

    fr: 'French',
    fra: 'French',
    french: 'French',
    francais: 'French',
    française: 'French',

    de: 'German',
    deu: 'German',
    german: 'German',
    deutsch: 'German',

    pt: 'Portuguese',
    por: 'Portuguese',
    portuguese: 'Portuguese',
    português: 'Portuguese',

    ru: 'Russian',
    rus: 'Russian',
    russian: 'Russian',
    русский: 'Russian',

    ja: 'Japanese',
    jpn: 'Japanese',
    japanese: 'Japanese',
    日本語: 'Japanese',

    ko: 'Korean',
    kor: 'Korean',
    korean: 'Korean',
    한국어: 'Korean',

    zh: 'Chinese',
    zho: 'Chinese',
    chinese: 'Chinese',
    中文: 'Chinese',

    hi: 'Hindi',
    hin: 'Hindi',
    hindi: 'Hindi',
    हिन्दी: 'Hindi',

    tr: 'Turkish',
    tur: 'Turkish',
    turkish: 'Turkish',
    türkçe: 'Turkish',

    nl: 'Dutch',
    nld: 'Dutch',
    dutch: 'Dutch',
    nederlands: 'Dutch',

    pl: 'Polish',
    pol: 'Polish',
    polish: 'Polish',
    polski: 'Polish',

    sv: 'Swedish',
    swe: 'Swedish',
    swedish: 'Swedish',
    svenska: 'Swedish',

    da: 'Danish',
    dan: 'Danish',
    danish: 'Danish',
    dansk: 'Danish',

    fi: 'Finnish',
    fin: 'Finnish',
    finnish: 'Finnish',
    suomi: 'Finnish',

    no: 'Norwegian',
    nor: 'Norwegian',
    norwegian: 'Norwegian',
    norsk: 'Norwegian',

    el: 'Greek',
    ell: 'Greek',
    greek: 'Greek',
    ελληνικά: 'Greek',

    he: 'Hebrew',
    heb: 'Hebrew',
    hebrew: 'Hebrew',
    עברית: 'Hebrew',

    th: 'Thai',
    tha: 'Thai',
    thai: 'Thai',
    ไทย: 'Thai',

    vi: 'Vietnamese',
    vie: 'Vietnamese',
    vietnamese: 'Vietnamese',
    'tiếng việt': 'Vietnamese',

    id: 'Indonesian',
    ind: 'Indonesian',
    indonesian: 'Indonesian',
    'bahasa indonesia': 'Indonesian',

    ms: 'Malay',
    msa: 'Malay',
    malay: 'Malay',
    'bahasa melayu': 'Malay',
};

function getLanguageName(langCode) {
    if (!langCode) return 'Unknown';

    const normalized = String(langCode).toLowerCase().trim();

    return LANGUAGE_MAP[normalized] || langCode;
}

// ============================================
// General Utilities
// ============================================

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getHttpStatus(error) {
    return error?.response?.status || null;
}

function isRetryableError(error) {
    const status = getHttpStatus(error);

    // Do not retry normal client errors.
    if (status && status >= 400 && status < 500) {
        return status === 429;
    }

    // Retry server-side errors.
    if (status && status >= 500) {
        return true;
    }

    // Retry temporary network errors only.
    return [
        'ECONNABORTED',
        'ETIMEDOUT',
        'ECONNRESET',
        'EAI_AGAIN',
        'ENOTFOUND',
        'EPIPE',
    ].includes(error?.code);
}

function getRetryDelay(error, attempt) {
    const retryAfter = error?.response?.headers?.['retry-after'];

    if (retryAfter) {
        const seconds = Number(retryAfter);

        if (Number.isFinite(seconds) && seconds > 0) {
            return Math.min(
                seconds * 1000,
                MAX_RETRY_DELAY
            );
        }

        const retryDate = Date.parse(retryAfter);

        if (!Number.isNaN(retryDate)) {
            return Math.min(
                Math.max(retryDate - Date.now(), 0),
                MAX_RETRY_DELAY
            );
        }
    }

    return Math.min(
        RETRY_BASE_DELAY * (attempt + 1),
        MAX_RETRY_DELAY
    );
}

function logRequestError(stage, error) {
    const status = getHttpStatus(error);
    const code = error?.code;

    if (status) {
        console.error(`[Vixsrc] ${stage} failed: HTTP ${status}`);
        return;
    }

    console.error(
        `[Vixsrc] ${stage} failed: ${code || 'Network error'}`
    );
}

function normalizeResponseText(data) {
    if (typeof data === 'string') {
        return data;
    }

    if (Buffer.isBuffer(data)) {
        return data.toString('utf8');
    }

    return null;
}

// ============================================
// URL Validation
// ============================================

/**
 * Resolve the embed path returned by the VixSrc API.
 * The embed endpoint must belong to VixSrc over HTTPS.
 */
function resolveEmbedUrl(path) {
    if (typeof path !== 'string' || !path.trim()) {
        throw new Error('Invalid embed path');
    }

    const url = new URL(path, BASE_URL);

    const isVixsrcHost =
        url.hostname === 'vixsrc.to' ||
        url.hostname.endsWith('.vixsrc.to');

    if (url.protocol !== 'https:' || !isVixsrcHost) {
        throw new Error('Unexpected embed URL');
    }

    return url.toString();
}

/**
 * Resolve the playlist URL.
 * Playlist URLs may belong to a separate HTTPS CDN.
 */
function resolvePlaylistUrl(playlist, embedUrl) {
    if (typeof playlist !== 'string' || !playlist.trim()) {
        throw new Error('Invalid playlist URL');
    }

    const url = new URL(playlist, embedUrl || BASE_URL);

    if (url.protocol !== 'https:') {
        throw new Error('Unsupported playlist protocol');
    }

    return url;
}

// ============================================
// HTTP Client
// ============================================

/**
 * Centralized HTTP GET request.
 *
 * Retries:
 * - HTTP 429
 * - HTTP 5xx
 * - Temporary network failures
 *
 * Does not retry:
 * - HTTP 403
 * - HTTP 404
 * - Other non-retryable 4xx responses
 */
async function requestText(url, options = {}) {
    const {
        stage = 'Request',
        headers = {},
        timeout = REQUEST_TIMEOUT,
        retries = MAX_RETRIES,
    } = options;

    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const response = await axios.get(url, {
                headers: {
                    ...COMMON_HEADERS,
                    ...headers,
                },

                timeout,
                responseType: 'text',
                responseEncoding: 'utf8',

                maxRedirects: 5,
                maxContentLength: 10 * 1024 * 1024,

                validateStatus: status =>
                    status >= 200 && status < 300,
            });

            const text = normalizeResponseText(response.data);

            if (text === null || text.length === 0) {
                throw new Error('Empty response body');
            }

            return text;

        } catch (error) {
            logRequestError(stage, error);

            if (
                attempt >= retries ||
                !isRetryableError(error)
            ) {
                return null;
            }

            const delay = getRetryDelay(error, attempt);

            console.log(
                `[Vixsrc] Retrying ${stage} in ${delay}ms ` +
                `(${attempt + 1}/${retries})`
            );

            await sleep(delay);
        }
    }

    return null;
}

async function requestJson(url, options = {}) {
    const {
        stage = 'API',
        headers = API_HEADERS,
        timeout = REQUEST_TIMEOUT,
        retries = MAX_RETRIES,
    } = options;

    const responseText = await requestText(url, {
        stage,
        headers,
        timeout,
        retries,
    });

    if (!responseText) return null;

    try {
        return JSON.parse(responseText);
    } catch {
        console.error(
            `[Vixsrc] ${stage} returned invalid JSON`
        );

        return null;
    }
}

// ============================================
// API / Embed / Playlist Requests
// ============================================

async function fetchApi(url) {
    return requestJson(url, {
        stage: 'API',
        headers: API_HEADERS,
    });
}

async function fetchEmbedPage(suburl) {
    let embedUrl;

    try {
        embedUrl = resolveEmbedUrl(suburl);
    } catch (error) {
        console.error(
            `[Vixsrc] Invalid embed URL: ${error.message}`
        );

        return null;
    }

    return requestText(embedUrl, {
        stage: 'Embed',
        headers: EMBED_HEADERS,
    });
}

async function fetchPlaylist(masterUrl, referer) {
    return requestText(masterUrl, {
        stage: 'Playlist',
        headers: {
            ...PLAYLIST_HEADERS,
            Referer: referer || `${BASE_URL}/`,
        },
    });
}

// ============================================
// HLS Attribute Parsing
// ============================================

/**
 * Parse HLS attributes while supporting commas inside quoted values.
 *
 * Example:
 * TYPE=AUDIO,GROUP-ID="audio",NAME="English, Stereo",LANGUAGE="en"
 */
function parseHlsAttributes(line) {
    const attributes = {};

    if (typeof line !== 'string') {
        return attributes;
    }

    const content = line.substring(line.indexOf(':') + 1);

    const regex =
        /([A-Z0-9-]+)=("(?:[^"\\]|\\.)*"|[^,]*)/gi;

    let match;

    while ((match = regex.exec(content)) !== null) {
        let value = match[2].trim();

        if (
            value.startsWith('"') &&
            value.endsWith('"')
        ) {
            value = value.slice(1, -1);
        }

        attributes[match[1].toUpperCase()] = value;
    }

    return attributes;
}

function isAttributeYes(attributes, name) {
    const value = attributes[name.toUpperCase()];

    return (
        String(value).toUpperCase() === 'YES' ||
        String(value) === '1'
    );
}

// ============================================
// Audio Tracks
// ============================================

function extractAudioTracks(playlistContent) {
    if (!playlistContent) return [];

    const tracks = [];
    const lines = playlistContent.split(/\r?\n/);

    for (const line of lines) {
        if (!/^#EXT-X-MEDIA:/i.test(line)) continue;

        const attributes = parseHlsAttributes(line);

        if (attributes.TYPE?.toUpperCase() !== 'AUDIO') {
            continue;
        }

        const language = attributes.LANGUAGE || 'unknown';
        const label = attributes.NAME || 'Audio';

        tracks.push({
            language,
            label,
            name: getLanguageName(language),
            uri: attributes.URI || null,
            isDefault: isAttributeYes(attributes, 'DEFAULT'),
            isForced: isAttributeYes(attributes, 'FORCED'),
            channels: attributes.CHANNELS || null,
            type: 'audio',
        });
    }

    return tracks;
}

/**
 * Preserve the existing behavior:
 * keep one track per language and prefer the default track.
 */
function deduplicateAudioTracks(tracks) {
    const uniqueTracks = new Map();

    for (const track of tracks) {
        const key = track.language.toLowerCase();

        const existing = uniqueTracks.get(key);

        if (!existing) {
            uniqueTracks.set(key, track);
            continue;
        }

        if (track.isDefault && !existing.isDefault) {
            uniqueTracks.set(key, track);
        }
    }

    return [...uniqueTracks.values()];
}

function sortAudioTracks(tracks) {
    function getPriority(track) {
        const language = track.language.toLowerCase();

        if (
            language === 'en' ||
            language === 'eng' ||
            language === 'english'
        ) {
            return 0;
        }

        if (track.isDefault) {
            return 1;
        }

        return 2;
    }

    return [...tracks].sort(
        (a, b) => getPriority(a) - getPriority(b)
    );
}

function detectLanguageFromPlaylist(playlistContent) {
    const tracks = extractAudioTracks(playlistContent);

    if (tracks.length === 0) {
        return 'unknown';
    }

    const english = tracks.find(track => {
        const language = track.language.toLowerCase();

        return (
            language === 'en' ||
            language === 'eng' ||
            language === 'english'
        );
    });

    return english ? 'en' : tracks[0].language;
}

// ============================================
// Subtitle Extraction
// ============================================

function extractSubtitles(playlistContent) {
    if (!playlistContent) return [];

    const subtitles = [];
    const lines = playlistContent.split(/\r?\n/);

    for (const line of lines) {
        if (!/^#EXT-X-MEDIA:/i.test(line)) continue;

        const attributes = parseHlsAttributes(line);

        if (attributes.TYPE?.toUpperCase() !== 'SUBTITLES') {
            continue;
        }

        const url = attributes.URI;

        if (!url) continue;

        const language = attributes.LANGUAGE || 'unknown';
        const label = attributes.NAME || 'unknown';

        subtitles.push({
            url,
            label,
            language,
            name: getLanguageName(language),
            isDefault: isAttributeYes(attributes, 'DEFAULT'),
            isForced: isAttributeYes(attributes, 'FORCED'),
            format: 'vtt',
            type: 'subtitle',
        });
    }

    return subtitles;
}

// ============================================
// Resolution Detection
// ============================================

function extractBestResolution(playlistContent) {
    if (!playlistContent) return 0;

    const lines = playlistContent.split(/\r?\n/);

    let bestResolution = 0;

    for (const line of lines) {
        if (!/^#EXT-X-STREAM-INF:/i.test(line)) {
            continue;
        }

        const attributes = parseHlsAttributes(line);
        const resolution = attributes.RESOLUTION;

        if (!resolution) continue;

        const match = resolution.match(/^\d+x(\d+)$/i);

        if (!match) continue;

        const height = Number.parseInt(match[1], 10);

        if (
            Number.isFinite(height) &&
            height > bestResolution
        ) {
            bestResolution = height;
        }
    }

    return bestResolution;
}

// ============================================
// Token Extraction
// ============================================

// ============================================
// Token Extraction
// ============================================

function extractTokenData(html) {
    if (typeof html !== 'string' || !html.trim()) {
        return null;
    }

    // Handle escaped slashes and common HTML entities.
    const normalizedHtml = html
        .replace(/\\\//g, '/')
        .replace(/&amp;/gi, '&');

    const token =
        normalizedHtml.match(
            /["']?token["']?\s*:\s*["']([^"']+)["']/i
        )?.[1];

    const expires =
        normalizedHtml.match(
            /["']?expires["']?\s*:\s*["']?(\d+)["']?/i
        )?.[1];

    const asn =
        normalizedHtml.match(
            /["']?asn["']?\s*:\s*["']([^"']*)["']/i
        )?.[1] || '';

    // Extract active stream URL from window.streams if present
    let playlist = null;
    const streamsMatch = normalizedHtml.match(
        /window\.streams\s*=\s*(\[[^\]]+\])/i
    );

    if (streamsMatch) {
        try {
            const streams = JSON.parse(streamsMatch[1]);
            const activeStream =
                streams.find(s => s && s.active) || streams[0];
            if (activeStream?.url) {
                playlist = activeStream.url;
            }
        } catch {
            // Ignore parse errors
        }
    }

    if (!playlist) {
        playlist = normalizedHtml.match(
            /["']?url["']?\s*:\s*["']([^"']+)["']/i
        )?.[1];
    }

    if (!token || !expires || !playlist) {
        return null;
    }

    const expiresAt = Number(expires);

    if (!Number.isFinite(expiresAt)) {
        return null;
    }

    // VixSrc expiration is expected to be Unix time in seconds.
    if (expiresAt * 1000 - 60000 < Date.now()) {
        console.log('[Vixsrc] Extracted token is expired');

        return null;
    }

    return {
        token,
        expires,
        asn,
        playlist,
    };
}

function buildMasterUrl(tokenData, embedUrl) {
    const { token, expires, asn, playlist } = tokenData;

    const url = resolvePlaylistUrl(playlist, embedUrl);

    // set() avoids adding duplicate query parameters.
    url.searchParams.set('token', token);
    url.searchParams.set('expires', expires);
    if (asn) {
        url.searchParams.set('asn', asn);
    }
    url.searchParams.set('lang', 'en');

    return url.toString();
}

// ============================================
// Playlist Processing
// ============================================

function parsePlaylist(content, masterUrl, embedUrl) {
    const emptyResult = {
        sources: [],
        subtitles: [],
        audioTracks: [],
    };

    if (typeof content !== 'string' || !content.trim()) {
        return emptyResult;
    }

    if (!content.trimStart().startsWith('#EXTM3U')) {
        console.error(
            '[Vixsrc] Response is not a valid HLS playlist'
        );

        return emptyResult;
    }

    const allAudioTracks = extractAudioTracks(content);

    const audioTracks = sortAudioTracks(
        deduplicateAudioTracks(allAudioTracks)
    );

    const subtitles = extractSubtitles(content);

    const bestResolution = extractBestResolution(content);

    if (bestResolution === 0) {
        console.log(
            '[Vixsrc] No resolution variants found in playlist'
        );

        return {
            sources: [],
            subtitles,
            audioTracks,
        };
    }

    const detectedLanguage =
        detectLanguageFromPlaylist(content);

    const source = {
        name: `Vixsrc - ${bestResolution}p`,
        title: `Vixsrc - ${bestResolution}p`,
        url: masterUrl,
        quality: `${bestResolution}p`,
        provider: 'vixsrc',
        language: detectedLanguage,

        audioTracks,
        subtitles,

        hasAudioTracks: audioTracks.length > 0,
        hasSubtitles: subtitles.length > 0,

        headers: {
            Referer: embedUrl || `${BASE_URL}/`,
            'User-Agent': USER_AGENT,
        },
    };

    console.log(
        `[Vixsrc] Playlist parsed: ${bestResolution}p`
    );

    console.log(
        `[Vixsrc] Audio tracks: ${audioTracks.length} ` +
        `(${allAudioTracks.length} before deduplication)`
    );

    console.log(
        `[Vixsrc] Subtitles: ${subtitles.length}`
    );

    return {
        sources: [source],
        subtitles,
        audioTracks,
    };
}

// ============================================
// Main Stream Function
// ============================================

/**
 * Fetch HLS streams from VixSrc.
 *
 * @param {string|number} tmdbId - TMDB ID.
 * @param {'movie'|'tv'} mediaType - Media type.
 * @param {number} seasonNum - TV season number.
 * @param {number} episodeNum - TV episode number.
 * @returns {Promise<Array<Object>>}
 */
async function getStreams(
    tmdbId,
    mediaType = 'movie',
    seasonNum = 1,
    episodeNum = 1
) {
    try {
        // ----------------------------------------
        // Validate input
        // ----------------------------------------

        const normalizedId = String(tmdbId ?? '').trim();

        if (!/^\d+$/.test(normalizedId)) {
            console.error('[Vixsrc] Invalid TMDB ID');

            return [];
        }

        if (!['movie', 'tv'].includes(mediaType)) {
            console.error('[Vixsrc] Unsupported media type');

            return [];
        }

        const season = Number(seasonNum);
        const episode = Number(episodeNum);

        if (
            mediaType === 'tv' &&
            (
                !Number.isInteger(season) ||
                !Number.isInteger(episode) ||
                season < 1 ||
                episode < 1
            )
        ) {
            console.error('[Vixsrc] Invalid season or episode');

            return [];
        }

        console.log(
            `[Vixsrc] Fetching ${mediaType} streams for TMDB ID: ${normalizedId}`
        );

        // ----------------------------------------
        // Step 1: Build API URL
        // ----------------------------------------

        const apiUrl = mediaType === 'movie'
            ? `${BASE_URL}/api/movie/${normalizedId}`
            : `${BASE_URL}/api/tv/${normalizedId}/${season}/${episode}`;

        // ----------------------------------------
        // Step 2: Fetch API
        // ----------------------------------------

        const apiData = await fetchApi(apiUrl);

        if (
            !apiData ||
            typeof apiData !== 'object' ||
            typeof apiData.src !== 'string' ||
            !apiData.src.trim()
        ) {
            console.log(
                '[Vixsrc] API did not return a valid embed source'
            );

            return [];
        }

        // ----------------------------------------
        // Step 3: Resolve embed URL
        // ----------------------------------------

        let embedUrl;

        try {
            embedUrl = resolveEmbedUrl(apiData.src);
        } catch (error) {
            console.error(
                `[Vixsrc] Invalid embed source: ${error.message}`
            );

            return [];
        }

        // ----------------------------------------
        // Step 4: Fetch embed page
        // ----------------------------------------

        const html = await fetchEmbedPage(embedUrl);

        if (!html) {
            console.log('[Vixsrc] Failed to retrieve embed page');

            return [];
        }

        // ----------------------------------------
        // Step 5: Extract token
        // ----------------------------------------

        const tokenData = extractTokenData(html);

        if (!tokenData) {
            console.log(
                '[Vixsrc] Could not extract valid token data'
            );

            return [];
        }

        // ----------------------------------------
        // Step 6: Build master playlist URL
        // ----------------------------------------

        let masterUrl;

        try {
            masterUrl = buildMasterUrl(tokenData, embedUrl);
        } catch (error) {
            console.error(
                `[Vixsrc] Invalid playlist URL: ${error.message}`
            );

            return [];
        }

        // ----------------------------------------
        // Step 7: Fetch HLS playlist
        // ----------------------------------------

        const playlistContent = await fetchPlaylist(
            masterUrl,
            embedUrl
        );

        if (!playlistContent) {
            console.log(
                '[Vixsrc] Failed to retrieve master playlist'
            );

            return [];
        }

        // ----------------------------------------
        // Step 8: Parse playlist
        // ----------------------------------------

        const {
            sources,
            subtitles,
            audioTracks,
        } = parsePlaylist(
            playlistContent,
            masterUrl,
            embedUrl
        );

        if (sources.length === 0) {
            console.log(
                '[Vixsrc] No playable HLS source found'
            );

            return [];
        }

        // ----------------------------------------
        // Step 9: Final metadata
        // ----------------------------------------

        const hasEnglishAudio = audioTracks.some(track => {
            const language = track.language.toLowerCase();

            return (
                language === 'en' ||
                language === 'eng' ||
                language === 'english'
            );
        });

        const hasDefaultAudio = audioTracks.some(
            track => track.isDefault === true
        );

        const finalSources = sources.map(source => ({
            ...source,

            audioTracks,
            subtitles,

            hasAudioTracks: audioTracks.length > 0,
            hasSubtitles: subtitles.length > 0,

            hasEnglishAudio,
            hasDefaultAudio,
        }));

        console.log(
            `[Vixsrc] Successfully extracted ${finalSources.length} stream(s)`
        );

        return finalSources;

    } catch (error) {
        // Keep provider failures isolated from the rest of the app.
        console.error(
            '[Vixsrc] Unexpected provider error:',
            error?.message || 'Unknown error'
        );

        return [];
    }
}

// ============================================
// Export
// ============================================

module.exports = {
    getStreams,
    scrape: getStreams,
};