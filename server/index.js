require('dotenv').config({ quiet: true })

const http = require('http')
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const { createDddpGeographyContextAdapter } = require('./publicGeography')
const {
    createActivitySeriesLoader,
    createDddpNationalBreakdownsAdapter,
} = require('./publicAggregates')
const {
    createAvailableYearsLoader,
    createDddpSummaryAdapter,
    createRegionalSummaryLoader,
    PublicSummaryError,
} = require('./publicSummary')
const { createDddpAapSummaryAdapter, createDddpPwdaProgrammesSummaryAdapter } = require('./publicDatasetAggregates')
const { createDeliveryLoader } = require('./publicDelivery')
const { createSchoolProfileLoader } = require('./publicSchools')
const { createDpatPublicService, DpatPublicError } = require('./dpatPublic')
const { createLisaPublicService, LisaPublicError, LISA_ROUTE_PREFIX } = require('./lisaPublic')
const { createLisaClimateService, LisaClimateError, CLIMATE_ROUTE_PREFIX } = require('./lisaClimate')
const { createScorecardMiddleware } = require('./scorecardPublic')

const PORT = Number(process.env.PORT || 3001)
const BUILD_DIR = path.resolve(__dirname, '..', 'build')
const CACHE_TTL_MS = Number(process.env.PUBLIC_GEOGRAPHY_CACHE_TTL_MS || 15 * 60 * 1000)
const AVAILABLE_YEARS_CACHE_TTL_MS = Number(process.env.PUBLIC_AVAILABLE_YEARS_CACHE_TTL_MS || 6 * 60 * 60 * 1000)
const CONTENT_TYPES = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
    '.webp': 'image/webp',
}
const COMPRESSIBLE_EXTENSIONS = new Set(['.css', '.html', '.js', '.json', '.svg', '.txt'])

let geographyCache = null
let geographyPending = null
let geographyAdapter = null
let summaryAdapter = null
let regionalSummaryLoader = null
let availableYearsLoader = null
let availableYearsCache = null
let availableYearsPending = null
let nationalBreakdownsAdapter = null
let activitySeriesLoader = null
let aapSummaryAdapter = null
let pwdaProgrammesSummaryAdapter = null
const summaryCache = new Map()
const summaryPending = new Map()
const regionalSummaryCache = new Map()
const regionalSummaryPending = new Map()
const nationalBreakdownsCache = new Map()
const nationalBreakdownsPending = new Map()
const activitySeriesCache = new Map()
const activitySeriesPending = new Map()
const datasetSummaryCache = new Map()
const datasetSummaryPending = new Map()

const sendJson = (response, statusCode, body) => {
    response.writeHead(statusCode, {
        'Cache-Control': statusCode === 200 ? 'public, max-age=300, stale-while-revalidate=600' : 'no-store',
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
    })
    response.end(JSON.stringify(body))
}

const getGeographyAdapter = () => {
    if (!geographyAdapter) {
        geographyAdapter = createDddpGeographyContextAdapter({
            baseURL: process.env.DDDP_API_BASE_URL,
            username: process.env.DDDP_API_USERNAME,
            password: process.env.DDDP_API_PASSWORD,
        })
    }
    return geographyAdapter
}

const loadGeographyContext = async () => {
    if (geographyCache && Date.now() - geographyCache.createdAt < CACHE_TTL_MS) return geographyCache.value
    if (geographyPending) return geographyPending

    geographyPending = getGeographyAdapter()()
        .then((value) => {
            geographyCache = { createdAt: Date.now(), value }
            return value
        })
        .finally(() => {
            geographyPending = null
        })
    return geographyPending
}

const getSummaryAdapter = () => {
    if (!summaryAdapter) {
        summaryAdapter = createDddpSummaryAdapter({
            baseURL: process.env.DDDP_API_BASE_URL,
            username: process.env.DDDP_API_USERNAME,
            password: process.env.DDDP_API_PASSWORD,
            loadGeographyContext,
        })
    }
    return summaryAdapter
}

const loadPublicSummary = async (input) => {
    const cacheKey = `${input.year || ''}|${input.regionSlug || ''}|${input.districtSlug || ''}`
    const cached = summaryCache.get(cacheKey)
    if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) return cached.value
    if (summaryPending.has(cacheKey)) return summaryPending.get(cacheKey)

    const pending = getSummaryAdapter()(input)
        .then((value) => {
            summaryCache.set(cacheKey, { createdAt: Date.now(), value })
            return value
        })
        .finally(() => {
            summaryPending.delete(cacheKey)
        })
    summaryPending.set(cacheKey, pending)
    return pending
}

const getRegionalSummaryLoader = () => {
    if (!regionalSummaryLoader) {
        regionalSummaryLoader = createRegionalSummaryLoader({
            loadGeographyContext,
            loadSummary: loadPublicSummary,
        })
    }
    return regionalSummaryLoader
}

const getAvailableYearsLoader = () => {
    if (!availableYearsLoader) {
        availableYearsLoader = createAvailableYearsLoader({
            baseURL: process.env.DDDP_API_BASE_URL,
            username: process.env.DDDP_API_USERNAME,
            password: process.env.DDDP_API_PASSWORD,
            loadGeographyContext,
        })
    }
    return availableYearsLoader
}

const loadAvailableYears = async () => {
    if (availableYearsCache && Date.now() - availableYearsCache.createdAt < AVAILABLE_YEARS_CACHE_TTL_MS) {
        return availableYearsCache.value
    }
    if (availableYearsPending) return availableYearsPending

    availableYearsPending = getAvailableYearsLoader()()
        .then((value) => {
            availableYearsCache = { createdAt: Date.now(), value }
            return value
        })
        .finally(() => {
            availableYearsPending = null
        })
    return availableYearsPending
}

const getNationalBreakdownsAdapter = () => {
    if (!nationalBreakdownsAdapter) {
        nationalBreakdownsAdapter = createDddpNationalBreakdownsAdapter({
            baseURL: process.env.DDDP_API_BASE_URL,
            username: process.env.DDDP_API_USERNAME,
            password: process.env.DDDP_API_PASSWORD,
            loadGeographyContext,
        })
    }
    return nationalBreakdownsAdapter
}

const loadNationalBreakdowns = async ({ year }) => {
    const cacheKey = String(year || '')
    const cached = nationalBreakdownsCache.get(cacheKey)
    if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) return cached.value
    if (nationalBreakdownsPending.has(cacheKey)) return nationalBreakdownsPending.get(cacheKey)

    const pending = getNationalBreakdownsAdapter()({ year })
        .then((value) => {
            nationalBreakdownsCache.set(cacheKey, { createdAt: Date.now(), value })
            return value
        })
        .finally(() => nationalBreakdownsPending.delete(cacheKey))
    nationalBreakdownsPending.set(cacheKey, pending)
    return pending
}

const getActivitySeriesLoader = () => {
    if (!activitySeriesLoader) activitySeriesLoader = createActivitySeriesLoader({ loadSummary: loadPublicSummary })
    return activitySeriesLoader
}

const loadActivitySeries = async ({ from, to }) => {
    const cacheKey = `${from || ''}|${to || ''}`
    const cached = activitySeriesCache.get(cacheKey)
    if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) return cached.value
    if (activitySeriesPending.has(cacheKey)) return activitySeriesPending.get(cacheKey)

    const pending = getActivitySeriesLoader()({ from, to })
        .then((value) => {
            activitySeriesCache.set(cacheKey, { createdAt: Date.now(), value })
            return value
        })
        .finally(() => activitySeriesPending.delete(cacheKey))
    activitySeriesPending.set(cacheKey, pending)
    return pending
}

const getDatasetSummaryAdapter = (dataset) => {
    if (dataset === 'aap') {
        if (!aapSummaryAdapter) aapSummaryAdapter = createDddpAapSummaryAdapter({
            baseURL: process.env.DDDP_API_BASE_URL,
            username: process.env.DDDP_API_USERNAME,
            password: process.env.DDDP_API_PASSWORD,
            loadGeographyContext,
        })
        return aapSummaryAdapter
    }
    if (!pwdaProgrammesSummaryAdapter) pwdaProgrammesSummaryAdapter = createDddpPwdaProgrammesSummaryAdapter({ loadGeographyContext })
    return pwdaProgrammesSummaryAdapter
}

const loadDatasetSummary = (dataset, input) => {
    const key = `${dataset}|${input.year || ''}|${input.regionSlug || ''}|${input.districtSlug || ''}`
    const cached = datasetSummaryCache.get(key)
    if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) return Promise.resolve(cached.value)
    if (datasetSummaryPending.has(key)) return datasetSummaryPending.get(key)
    const pending = getDatasetSummaryAdapter(dataset)(input)
        .then((value) => {
            datasetSummaryCache.set(key, { createdAt: Date.now(), value })
            return value
        })
        .finally(() => datasetSummaryPending.delete(key))
    datasetSummaryPending.set(key, pending)
    return pending
}

const handlePublicGeography = async (response) => {
    try {
        const value = await loadGeographyContext()
        sendJson(response, 200, value.publicGeography)
    } catch (error) {
        console.error(`Public geography refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'Public geography is temporarily unavailable.' })
    }
}

const handlePublicSummary = async (requestUrl, response) => {
    const input = {
        year: requestUrl.searchParams.get('year'),
        regionSlug: requestUrl.searchParams.get('regionSlug') || undefined,
        districtSlug: requestUrl.searchParams.get('districtSlug') || undefined,
    }
    try {
        const value = await loadPublicSummary(input)
        sendJson(response, 200, value)
    } catch (error) {
        if (error instanceof PublicSummaryError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`Public summary refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'Public summary is temporarily unavailable.' })
    }
}

const handlePublicAvailableYears = async (response) => {
    try {
        sendJson(response, 200, await loadAvailableYears())
    } catch (error) {
        console.error(`Public year discovery failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'Public data years are temporarily unavailable.' })
    }
}

const handlePublicRegionalSummaries = async (requestUrl, response) => {
    const year = requestUrl.searchParams.get('year')
    const cached = regionalSummaryCache.get(year)
    if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
        sendJson(response, 200, cached.value)
        return
    }

    try {
        let pending = regionalSummaryPending.get(year)
        if (!pending) {
            pending = getRegionalSummaryLoader()({ year })
                .then((value) => {
                    regionalSummaryCache.set(year, { createdAt: Date.now(), value })
                    return value
                })
                .finally(() => {
                    regionalSummaryPending.delete(year)
                })
            regionalSummaryPending.set(year, pending)
        }
        const value = await pending
        sendJson(response, 200, value)
    } catch (error) {
        if (error instanceof PublicSummaryError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`Public regional summaries refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'Public regional summaries are temporarily unavailable.' })
    }
}

const handlePublicNationalBreakdowns = async (requestUrl, response) => {
    try {
        const value = await loadNationalBreakdowns({ year: requestUrl.searchParams.get('year') })
        sendJson(response, 200, value)
    } catch (error) {
        if (error instanceof PublicSummaryError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`Public national breakdown refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'Public national breakdowns are temporarily unavailable.' })
    }
}

const handlePublicActivitySeries = async (requestUrl, response) => {
    try {
        const value = await loadActivitySeries({
            from: requestUrl.searchParams.get('from'),
            to: requestUrl.searchParams.get('to'),
        })
        sendJson(response, 200, value)
    } catch (error) {
        if (error instanceof PublicSummaryError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`Public activity series refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'Public activity series is temporarily unavailable.' })
    }
}

const handlePublicDatasetSummary = async (dataset, requestUrl, response) => {
    try {
        const value = await loadDatasetSummary(dataset, {
            year: requestUrl.searchParams.get('year'),
            regionSlug: requestUrl.searchParams.get('regionSlug') || undefined,
            districtSlug: requestUrl.searchParams.get('districtSlug') || undefined,
        })
        sendJson(response, 200, value)
    } catch (error) {
        if (error instanceof PublicSummaryError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`Public ${dataset} summary refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: `Public ${dataset} summary is temporarily unavailable.` })
    }
}

let deliveryLoader = null
const getDeliveryLoader = () => {
    if (!deliveryLoader) {
        deliveryLoader = createDeliveryLoader({
            baseURL: process.env.DDDP_API_BASE_URL,
            username: process.env.DDDP_API_USERNAME,
            password: process.env.DDDP_API_PASSWORD,
            loadGeographyContext,
            ttlMs: CACHE_TTL_MS,
        })
    }
    return deliveryLoader
}

let schoolProfileLoader = null
const getSchoolProfileLoader = () => {
    if (!schoolProfileLoader) {
        schoolProfileLoader = createSchoolProfileLoader({
            baseURL: process.env.DDDP_API_BASE_URL,
            username: process.env.DDDP_API_USERNAME,
            password: process.env.DDDP_API_PASSWORD,
            loadGeographyContext,
        })
    }
    return schoolProfileLoader
}

const scopeInput = (requestUrl) => ({
    year: requestUrl.searchParams.get('year'),
    regionSlug: requestUrl.searchParams.get('regionSlug') || undefined,
    districtSlug: requestUrl.searchParams.get('districtSlug') || undefined,
})

const handlePublicAggregate = async (label, load, response) => {
    try {
        sendJson(response, 200, await load())
    } catch (error) {
        if (error instanceof PublicSummaryError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`Public ${label} refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: `Public ${label} data is temporarily unavailable.` })
    }
}

let dpatService = null
const getDpatService = () => {
    if (!dpatService) {
        dpatService = createDpatPublicService({
            cms: {
                baseURL: process.env.CMS_BASE_URL || 'https://dddpcms.aoinnovations.org/dddp/api/v1/',
                username: process.env.CMS_USER,
                password: process.env.CMS_PASS,
            },
            dhis2: {
                baseURL: process.env.DHIS2_BASE_URL || process.env.DDDP_API_BASE_URL,
                username: process.env.DHIS2_USER || process.env.DDDP_API_USERNAME,
                password: process.env.DHIS2_PASS || process.env.DDDP_API_PASSWORD,
            },
            classificationScale: process.env.DPAT_CLASSIFICATION_SCALE || 'official',
            publishedYears: process.env.DPAT_PUBLISHED_YEARS
                ? process.env.DPAT_PUBLISHED_YEARS.split(',').map((year) => Number(year.trim())).filter(Number.isInteger)
                : null,
            maxConcurrent: Number(process.env.DPAT_UPSTREAM_CONCURRENCY || 20),
            ttl: process.env.DPAT_SCORES_CACHE_TTL_MS ? { scores: Number(process.env.DPAT_SCORES_CACHE_TTL_MS) } : undefined,
        })
    }
    return dpatService
}

const DPAT_ROUTES = [
    [/^\/api\/public\/dpat\/years$/, (service) => service.getYears()],
    [/^\/api\/public\/dpat\/geo\/regions$/, (service) => service.getRegions()],
    [/^\/api\/public\/dpat\/geo\/districts$/, (service) => service.getDistricts()],
    [/^\/api\/public\/dpat\/scores\/([^/]+)$/, (service, [year]) => service.getYearScores(year)],
    [/^\/api\/public\/dpat\/scores\/([^/]+)\/regions$/, (service, [year]) => service.getRegionScores(year)],
    [/^\/api\/public\/dpat\/scores\/([^/]+)\/thematic-areas$/, (service, [year]) => service.getThematicAreaScores(year)],
    [/^\/api\/public\/dpat\/scores\/([^/]+)\/district\/([^/]+)$/, (service, [year, districtId]) => service.getDistrictScores(year, districtId)],
    [/^\/api\/public\/dpat\/indicators\/([^/]+)$/, (service, [year]) => service.getIndicators(year)],
]

const handleDpatRequest = async (pathname, response) => {
    const route = DPAT_ROUTES.find(([pattern]) => pattern.test(pathname))
    if (!route) {
        sendJson(response, 404, { error: 'Not found.' })
        return
    }
    try {
        const params = pathname.match(route[0]).slice(1).map(decodeURIComponent)
        sendJson(response, 200, await route[1](getDpatService(), params))
    } catch (error) {
        if (error instanceof DpatPublicError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`DPAT public data refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'DPAT results are temporarily unavailable.' })
    }
}

let lisaService = null
const handleLisaRequest = async (requestUrl, response) => {
    if (!lisaService) lisaService = createLisaPublicService({ baseURL: process.env.LISA_BASE_URL || undefined })
    try {
        sendJson(response, 200, await lisaService.get(requestUrl))
    } catch (error) {
        if (error instanceof LisaPublicError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`LISA public data refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'Climate information is temporarily unavailable.' })
    }
}

let climateService = null
const getClimateService = () => {
    if (!climateService) {
        climateService = createLisaClimateService({
            baseURL: process.env.DHIS2_BASE_URL || process.env.DDDP_API_BASE_URL,
            username: process.env.DHIS2_USER || process.env.DDDP_API_USERNAME,
            password: process.env.DHIS2_PASS || process.env.DDDP_API_PASSWORD,
            ttlMs: process.env.CLIMATE_CACHE_TTL_MS ? Number(process.env.CLIMATE_CACHE_TTL_MS) : undefined,
        })
    }
    return climateService
}

const handleClimateRequest = async (pathname, response) => {
    try {
        if (pathname === `${CLIMATE_ROUTE_PREFIX}/overview`) {
            sendJson(response, 200, await getClimateService().getOverview())
            return
        }
        const photoMatch = pathname.match(new RegExp(`^${CLIMATE_ROUTE_PREFIX}/photos/([A-Za-z0-9]{11})/([A-Za-z0-9]{11})$`))
        if (photoMatch) {
            const photo = await getClimateService().getPhoto(photoMatch[1], photoMatch[2])
            response.writeHead(200, {
                'Cache-Control': 'public, max-age=86400',
                'Content-Type': photo.contentType,
                'X-Content-Type-Options': 'nosniff',
            })
            response.end(photo.body)
            return
        }
        sendJson(response, 404, { error: 'Not found.' })
    } catch (error) {
        if (error instanceof LisaClimateError) {
            sendJson(response, error.statusCode, { error: error.message })
            return
        }
        console.error(`Climate records refresh failed (${error.code || error.name || 'request-error'})`)
        sendJson(response, 503, { error: 'Climate records are temporarily unavailable.' })
    }
}

const sendStaticFile = (request, requestPath, response) => {
    const requestedFile = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '')
    const resolvedFile = path.resolve(BUILD_DIR, requestedFile)
    const safeFile = resolvedFile.startsWith(`${BUILD_DIR}${path.sep}`) ? resolvedFile : path.join(BUILD_DIR, 'index.html')
    const file = fs.existsSync(safeFile) && fs.statSync(safeFile).isFile() ? safeFile : path.join(BUILD_DIR, 'index.html')

    const extension = path.extname(file).toLowerCase()
    const isIndex = path.basename(file) === 'index.html'
    const isHashedAsset = requestPath.startsWith('/static/')
    const isPublicData = requestPath.startsWith('/data/')
    const acceptsGzip = /\bgzip\b/.test(request.headers['accept-encoding'] || '')
    const shouldCompress = acceptsGzip && COMPRESSIBLE_EXTENSIONS.has(extension)
    const headers = {
        'Cache-Control': isIndex
            ? 'no-cache'
            : isHashedAsset ? 'public, max-age=31536000, immutable'
            : isPublicData ? 'public, max-age=86400'
            : 'public, max-age=3600',
        'Content-Type': CONTENT_TYPES[extension] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
    }
    if (shouldCompress) {
        headers['Content-Encoding'] = 'gzip'
        headers.Vary = 'Accept-Encoding'
    }

    response.writeHead(200, headers)
    if (request.method === 'HEAD') {
        response.end()
        return
    }

    const source = fs.createReadStream(file)
    source.on('error', () => response.destroy())
    if (shouldCompress) {
        source.pipe(zlib.createGzip()).pipe(response)
    } else {
        source.pipe(response)
    }
}

const scorecardMiddleware = createScorecardMiddleware()

const server = http.createServer(async (request, response) => {
    const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`)

    if (requestUrl.pathname === '/api/public/scorecard' || requestUrl.pathname.startsWith('/api/public/scorecard/')) {
        await scorecardMiddleware(request, response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/geography') {
        await handlePublicGeography(response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/available-years') {
        await handlePublicAvailableYears(response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/summary') {
        await handlePublicSummary(requestUrl, response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/regional-summaries') {
        await handlePublicRegionalSummaries(requestUrl, response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/national-breakdowns') {
        await handlePublicNationalBreakdowns(requestUrl, response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/activity-series') {
        await handlePublicActivitySeries(requestUrl, response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/aap-summary') {
        await handlePublicDatasetSummary('aap', requestUrl, response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/pwda-programmes-summary') {
        await handlePublicDatasetSummary('pwda-programmes', requestUrl, response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/delivery') {
        await handlePublicAggregate('delivery', () => getDeliveryLoader().getSummary(scopeInput(requestUrl)), response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/delivery-series') {
        await handlePublicAggregate('delivery series', () => getDeliveryLoader().getSeries({
            from: requestUrl.searchParams.get('from'),
            to: requestUrl.searchParams.get('to'),
        }), response)
        return
    }

    if (request.method === 'GET' && requestUrl.pathname === '/api/public/schools') {
        await handlePublicAggregate('school profile', () => getSchoolProfileLoader().getSummary(scopeInput(requestUrl)), response)
        return
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendJson(response, 405, { error: 'Method not allowed.' })
        return
    }

    if (requestUrl.pathname.startsWith('/api/public/dpat/')) {
        await handleDpatRequest(requestUrl.pathname, response)
        return
    }

    if (requestUrl.pathname.startsWith(`${LISA_ROUTE_PREFIX}/`)) {
        await handleLisaRequest(requestUrl, response)
        return
    }

    if (requestUrl.pathname.startsWith(`${CLIMATE_ROUTE_PREFIX}/`)) {
        await handleClimateRequest(requestUrl.pathname, response)
        return
    }

    sendStaticFile(request, requestUrl.pathname, response)
})

const start = (port = PORT) => {
    if (server.listening) return server
    if (!fs.existsSync(path.join(BUILD_DIR, 'index.html'))) {
        console.warn(`No production build found at ${BUILD_DIR}; run "npm run build" so the site pages can be served.`)
    }
    server.listen(port, () => {
        console.log(`Public portal listening on port ${port}`)
        try {
            getDpatService().warm().catch((error) => console.error(`DPAT warm-up failed (${error.code || error.name || 'request-error'})`))
        } catch (error) {
            console.error(`DPAT service is not configured (${error.message})`)
        }
        loadAvailableYears()
            .then(({ latestYear }) => getDeliveryLoader().warm(latestYear))
            .catch((error) => console.error(`Delivery warm-up failed (${error.code || error.name || 'request-error'})`))
    })
    return server
}

if (require.main === module) start()

module.exports = {
    start,
    handlePublicAvailableYears,
    handlePublicGeography,
    handlePublicActivitySeries,
    handlePublicNationalBreakdowns,
    handlePublicRegionalSummaries,
    handlePublicSummary,
    server,
}
