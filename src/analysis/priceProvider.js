const fs = require('node:fs/promises');
const https = require('node:https');
const path = require('node:path');

const LOOKUP_PADDING_DAYS = 10;
const REQUEST_TIMEOUT_MS = 15000;

function minDateKey(left, right) {
  if (!left) {
    return right;
  }

  if (!right) {
    return left;
  }

  return left <= right ? left : right;
}

function maxDateKey(left, right) {
  if (!left) {
    return right;
  }

  if (!right) {
    return left;
  }

  return left >= right ? left : right;
}

function parseDateKey(value) {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date key: ${value}`);
  }

  return parsed;
}

function formatDateKey(date) {
  return date.toISOString().slice(0, 10);
}

function shiftDateKey(value, days) {
  const shifted = parseDateKey(value);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return formatDateKey(shifted);
}

function toUnixSeconds(value, addOneDay = false) {
  const parsed = parseDateKey(value);
  if (addOneDay) {
    parsed.setUTCDate(parsed.getUTCDate() + 1);
  }

  return Math.floor(parsed.getTime() / 1000);
}

// Yahoo share classes use a dash (BRK.B -> BRK-B). Exchange suffixes
// must keep the dot (CEZ.PR, RHM.DE, VOD.L). Blindly swapping every dot
// for a dash breaks non-US listings.
const YAHOO_EXCHANGE_SUFFIXES = new Set([
  'PR', 'DE', 'L', 'TO', 'HK', 'PA', 'AS', 'SW', 'MI', 'MC', 'VI', 'ST',
  'CO', 'HE', 'OL', 'T', 'AX', 'NZ', 'JO', 'SA', 'MX', 'KS', 'KQ', 'TW',
  'SS', 'SZ', 'BO', 'NS', 'JK', 'SI', 'BR', 'LS', 'AT', 'IR', 'IC', 'F', 'NYB',
]);

// The VENDOR's suffixes, not the market's.
//
// A broker writes the exchange it trades on and Yahoo writes its own name
// for the same exchange, so the same instrument has two spellings:
// `RHM.XETRA` and `RHM.DE`, `IDUS.LSE` and `IDUS.L`, `MC.PA` and `MC.PA`.
//
// Measured 2026-11-26 over every form a Czech broker's position screen
// carried: all nine `.XETRA` forms and all ten `.LSE` forms return HTTP
// 404 from Yahoo, and every one of their equivalents resolves. So the
// vendor suffix is translated here, where the symbol that is FETCHED is
// decided, and a reader may keep the broker's own spelling in its
// record.
const VENDOR_EXCHANGE_SUFFIXES = new Map([
  ['LSE', 'L'],      // London Stock Exchange -> Yahoo's .L
  ['UK', 'L'],       // and the .UK spelling of the same exchange
  ['XETRA', 'DE'],   // the Xetra cash market -> Yahoo's .DE
]);

/**
 * A price as a number, or null when there is no price.
 *
 * WHY IT IS HERE AND NOT IN EVERY TOOL
 *
 * Nine copies of this lived in the outcome tools, and eight of them
 * agreed: an empty string is NOT a price. The ninth did not -- it was
 * `Number(value)`, and `Number('')` is `0`, so a MISSING price became
 * `0`: the row carried a price of zero, and it was not counted in
 * `missing_prices` either, because zero is a finite number. The row
 * vanished from the denominator without being reported.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function finitePrice(value) {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeTickerSymbol(ticker) {
  const raw = String(ticker || '').trim().toUpperCase();
  if (!raw) return '';
  const exchangeMatch = raw.match(/\.([A-Z]{1,4})$/);
  if (exchangeMatch && YAHOO_EXCHANGE_SUFFIXES.has(exchangeMatch[1])) {
    return raw;
  }
  const vendorMatch = raw.match(/\.([A-Z]{1,6})$/);
  if (vendorMatch && VENDOR_EXCHANGE_SUFFIXES.has(vendorMatch[1])) {
    return `${raw.slice(0, vendorMatch.index)}.${VENDOR_EXCHANGE_SUFFIXES.get(vendorMatch[1])}`;
  }
  const match = raw.match(/^([A-Z0-9]+)[\.\-]([A-Z]{1,4})$/);
  if (!match) return raw.replace(/\./g, '-');
  const base = match[1];
  const suffix = match[2];
  if (YAHOO_EXCHANGE_SUFFIXES.has(suffix)) {
    return base + '.' + suffix;
  }
  // Share class: BRK.B / BRK-B -> BRK-B
  return base + '-' + suffix;
}

function buildCacheFilePath(cacheDirectory, symbol) {
  return path.join(cacheDirectory, `${symbol}.json`);
}

async function readCacheFile(cacheFilePath) {
  try {
    const content = await fs.readFile(cacheFilePath, 'utf8');
    return JSON.parse(content);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return null;
    }

    throw error;
  }
}

async function writeCacheFile(cacheFilePath, payload) {
  await fs.mkdir(path.dirname(cacheFilePath), { recursive: true });
  await fs.writeFile(cacheFilePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function mergePricePoints(existingPoints, incomingPoints) {
  const merged = new Map();

  for (const point of [...existingPoints, ...incomingPoints]) {
    if (!point || !point.date || !Number.isFinite(point.price)) {
      continue;
    }

    merged.set(point.date, point);
  }

  return [...merged.values()].sort((left, right) => left.date.localeCompare(right.date));
}

function cacheCoversRange(cacheEntry, fromDate, toDate) {
  // `missing_ticker` / `no_market_data` are terminal (Yahoo genuinely has no
  // quotes for that symbol). `network_error` is intentionally NOT terminal
  // because shouldPersistCache() excludes it from disk, and a transient
  // network blip must not permanently prevent the ticker from resolving once
  // connectivity returns.
  const terminalEmptyStatus = cacheEntry
    && ['missing_ticker', 'no_market_data'].includes(cacheEntry.status);
  if (terminalEmptyStatus) {
    return true;
  }

  // An empty-prices `network_error` entry still has `from_date` / `to_date`
  // populated, so the coverage check below would otherwise report the range
  // as "covered" and skip the retry. Short-circuit explicitly so the caller
  // re-fetches.
  if (cacheEntry && cacheEntry.status === 'network_error') {
    return false;
  }

  return Boolean(
    cacheEntry
    && cacheEntry.from_date
    && cacheEntry.to_date
    && Array.isArray(cacheEntry.prices)
    && cacheEntry.from_date <= fromDate
    && cacheEntry.to_date >= toDate
  );
}

function shouldPersistCache(cacheEntry) {
  return cacheEntry && cacheEntry.status !== 'network_error';
}

function defaultRequestJson(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 ReverePortfolioAnalyzer'
      }
    }, (response) => {
      const { statusCode } = response;
      let body = '';

      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        if (statusCode !== 200) {
          reject(new Error(`Yahoo Finance request failed with status ${statusCode}`));
          return;
        }

        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });

    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error('Yahoo Finance request timed out'));
    });
    request.on('error', reject);
  });
}

function buildPricePoints(responsePayload) {
  const result = responsePayload && responsePayload.chart && Array.isArray(responsePayload.chart.result)
    ? responsePayload.chart.result[0]
    : null;
  if (!result || !Array.isArray(result.timestamp)) {
    return [];
  }

  const timestamps = result.timestamp;
  const quote = result.indicators
    && Array.isArray(result.indicators.quote)
    && result.indicators.quote[0]
    ? result.indicators.quote[0]
    : {};
  const closeSeries = Array.isArray(quote.close) ? quote.close : [];
  const openSeries = Array.isArray(quote.open) ? quote.open : [];
  const highSeries = Array.isArray(quote.high) ? quote.high : [];
  const lowSeries = Array.isArray(quote.low) ? quote.low : [];
  const volumeSeries = Array.isArray(quote.volume) ? quote.volume : [];
  const adjustedSeries = result.indicators
    && Array.isArray(result.indicators.adjclose)
    && result.indicators.adjclose[0]
    && Array.isArray(result.indicators.adjclose[0].adjclose)
    ? result.indicators.adjclose[0].adjclose
    : [];

  const points = [];
  for (let index = 0; index < timestamps.length; index += 1) {
    const timestamp = timestamps[index];
    const adjustedClose = Number(adjustedSeries[index]);
    const close = Number(closeSeries[index]);
    const open = Number(openSeries[index]);
    const high = Number(highSeries[index]);
    const low = Number(lowSeries[index]);
    const volume = Number(volumeSeries[index]);
    const price = Number.isFinite(adjustedClose)
      ? adjustedClose
      : close;
    if (!Number.isFinite(price)) {
      continue;
    }

    points.push({
      date: formatDateKey(new Date(timestamp * 1000)),
      price: Number(price.toFixed(6)),
      open: Number.isFinite(open) ? Number(open.toFixed(6)) : null,
      high: Number.isFinite(high) ? Number(high.toFixed(6)) : null,
      low: Number.isFinite(low) ? Number(low.toFixed(6)) : null,
      close: Number.isFinite(close) ? Number(close.toFixed(6)) : Number(price.toFixed(6)),
      volume: Number.isFinite(volume) ? volume : null,
      source: Number.isFinite(adjustedClose) ? 'adjclose' : 'close'
    });
  }

  return points;
}

function selectPricePoint(points, targetDate) {
  if (!Array.isArray(points) || !points.length) {
    return null;
  }

  let bestPastOrSame = null;
  let bestFuture = null;
  for (const point of points) {
    if (point.date <= targetDate) {
      bestPastOrSame = point;
      continue;
    }

    bestFuture = point;
    break;
  }

  if (bestPastOrSame) {
    return {
      ...bestPastOrSame,
      lookupMode: bestPastOrSame.date === targetDate ? 'exact_or_same_day' : 'previous_trading_day'
    };
  }

  if (!bestFuture) {
    return null;
  }

  return {
    ...bestFuture,
    lookupMode: 'next_trading_day'
  };
}

function isOkStatus(value) {
  return String(value || '').startsWith('ok');
}

function summarizePositionPriceStatus(points) {
  const failedPoint = points.find((point) => point && !isOkStatus(point.priceStatus));
  if (failedPoint) {
    return failedPoint.priceStatus;
  }

  const modes = new Set(points.filter(Boolean).map((point) => point.lookupMode));
  if (modes.has('next_trading_day')) {
    return 'ok_with_forward_fill';
  }

  if (modes.has('previous_trading_day')) {
    return 'ok_with_previous_close';
  }

  return 'ok';
}

function createUnconfiguredPriceProvider() {
  return {
    async getPositionPrices(position) {
      return {
        entryPrice: '',
        entryPriceDate: '',
        exitPrice: '',
        exitPriceDate: '',
        markDate: position.mark_date || '',
        markPrice: '',
        markPriceDate: '',
        priceSource: 'none',
        priceStatus: 'provider_unconfigured'
      };
    },
    async getPricePoint() {
      return {
        price: '',
        priceDate: '',
        priceSource: 'none',
        priceStatus: 'provider_unconfigured'
      };
    }
  };
}

function createYahooPriceProvider(options = {}) {
  const cacheDirectory = options.cacheDirectory || path.join(process.cwd(), 'data', 'price_cache', 'yahoo');
  const defaultFromDate = options.defaultFromDate || '';
  const defaultToDate = options.defaultToDate || '';
  const defaultRangeFloor = defaultFromDate ? shiftDateKey(defaultFromDate, -LOOKUP_PADDING_DAYS) : '';
  const defaultRangeCeiling = defaultToDate ? shiftDateKey(defaultToDate, LOOKUP_PADDING_DAYS) : '';
  const prefetchConcurrency = Number.isFinite(options.prefetchConcurrency) && options.prefetchConcurrency > 0
    ? options.prefetchConcurrency
    : 8;
  const requestJson = options.requestJson || defaultRequestJson;
  const inMemoryCache = new Map();
  const pointLookupCache = new Map();

  async function loadTickerSeries(ticker, fromDate, toDate) {
    const symbol = normalizeTickerSymbol(ticker);
    if (!symbol) {
      return {
        prices: [],
        source: 'yahoo_chart',
        status: 'missing_ticker',
        symbol
      };
    }

    const cacheFilePath = buildCacheFilePath(cacheDirectory, symbol);
    let cacheEntry = inMemoryCache.get(symbol) || await readCacheFile(cacheFilePath);
    if (cacheEntry) {
      inMemoryCache.set(symbol, cacheEntry);
    }

    if (!cacheCoversRange(cacheEntry, fromDate, toDate)) {
      const requestedFrom = minDateKey(
        cacheEntry && cacheEntry.from_date,
        minDateKey(fromDate, defaultRangeFloor || defaultFromDate)
      );
      const requestedTo = maxDateKey(
        cacheEntry && cacheEntry.to_date,
        maxDateKey(toDate, defaultRangeCeiling || defaultToDate)
      );
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&period1=${toUnixSeconds(requestedFrom)}&period2=${toUnixSeconds(requestedTo, true)}&includeAdjustedClose=true`;

      try {
        const payload = await requestJson(url);
        const incomingPrices = buildPricePoints(payload);
        const mergedPrices = mergePricePoints(cacheEntry && Array.isArray(cacheEntry.prices) ? cacheEntry.prices : [], incomingPrices);
        cacheEntry = {
          fetched_at: new Date().toISOString(),
          from_date: requestedFrom,
          prices: mergedPrices,
          status: mergedPrices.length ? 'ok' : 'no_market_data',
          symbol,
          to_date: requestedTo
        };
        inMemoryCache.set(symbol, cacheEntry);
        if (shouldPersistCache(cacheEntry)) {
          await writeCacheFile(cacheFilePath, cacheEntry);
        }
      } catch (error) {
        if (cacheEntry && Array.isArray(cacheEntry.prices) && cacheEntry.prices.length) {
          return {
            ...cacheEntry,
            source: 'yahoo_chart',
            status: 'cache_stale_network_error'
          };
        }

        cacheEntry = {
          error: error.message,
          fetched_at: new Date().toISOString(),
          from_date: requestedFrom,
          prices: [],
          status: 'network_error',
          source: 'yahoo_chart',
          symbol,
          to_date: requestedTo
        };
        inMemoryCache.set(symbol, cacheEntry);
        return cacheEntry;
      }
    }

    if (!cacheEntry || !Array.isArray(cacheEntry.prices) || cacheEntry.prices.length === 0) {
      return {
        ...(cacheEntry || { prices: [], symbol }),
        source: 'yahoo_chart',
        status: cacheEntry && cacheEntry.status ? cacheEntry.status : 'no_market_data'
      };
    }

    return {
      ...(cacheEntry || { prices: [], symbol }),
      source: 'yahoo_chart',
      status: 'ok'
    };
  }

  async function getPricePoint(ticker, targetDate) {
    if (!ticker || !targetDate) {
      return {
        price: '',
        priceDate: '',
        priceSource: 'yahoo_chart',
        priceStatus: 'missing_lookup_input'
      };
    }

    const pointCacheKey = `${normalizeTickerSymbol(ticker)}|${targetDate}`;
    if (pointLookupCache.has(pointCacheKey)) {
      return pointLookupCache.get(pointCacheKey);
    }

    const pointPromise = (async () => {
      const fromDate = shiftDateKey(targetDate, -LOOKUP_PADDING_DAYS);
      const toDate = shiftDateKey(targetDate, LOOKUP_PADDING_DAYS);
      const series = await loadTickerSeries(ticker, fromDate, toDate);
      if (!Array.isArray(series.prices) || !series.prices.length) {
        return {
          price: '',
          priceDate: '',
          priceSource: 'yahoo_chart',
          priceStatus: series.status || 'no_market_data'
        };
      }

      const selectedPoint = selectPricePoint(series.prices, targetDate);
      if (!selectedPoint) {
        return {
          price: '',
          priceDate: '',
          priceSource: 'yahoo_chart',
          priceStatus: 'price_not_found'
        };
      }

      return {
        lookupMode: selectedPoint.lookupMode,
        price: selectedPoint.price,
        priceDate: selectedPoint.date,
        priceSource: `yahoo_chart_${selectedPoint.source}`,
        priceStatus: selectedPoint.lookupMode === 'exact_or_same_day'
          ? 'ok'
          : `ok_${selectedPoint.lookupMode}`
      };
    })();

    pointLookupCache.set(pointCacheKey, pointPromise);
    try {
      const resolved = await pointPromise;
      if (resolved && resolved.priceStatus === 'network_error') {
        // Do not let a transient network failure stick in the per-lookup cache;
        // the next call for the same (ticker, date) must be allowed to retry.
        pointLookupCache.delete(pointCacheKey);
      }
      return resolved;
    } catch (error) {
      pointLookupCache.delete(pointCacheKey);
      throw error;
    }
  }

  async function getPositionPrices(position) {
    const entryPoint = await getPricePoint(position.ticker, position.entry_date);
    const exitPoint = position.exit_date
      ? await getPricePoint(position.ticker, position.exit_date)
      : null;
    const markPoint = position.is_open === 'true' && position.mark_date
      ? await getPricePoint(position.ticker, position.mark_date)
      : null;

    return {
      entryPrice: entryPoint.price,
      entryPriceDate: entryPoint.priceDate,
      exitPrice: exitPoint ? exitPoint.price : '',
      exitPriceDate: exitPoint ? exitPoint.priceDate : '',
      markDate: markPoint && markPoint.priceDate ? markPoint.priceDate : (position.mark_date || ''),
      markPrice: markPoint ? markPoint.price : '',
      markPriceDate: markPoint ? markPoint.priceDate : '',
      priceSource: [entryPoint, exitPoint, markPoint]
        .filter(Boolean)
        .map((point) => point.priceSource)
        .filter(Boolean)
        .filter((value, index, values) => values.indexOf(value) === index)
        .join('|') || 'yahoo_chart',
      priceStatus: summarizePositionPriceStatus([entryPoint, exitPoint, markPoint])
    };
  }

  async function prefetchTickers(tickers) {
    const uniqueTickers = [...new Set((tickers || [])
      .map((ticker) => normalizeTickerSymbol(ticker))
      .filter(Boolean))];
    if (!uniqueTickers.length) {
      return;
    }

    const sharedFromDate = defaultRangeFloor || defaultFromDate;
    const sharedToDate = defaultRangeCeiling || defaultToDate;
    let nextIndex = 0;

    async function worker() {
      while (nextIndex < uniqueTickers.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        const ticker = uniqueTickers[currentIndex];
        await loadTickerSeries(ticker, sharedFromDate || shiftDateKey(formatDateKey(new Date()), -LOOKUP_PADDING_DAYS), sharedToDate || formatDateKey(new Date()));
      }
    }

    const workerCount = Math.min(prefetchConcurrency, uniqueTickers.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  async function getOhlcvSeries(ticker, fromDate, toDate) {
    const series = await loadTickerSeries(ticker, fromDate, toDate);
    const prices = Array.isArray(series.prices) ? series.prices : [];
    return {
      symbol: series.symbol || normalizeTickerSymbol(ticker),
      status: series.status || (prices.length ? 'ok' : 'no_market_data'),
      from_date: series.from_date || fromDate || '',
      to_date: series.to_date || toDate || '',
      bars: prices.map((point) => ({
        date: point.date,
        open: Number.isFinite(point.open) ? point.open : (Number.isFinite(point.price) ? point.price : null),
        high: Number.isFinite(point.high) ? point.high : (Number.isFinite(point.price) ? point.price : null),
        low: Number.isFinite(point.low) ? point.low : (Number.isFinite(point.price) ? point.price : null),
        close: Number.isFinite(point.close) ? point.close : (Number.isFinite(point.price) ? point.price : null),
        price: Number.isFinite(point.price) ? point.price : null,
        volume: Number.isFinite(point.volume) ? point.volume : null,
        source: point.source || 'close',
      })),
    };
  }

  return {
    prefetchTickers,
    getPositionPrices,
    getPricePoint,
    getOhlcvSeries,
    loadTickerSeries,
  };
}

module.exports = {
  createUnconfiguredPriceProvider,
  createYahooPriceProvider,
  finitePrice,
  normalizeTickerSymbol,
  selectPricePoint
};
