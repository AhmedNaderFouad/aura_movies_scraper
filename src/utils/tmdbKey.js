/**
 * Return the TMDB API key configured via environment variables.
 * @returns {string} The TMDB API key, or an empty string if unset.
 */
function getTmdbApiKey() {
    return process.env.TMDB_API_KEY || '';
}

module.exports = { getTmdbApiKey };
