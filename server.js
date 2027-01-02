// =============================================
// Module Imports & Environment Loading
// =============================================
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const fs = require('fs');
const os = require('os');
const axios = require('axios');
const cors = require('cors');
const express = require('express');

// =============================================
// Configuration & Constants
// =============================================
const app = express();
const PORT = process.env.PORT || 3000;

const PROVIDER_META = {
    'vidsrc': { name: 'VidSrc', type: 'direct', priority: 1 },
    'vaplayer': { name: 'VaPlayer', type: 'direct', priority: 2 },
    'cinejoy': { name: 'Cinejoy', type: 'direct', priority: 1 },
    'oneshows': { name: '1Shows', type: 'direct', priority: 2 },
    'lamovie': { name: 'LaMovie', type: 'direct', priority: 2 },
    'onetouchtv': { name: 'OneTouchTV', type: 'direct', priority: 2 },
    'netmirror': { name: 'netmirror', type: 'direct', priority: 2 },
    'movix': { name: 'Movix', type: 'direct', priority: 2 },
    'movy': { name: 'Movy', type: 'direct', priority: 2 },
    'vidrock': { name: 'VidRock', type: 'direct', priority: 2 },
    //========Needs Fixing========//
    //'castle': { name: 'Castle', type: 'direct', priority: 2 },
    // 'vixsrc': { name: 'VixSrc', type: 'direct', priority: 1 },
    // 'showbox': { name: 'Showbox', type: 'direct', priority: 2 },
     'vidlink': { name: 'VidLink', type: 'direct', priority: 2 },
    // 'rezka': { name: 'HDRezka', type: 'direct', priority: 1 },
    // 'streamflix': { name: 'StreamFlix', type: 'direct', priority: 2 },
    // 'zxcstreams': { name: 'ZXCStreams', type: 'direct', priority: 2 },
    // 'icefy': { name: 'Icefy', type: 'direct', priority: 1 },
    // 'dahmermovies': { name: 'DahmerMovies', type: 'direct', priority: 2 },
    // 'fourkHDhub': { name: '4KHDHub', type: 'direct', priority: 2 },
    // 'hdghartv': { name: 'HDGharTV', type: 'direct', priority: 2 },
    // 'castletv': { name: 'CastleTV', type: 'direct', priority: 2 },
    // 'vegamovies': { name: 'VegaMovies', type: 'direct', priority: 2 },
    // '67movies': { name: '67Movies', type: 'direct', priority: 2 },
};

const PROVIDER_PRIORITY = [
    'vidsrc',
    'vaplayer',
    'cinejoy',
    'movix',
    'movy',
    'oneshows',
    'lamovie',
    'netmirror',
    'onetouchtv',
    'vidrock',
    //========Needs Fixing========//
    // 'vixsrc',
    // 'showbox',
     'vidlink',
    // 'rezka',
    // 'streamflix',
    // 'zxcstreams',
    // 'hdghartv',
    // 'dahmermovies', 
    // 'icefy',
    // 'fourkHDhub',
    // 'castletv',
    // 'castle',
    // 'vegamovies',
    // '67movies',
];

// =============================================
// Middleware
// =============================================
app.use(cors());
app.use(express.json());

// =============================================
// Helper Utilities
// =============================================
/**
 * Retrieve the first non-internal IPv4 address of the local machine.
 * @returns {string} Local IP address or 'localhost' fallback.
 */
function getLocalIp() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return 'localhost';
}

/**
 * Format process uptime in seconds into a concise human-readable string.
 * @param {number} totalSeconds - Uptime in seconds.
 * @returns {string} Formatted duration (e.g., "1d 4h 12m 5s").
 */
function formatUptime(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0 || days > 0) parts.push(`${hours}h`);
    if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
    parts.push(`${secs}s`);
    return parts.join(' ');
}

/**
 * Render the self-contained public HTML status dashboard for GET /.
 * Only displays safe public metadata (no env states, cookies, or tokens).
 * @param {{activeProviders: number, serverTime: string, uptime: string}} info
 * @returns {string} Complete HTML document.
 */
function renderStatusPage({ activeProviders, serverTime, uptime }) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Aura Movies API &mdash; Status</title>
    <style>
        :root {
            --bg: #0b0e14;
            --bg-accent: #111726;
            --surface: rgba(19, 25, 38, 0.88);
            --surface-hover: rgba(27, 36, 54, 0.95);
            --border: rgba(148, 163, 184, 0.14);
            --text: #f1f5f9;
            --muted: #94a3b8;
            --accent: #6366f1;
            --accent-soft: rgba(99, 102, 241, 0.15);
            --ok: #22c55e;
            --ok-soft: rgba(34, 197, 94, 0.14);
            --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
        }

        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        body {
            min-height: 100vh;
            font-family: var(--sans);
            color: var(--text);
            background:
                radial-gradient(ellipse 80% 50% at 50% -15%, rgba(99, 102, 241, 0.2), transparent 60%),
                radial-gradient(ellipse 50% 40% at 90% 100%, rgba(34, 197, 94, 0.08), transparent 55%),
                linear-gradient(180deg, var(--bg) 0%, var(--bg-accent) 100%);
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 32px 16px;
            line-height: 1.5;
        }

        .container {
            width: 100%;
            max-width: 720px;
        }

        .card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 18px;
            padding: 32px;
            backdrop-filter: blur(12px);
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
        }

        .header {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
            padding-bottom: 24px;
            border-bottom: 1px solid var(--border);
        }

        .brand h1 {
            font-size: 1.55rem;
            font-weight: 700;
            letter-spacing: -0.02em;
        }

        .brand p {
            color: var(--muted);
            font-size: 0.92rem;
            margin-top: 4px;
        }

        .status-badge {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 7px 14px;
            border-radius: 999px;
            background: var(--ok-soft);
            border: 1px solid rgba(34, 197, 94, 0.35);
            color: #86efac;
            font-size: 0.85rem;
            font-weight: 600;
        }

        .pulse {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background: var(--ok);
            box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.65);
            animation: pulse 2s infinite;
        }

        @keyframes pulse {
            0% { box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.65); }
            70% { box-shadow: 0 0 0 8px rgba(34, 197, 94, 0); }
            100% { box-shadow: 0 0 0 0 rgba(34, 197, 94, 0); }
        }

        .metrics {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 12px;
            margin: 24px 0;
        }

        .metric {
            background: rgba(11, 14, 20, 0.55);
            border: 1px solid var(--border);
            border-radius: 12px;
            padding: 16px;
        }

        .metric-label {
            font-size: 0.74rem;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            color: var(--muted);
            margin-bottom: 6px;
        }

        .metric-value {
            font-family: var(--mono);
            font-size: 0.96rem;
            font-weight: 600;
            color: var(--text);
            word-break: break-word;
        }

        .section-title {
            font-size: 0.8rem;
            text-transform: uppercase;
            letter-spacing: 0.07em;
            color: var(--muted);
            margin-bottom: 12px;
        }

        .endpoints {
            display: flex;
            flex-direction: column;
            gap: 10px;
        }

        .endpoint {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 14px 16px;
            border-radius: 12px;
            background: rgba(11, 14, 20, 0.45);
            border: 1px solid var(--border);
            color: var(--text);
            text-decoration: none;
            transition: background 0.16s ease, border-color 0.16s ease, transform 0.16s ease;
        }

        .endpoint:hover {
            background: var(--surface-hover);
            border-color: rgba(99, 102, 241, 0.45);
            transform: translateY(-1px);
        }

        .endpoint-left {
            display: flex;
            align-items: center;
            gap: 10px;
            min-width: 0;
        }

        .method {
            font-family: var(--mono);
            font-size: 0.72rem;
            font-weight: 700;
            padding: 3px 8px;
            border-radius: 6px;
            background: var(--accent-soft);
            color: #a5b4fc;
            flex-shrink: 0;
        }

        .path {
            font-family: var(--mono);
            font-size: 0.88rem;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .desc {
            font-size: 0.82rem;
            color: var(--muted);
            flex-shrink: 0;
        }

        .footer {
            margin-top: 24px;
            padding-top: 16px;
            border-top: 1px solid var(--border);
            display: flex;
            flex-wrap: wrap;
            justify-content: space-between;
            gap: 8px;
            font-size: 0.8rem;
            color: var(--muted);
        }

        @media (max-width: 600px) {
            .card { padding: 22px; }
            .metrics { grid-template-columns: 1fr; }
            .endpoint { flex-direction: column; align-items: flex-start; gap: 6px; }
            .path { white-space: normal; word-break: break-all; }
        }
    </style>
</head>
<body>
    <main class="container">
        <section class="card">
            <header class="header">
                <div class="brand">
                    <h1>Aura Movies API</h1>
                    <p>Stream discovery &amp; metadata backend service</p>
                </div>
                <span class="status-badge" role="status">
                    <span class="pulse" aria-hidden="true"></span>
                    Operational
                </span>
            </header>

            <div class="metrics">
                <div class="metric">
                    <div class="metric-label">Active Providers</div>
                    <div class="metric-value">${activeProviders}</div>
                </div>
                <div class="metric">
                    <div class="metric-label">Uptime</div>
                    <div class="metric-value">${uptime}</div>
                </div>
                <div class="metric">
                    <div class="metric-label">Server Time (UTC)</div>
                    <div class="metric-value">${serverTime}</div>
                </div>
            </div>

            <div class="section-title">Public Endpoints</div>
            <nav class="endpoints" aria-label="API endpoints">
                <a class="endpoint" href="/providers">
                    <span class="endpoint-left">
                        <span class="method">GET</span>
                        <span class="path">/providers</span>
                    </span>
                    <span class="desc">List active providers</span>
                </a>
                <a class="endpoint" href="/manifest.json">
                    <span class="endpoint-left">
                        <span class="method">GET</span>
                        <span class="path">/manifest.json</span>
                    </span>
                    <span class="desc">Service manifest</span>
                </a>
                <a class="endpoint" href="/api/stream?tmdb_id=550&amp;type=movie">
                    <span class="endpoint-left">
                        <span class="method">GET</span>
                        <span class="path">/api/stream?tmdb_id=550&amp;type=movie</span>
                    </span>
                    <span class="desc">Sample stream query</span>
                </a>
            </nav>

            <footer class="footer">
                <span>Service Status: Healthy</span>
                <span>Aura Movies Backend</span>
            </footer>
        </section>
    </main>
</body>
</html>`;
}

// =============================================
// Environment Diagnostics (Startup Only)
// =============================================
console.log('\nEnvironment Variables Status:');
console.log(`   FEBBOX_REGION:  ${process.env.FEBBOX_REGION || 'NOT SET'}`);
console.log(`   SHOWBOX_COOKIE: ${process.env.SHOWBOX_COOKIE ? 'LOADED' : 'NOT SET'}`);
console.log(`   TMDB_API_KEY:   ${process.env.TMDB_API_KEY ? 'LOADED' : 'NOT SET'}\n`);

// =============================================
// Routes
// =============================================

// Public status dashboard
app.get('/', (req, res) => {
    const html = renderStatusPage({
        activeProviders: Object.keys(PROVIDER_META).length,
        serverTime: new Date().toISOString().replace('T', ' ').slice(0, 19),
        uptime: formatUptime(process.uptime()),
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
});

// Serve manifest file
app.get('/manifest.json', (req, res) => {
    const manifestPath = path.join(__dirname, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
        res.sendFile(manifestPath);
    } else {
        res.status(404).json({ error: 'manifest.json not found' });
    }
});

// List all registered active providers
app.get('/providers', (req, res) => {
    const providersList = Object.keys(PROVIDER_META).map(key => ({
        id: key,
        name: PROVIDER_META[key].name,
        type: PROVIDER_META[key].type,
        priority: PROVIDER_META[key].priority,
    }));
    res.json({
        success: true,
        count: providersList.length,
        providers: providersList,
    });
});

// Stream proxy endpoint (HLS manifest rewrite & direct media pipe)
app.get('/api/proxy-stream', async (req, res) => {
    const targetUrl = req.query.url;
    if (!targetUrl) {
        return res.status(400).json({ error: 'Missing url parameter' });
    }

    try {
        const decodedUrl = decodeURIComponent(targetUrl);
        console.log(`[Proxy Videasy] Fetching stream: ${decodedUrl.substring(0, 80)}...`);

        const proxyHeaders = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Referer': req.query.referer || 'https://player.videasy.net/',
            'Origin': req.query.origin || 'https://player.videasy.net',
            'Accept': '*/*',
            'Accept-Language': 'en-US,en;q=0.9',
            'Connection': 'keep-alive',
        };

        if (req.headers.range) {
            proxyHeaders['Range'] = req.headers.range;
        }

        const isM3u8 = decodedUrl.includes('.m3u8') || req.headers.accept?.includes('mpegurl');

        // Rewrite HLS manifest segment URLs so subsequent chunks route through this proxy
        if (isM3u8) {
            const response = await axios.get(decodedUrl, {
                headers: proxyHeaders,
                responseType: 'text',
                timeout: 30000,
            });

            const baseUrl = decodedUrl.substring(0, decodedUrl.lastIndexOf('/') + 1);
            const hostIp = getLocalIp();
            const proxyBase = `http://${hostIp}:${PORT}/api/proxy-stream?url=`;

            const manifestContent = response.data.split('\n').map(line => {
                const trimmed = line.trim();
                if (trimmed && !trimmed.startsWith('#')) {
                    const absoluteUrl = trimmed.startsWith('http') ? trimmed : `${baseUrl}${trimmed}`;
                    return `${proxyBase}${encodeURIComponent(absoluteUrl)}`;
                }
                return line;
            }).join('\n');

            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            res.setHeader('Access-Control-Allow-Origin', '*');
            return res.send(manifestContent);
        }

        // Pipe direct video segments and media files (TS/MP4/MKV)
        const response = await axios({
            method: 'get',
            url: decodedUrl,
            headers: proxyHeaders,
            responseType: 'stream',
            timeout: 30000,
            maxRedirects: 5,
        });

        if (response.headers['content-type']) res.setHeader('Content-Type', response.headers['content-type']);
        if (response.headers['content-length']) res.setHeader('Content-Length', response.headers['content-length']);
        if (response.headers['accept-ranges']) res.setHeader('Accept-Ranges', response.headers['accept-ranges']);

        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', '*');

        response.data.pipe(res);

        response.data.on('error', (err) => {
            console.error('[Proxy Videasy] Stream pipeline error:', err.message);
            if (!res.headersSent) res.status(500).json({ error: 'Stream transfer error' });
        });
    } catch (error) {
        console.error('[Proxy Videasy] Failed:', error.response ? `${error.response.status} - ${error.response.statusText}` : error.message);
        if (!res.headersSent) {
            res.status(500).json({ error: 'Failed to proxy stream', details: error.message });
        }
    }
});

// Primary stream discovery API endpoint
app.get('/api/stream', async (req, res) => {
    const { provider, tmdb_id, type, season, episode, cookie, region } = req.query;

    if (!tmdb_id) {
        return res.status(400).json({
            success: false,
            message: 'tmdb_id query parameter is required.',
        });
    }

    const mediaType = type || 'movie';
    const seasonNum = season ? parseInt(season, 10) : 1;
    const episodeNum = episode ? parseInt(episode, 10) : 1;

    const userCookie = cookie || process.env.SHOWBOX_COOKIE || null;
    const regionPreference = region || process.env.FEBBOX_REGION || 'USA7';

    let providersToUse = [];
    if (provider) {
        const cleanProvider = provider.toLowerCase().trim();
        const matchedKey = Object.keys(PROVIDER_META).find(key => key.toLowerCase() === cleanProvider);
        if (matchedKey) {
            providersToUse = [matchedKey];
        } else {
            return res.status(404).json({
                success: false,
                message: `Provider '${provider}' not found.`,
            });
        }
    } else {
        providersToUse = PROVIDER_PRIORITY;
    }

    console.log(`[API] Processing stream request for TMDB: ${tmdb_id} via [${providersToUse.join(', ')}]`);

    try {
        const results = {};
        const hostIp = getLocalIp();
        const baseUrl = `http://${hostIp}:${PORT}`;

        for (const providerName of providersToUse) {
            let providerPath;

            const distPath = path.join(__dirname, 'dist', 'providers', `${providerName}.js`);
            const srcPath = path.join(__dirname, 'src', 'providers', `${providerName}.js`);

            if (fs.existsSync(distPath)) {
                providerPath = distPath;
            } else if (fs.existsSync(srcPath)) {
                providerPath = srcPath;
            } else {
                results[providerName] = {
                    success: false,
                    error: `Provider module missing: ${providerName}.js`,
                    streams: [],
                    count: 0,
                };
                continue;
            }

            try {
                // Clear module cache so each request runs a fresh scraper instance
                delete require.cache[require.resolve(providerPath)];
                const scraperModule = require(providerPath);
                const fetchFunction = scraperModule.getStreams || scraperModule.scrape;

                if (typeof fetchFunction !== 'function') {
                    results[providerName] = {
                        success: false,
                        error: `Invalid scraper export: missing 'getStreams' or 'scrape' function.`,
                        streams: [],
                        count: 0,
                    };
                    continue;
                }

                console.log(`[API] Executing provider scraper: ${providerName}`);

                const isShowBox = ['showbox', 'febboxapi'].includes(providerName.toLowerCase());
                const activeCookie = isShowBox ? userCookie : null;

                if (isShowBox) {
                    if (activeCookie) {
                        console.log('[API] ShowBox session authentication active');
                    } else {
                        console.warn('[API] No active session cookie found for ShowBox provider');
                    }
                }

                let streams;
                try {
                    if (providerName.toLowerCase() === 'videasy') {
                        streams = await fetchFunction(tmdb_id, mediaType, seasonNum, episodeNum, regionPreference, activeCookie, baseUrl);
                    } else {
                        streams = await fetchFunction(tmdb_id, mediaType, seasonNum, episodeNum, regionPreference, activeCookie);
                    }
                } catch (paramError) {
                    console.log(`[API] ${providerName} failed signature call, attempting legacy fallback...`);
                    try {
                        streams = await fetchFunction(tmdb_id, mediaType, seasonNum, episodeNum);
                    } catch (legacyError) {
                        streams = await fetchFunction(tmdb_id, mediaType);
                    }
                }

                if (streams && streams.length > 0) {
                    console.log(`[API] ${providerName} resolved ${streams.length} playable source(s)`);
                } else {
                    console.log(`[API] ${providerName} returned 0 sources`);
                }

                results[providerName] = {
                    success: true,
                    streams: streams || [],
                    count: streams ? streams.length : 0,
                    error: null,
                };
            } catch (err) {
                console.error(`[API Scraper Error] ${providerName}:`, err.message);
                results[providerName] = {
                    success: false,
                    error: err.message,
                    streams: [],
                    count: 0,
                };
            }
        }

        // Select the best available stream across providers
        let bestProvider = null;
        let bestStream = null;
        let bestStreams = [];

        for (const [providerName, result] of Object.entries(results)) {
            if (result.success && result.streams && result.streams.length > 0) {
                const hls = result.streams.find(s => s.url && (s.url.includes('.m3u8') || s.type === 'hls'));
                const direct = result.streams.find(s => s.url && (s.url.includes('.mp4') || s.url.includes('.mkv')));
                const fallback = result.streams[0];
                const best = hls || direct || fallback;

                if (best && (!bestStream || result.streams.length > bestStreams.length)) {
                    bestProvider = providerName;
                    bestStream = best;
                    bestStreams = result.streams;
                }
            }
        }

        const success = bestStream !== null;

        const response = {
            success,
            provider: provider || 'all',
            tmdb_id,
            type: mediaType,
            season: seasonNum,
            episode: episodeNum,
            results,
            best: success ? {
                provider: bestProvider,
                providerName: PROVIDER_META[bestProvider]?.name || bestProvider,
                stream: bestStream,
                totalStreams: bestStreams.length,
            } : null,
            count: success ? bestStreams.length : 0,
            streams: success ? bestStreams : [],
        };

        res.json(response);
    } catch (error) {
        console.error('[API Critical Error]', error.message);
        res.status(500).json({
            success: false,
            error: error.message,
        });
    }
});

// =============================================
// Error Handling
// =============================================
// Per-route try/catch blocks handle errors inline to preserve response formats.

// =============================================
// Server Startup
// =============================================
app.listen(PORT, () => {
    const ip = getLocalIp();
    console.log(`\nAura Movies Backend running at: http://${ip}:${PORT}/`);
    console.log(`Active Providers Registered: ${Object.keys(PROVIDER_META).length}`);
    console.log(`ShowBox Cookie: ${process.env.SHOWBOX_COOKIE ? 'Loaded from .env' : 'Not set'}`);
    console.log(`FebBox Region: ${process.env.FEBBOX_REGION || 'USA7 (default)'}\n`);
});
