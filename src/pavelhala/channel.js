'use strict';

/** The English YouTube companion to Pavel Hala's primary research archive. */
const PAVELHALA_CHANNEL = 'spreadcharts';
const PAVELHALA_HANDLE = '@spreadcharts';
const PAVELHALA_SOURCE_URLS = {
  videos: `https://www.youtube.com/${PAVELHALA_HANDLE}/videos`,
};
const PAVELHALA_SOURCE_URL = PAVELHALA_SOURCE_URLS.videos;
const TRANSCRIPT_DEFAULTS = {
  subLangs: 'en-orig,en',
  sttLanguage: 'en',
  vttSuffix: 'spreadcharts',
};

function channelFromSourceUrl(sourceUrl) {
  return String(sourceUrl || '').toLowerCase().includes('@spreadcharts')
    ? PAVELHALA_CHANNEL : '';
}

module.exports = {
  PAVELHALA_CHANNEL,
  PAVELHALA_HANDLE,
  PAVELHALA_SOURCE_URL,
  PAVELHALA_SOURCE_URLS,
  TRANSCRIPT_DEFAULTS,
  channelFromSourceUrl,
};
