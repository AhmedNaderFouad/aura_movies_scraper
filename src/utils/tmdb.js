const { getTmdbApiKey } = require('./tmdbKey');

/**
 * Fetch TMDB metadata details for a movie or TV show.
 * @param {'movie'|'tv'} type - TMDB media type.
 * @param {string|number} tmdbId - TMDB identifier.
 * @returns {Promise<Object>} Parsed TMDB response payload.
 */
async function getDetails(type, tmdbId) {
    const apiKey = getTmdbApiKey();
    if (!apiKey) throw new Error('TMDB API key missing');
    const url = `https://api.themoviedb.org/3/${type}/${tmdbId}?api_key=${apiKey}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`TMDB error: ${res.status}`);
    return res.json();
}

/**
 * Resolve the IMDb ID for a given TMDB entry.
 * @param {'movie'|'tv'} type - TMDB media type.
 * @param {string|number} tmdbId - TMDB identifier.
 * @returns {Promise<string|null>} IMDb ID or null if unavailable.
 */
async function resolveImdbId(type, tmdbId) {
    const apiKey = getTmdbApiKey();
    if (!apiKey) throw new Error('TMDB API key missing');
    const url = `https://api.themoviedb.org/3/${type}/${tmdbId}/external_ids?api_key=${apiKey}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    return data.imdb_id || null;
}

/**
 * Search TMDB by title and optional year, returning the top match's IMDb ID.
 * @param {string} title - Media title to search for.
 * @param {string|number} [year] - Optional release year filter.
 * @param {string} [type] - Media type ('series' maps to 'tv', otherwise 'movie').
 * @returns {Promise<string|null>} IMDb ID or null if not found.
 */
async function tmdbTitleToImdbId(title, year, type) {
    const apiKey = getTmdbApiKey();
    if (!apiKey) return null;
    const searchType = type === 'series' ? 'tv' : 'movie';
    const url = `https://api.themoviedb.org/3/search/${searchType}?api_key=${apiKey}&query=${encodeURIComponent(title)}${year ? `&year=${year}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const result = data.results?.[0];
    if (!result) return null;
    const idUrl = `https://api.themoviedb.org/3/${searchType}/${result.id}/external_ids?api_key=${apiKey}`;
    const idRes = await fetch(idUrl);
    if (!idRes.ok) return null;
    const idData = await idRes.json();
    return idData.imdb_id || null;
}

module.exports = { getDetails, resolveImdbId, tmdbTitleToImdbId };
