// MangaDex Library Module for Synthetiq Player
// Content type: image (manga reader)
// API: https://api.mangadex.org/

(function(global) {
  'use strict';

  const BASE_URL = 'https://api.mangadex.org/';
  const COVER_BASE = 'https://uploads.mangadex.org/covers/';
  const DEFAULT_TIMEOUT = 15000;

  // Helper to build URLs without browser APIs
  function buildUrl(path, params) {
    let url = BASE_URL + path;
    if (params && Object.keys(params).length > 0) {
      const queryParts = [];
      for (const key in params) {
        if (Array.isArray(params[key])) {
          for (const val of params[key]) {
            queryParts.push(encodeURIComponent(key) + '=' + encodeURIComponent(val));
          }
        } else if (params[key] !== undefined && params[key] !== null) {
          queryParts.push(encodeURIComponent(key) + '=' + encodeURIComponent(params[key]));
        }
      }
      if (queryParts.length > 0) {
        url += '?' + queryParts.join('&');
      }
    }
    return url;
  }

  // Safe response decoder for fetchv2
  async function decodeResponse(res) {
    if (!res) throw new Error('Empty response');
    
    // Try json() first
    if (typeof res.json === 'function') {
      try {
        const data = await res.json();
        if (data && typeof data === 'object') {
          return data;
        }
      } catch (e) {
        // Fall through to text
      }
    }
    
    // Try text()
    if (typeof res.text === 'function') {
      try {
        const text = await res.text();
        if (text) {
          try {
            return JSON.parse(text);
          } catch (e) {
            throw new Error('Invalid JSON response: ' + text.substring(0, 100));
          }
        }
      } catch (e) {
        // Fall through to body
      }
    }
    
    // Try body as fallback
    if (res.body) {
      try {
        return JSON.parse(res.body);
      } catch (e) {
        throw new Error('Could not parse response body');
      }
    }
    
    throw new Error('Unable to decode response');
  }

  // HTTP GET wrapper
  async function httpGet(path, params) {
    const url = buildUrl(path, params);
    const headers = {
      'Accept': 'application/json',
      'User-Agent': 'Synthetiq-MangaDex-Module/1.0'
    };
    
    if (typeof global.fetchv2 === 'function') {
      const res = await global.fetchv2(url, headers, 'GET', null);
      return decodeResponse(res);
    } else if (typeof fetch === 'function') {
      const res = await fetch(url, { method: 'GET', headers: headers });
      return res.json();
    } else {
      throw new Error('No HTTP client available');
    }
  }

  // Extract title from altTitles array
  function extractTitle(attrs) {
    if (!attrs || !attrs.altTitles) return 'Unknown';
    
    // Prefer English title
    for (const alt of attrs.altTitles) {
      if (alt.en) return alt.en;
    }
    // Fallback to any available title
    for (const alt of attrs.altTitles) {
      for (const key in alt) {
        if (alt[key]) return alt[key];
      }
    }
    return 'Unknown';
  }

  // Extract description
  function extractDescription(attrs) {
    if (!attrs || !attrs.description) return '';
    if (attrs.description.en) return attrs.description.en;
    for (const key in attrs.description) {
      if (attrs.description[key]) return attrs.description[key];
    }
    return '';
  }

  // Build cover image URL
  function buildCoverUrl(mangaId, coverFileName) {
    if (!coverFileName) return '';
    return COVER_BASE + mangaId + '/' + coverFileName;
  }

  // Get cover file name from relationships
  function getCoverFileName(data) {
    if (!data || !data.relationships) return null;
    for (const rel of data.relationships) {
      if (rel.type === 'cover_art' && rel.attributes && rel.attributes.fileName) {
        return rel.attributes.fileName;
      }
    }
    return null;
  }

  // Search handler
  async function searchResults(keyword, page) {
    const limit = 20;
    const offset = (page || 0) * limit;
    
    const params = {
      limit: limit,
      offset: offset,
      title: keyword,
      'includes[]': 'cover_art',
      order: { relevance: 'desc' }
    };
    
    const res = await httpGet('manga', params);
    
    if (res.result !== 'ok' || !res.data || !Array.isArray(res.data)) {
      return [];
    }
    
    const results = [];
    for (const item of res.data) {
      const attrs = item.attributes;
      const mangaId = item.id;
      const coverFile = getCoverFileName(item);
      
      results.push({
        title: extractTitle(attrs),
        href: mangaId,
        image: buildCoverUrl(mangaId, coverFile),
        id: mangaId
      });
    }
    
    return results;
  }

  // Details handler
  async function extractDetails(urlOrId) {
    const mangaId = urlOrId;
    
    const params = {
      'includes[]': 'cover_art'
    };
    
    const res = await httpGet('manga/' + encodeURIComponent(mangaId), params);
    
    if (res.result !== 'ok' || !res.data) {
      throw new Error('Manga not found: ' + mangaId);
    }
    
    const data = res.data;
    const attrs = data.attributes;
    const coverFile = getCoverFileName(data);
    
    return {
      title: extractTitle(attrs),
      description: extractDescription(attrs),
      image: buildCoverUrl(mangaId, coverFile),
      id: mangaId,
      href: mangaId
    };
  }

  // Chapters handler
  async function extractChapters(seriesId) {
    // Fetch chapters with English translation first
    const params = {
      limit: 100,
      translatedLanguage: 'en',
      order: { chapter: 'desc' }
    };
    
    const res = await httpGet('manga/' + encodeURIComponent(seriesId) + '/feed', params);
    
    if (res.result !== 'ok' || !res.data || !Array.isArray(res.data)) {
      return [];
    }
    
    const chapters = [];
    for (const item of res.data) {
      const attrs = item.attributes;
      const chapterNum = attrs.chapter || '0';
      const chapterTitle = attrs.title || '';
      const chapterId = item.id;
      
      chapters.push({
        number: chapterNum,
        href: chapterId,
        subAvailable: true,
        dubAvailable: false
      });
    }
    
    return chapters;
  }

  // Images handler - returns list of image URLs for a chapter
  async function extractImages(chapterHref) {
    const chapterId = chapterHref;
    
    // Get at-home server info
    const res = await httpGet('at-home/server/' + encodeURIComponent(chapterId), {});
    
    if (res.result !== 'ok' || !res.baseUrl || !res.chapter) {
      throw new Error('Failed to get chapter images: ' + chapterId);
    }
    
    const serverUrl = res.baseUrl;
    const hash = res.chapter.hash;
    const pages = res.chapter.data || [];
    
    if (!pages || pages.length === 0) {
      throw new Error('No pages found in chapter');
    }
    
    const images = [];
    for (const pageFile of pages) {
      const imageUrl = serverUrl + '/data/' + hash + '/' + pageFile;
      images.push(imageUrl);
    }
    
    return images;
  }

  // Export handlers on globalThis
  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractChapters = extractChapters;
  globalThis.extractImages = extractImages;

})(typeof globalThis !== 'undefined' ? globalThis : this);
