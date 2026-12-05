const axios = require('axios')

const CMS_BASE_URL = 'https://dddpcms.aoinnovations.org/dddp/api/v1/'
const DISTRICT_ID_PATTERN = /^[A-Za-z][A-Za-z0-9]{10}$/
const YEAR_PATTERN = /^\d{4}$/
const ACTOR = 'public-portal'
const CITIZEN_STATEMENTS = [
    'The Assembly keeps our community clean and manages waste well.',
    'Roads and drains in my area are being built and maintained.',
    'The markets, schools and health facilities in my area are in good condition.',
    'The MMDCE has helped create jobs or support businesses in my area.',
    'The MMDCE is open and honest about how Assembly money is used.',
    'The MMDCE listens to ordinary citizens, including women, youth and persons with disability.',
    'The MMDCE responds to complaints and petitions.',
    'The MMDCE has a good relationship with our chiefs and religious leaders, and peace is maintained.',
    'I have been able to attend or follow Assembly meetings or town halls.',
    'Overall, I am satisfied with the performance of my MMDCE.',
].map((text, index) => ({ id: index + 1, text }))

class ScorecardPublicError extends Error {
    constructor(message, statusCode) {
        super(message)
        this.name = 'ScorecardPublicError'
        this.statusCode = statusCode
    }
}

const configFromEnv = (env = process.env) => ({
    baseURL: env.CMS_BASE_URL || CMS_BASE_URL,
    username: env.CMS_USER || 'admin',
    password: env.CMS_PASS || 'sow12345',
})

const unwrapList = (payload, depth = 0) => {
    if (Array.isArray(payload)) return payload
    if (!payload || typeof payload !== 'object' || depth > 3) return []
    const keys = ['statements', 'data', 'content', 'items', 'result', 'results', 'records']
    for (const key of keys) {
        const nested = unwrapList(payload[key], depth + 1)
        if (nested.length) return nested
    }
    return []
}

const statementText = (item) => {
    const value = item?.statement || item?.statementText || item?.text || item?.question || item?.description || item?.name || item?.title
    return typeof value === 'string' ? value.trim() : ''
}

const statementId = (item) => {
    const value = item?.statementId ?? item?.id
    const id = Number(value)
    return Number.isInteger(id) && id > 0 ? id : null
}

const normalizeStatements = (payload) => unwrapList(payload)
    .map((item, index) => {
        const id = statementId(item)
        const text = statementText(item)
        if (!id || !text) return null
        const order = Number(item.displayOrder ?? item.sortOrder ?? item.sequence ?? item.order)
        return { id, text, order: Number.isFinite(order) ? order : index }
    })
    .filter(Boolean)
    .sort((left, right) => left.order - right.order || left.id - right.id)
    .map(({ id, text }) => ({ id, text }))

const asBoolean = (value, label) => {
    if (value === true || value === false) return value
    if (typeof value === 'string') {
        const text = value.trim().toLowerCase()
        if (text === 'yes' || text === 'true') return true
        if (text === 'no' || text === 'false') return false
    }
    throw new ScorecardPublicError(`${label} is required.`, 400)
}

const cleanText = (value, label, max) => {
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text) throw new ScorecardPublicError(`${label} is required.`, 400)
    if (text.length > max) throw new ScorecardPublicError(`${label} is too long.`, 400)
    return text
}

const buildScorecardSubmission = (input = {}) => {
    const districtId = cleanText(input.districtId, 'District', 11)
    if (!DISTRICT_ID_PATTERN.test(districtId)) throw new ScorecardPublicError('Select a district.', 400)
    const year = cleanText(String(input.year ?? ''), 'Year', 4)
    if (!YEAR_PATTERN.test(year)) throw new ScorecardPublicError('Select a year.', 400)
    if (!Array.isArray(input.ratings) || input.ratings.length === 0) {
        throw new ScorecardPublicError('Rate every statement.', 400)
    }

    const seen = new Set()
    const ratings = input.ratings.map((rating) => {
        const id = Number(rating?.statementId)
        const score = Number(rating?.score)
        if (!Number.isInteger(id) || id <= 0 || seen.has(id)) {
            throw new ScorecardPublicError('Each statement needs one rating.', 400)
        }
        if (!Number.isInteger(score) || score < 1 || score > 5) {
            throw new ScorecardPublicError('Rate every statement from 1 to 5.', 400)
        }
        seen.add(id)
        return { statementId: id, score }
    })

    return {
        id: 0,
        districtId,
        community: cleanText(input.community, 'Community', 120),
        gender: cleanText(input.gender, 'Gender', 40),
        ageCategory: cleanText(input.ageCategory, 'Age category', 40),
        disabilityStatus: cleanText(input.disabilityStatus, 'Disability status', 40),
        assemblyContactPast12Months: asBoolean(
            input.assemblyContactPast12Months ?? input.assemblyContact,
            'Assembly contact',
        ),
        year,
        createdBy: ACTOR,
        updatedBy: ACTOR,
        ratings,
    }
}

const upstreamError = (error) => {
    if (error instanceof ScorecardPublicError) return error
    const status = error.response?.status
    const upstreamMessage = error.response?.data?.message || error.response?.data?.error
    if (status === 400) {
        return new ScorecardPublicError(
            typeof upstreamMessage === 'string' ? upstreamMessage.slice(0, 240) : 'The scorecard could not be saved.',
            400,
        )
    }
    if (status === 404) return new ScorecardPublicError('No scorecard was found for that district and year.', 404)
    if (status === 401 || status === 403) return new ScorecardPublicError('The CMS scorecard service requires a sign-in.', status)
    return new ScorecardPublicError('The citizen scorecard is temporarily unavailable.', 503)
}

const createScorecardPublicService = ({ baseURL, username, password, httpClient = axios, timeout = 20000 } = {}) => {
    if (!baseURL) throw new ScorecardPublicError('The citizen scorecard service is not configured.', 503)
    const client = httpClient.create({
        baseURL: `${baseURL.replace(/\/+$/, '')}/`,
        ...(username && password ? { auth: { username, password } } : {}),
        timeout,
        headers: { Accept: 'application/json' },
    })

    const request = async (run) => {
        try {
            return (await run()).data
        } catch (error) {
            throw upstreamError(error)
        }
    }

    const statementsFrom = async (path) => {
        const payload = await request(() => client.get(path))
        return normalizeStatements(payload)
    }

    return {
        async getStatements() {
            try {
                const statements = await statementsFrom('npe/scorecard/statements')
                if (statements.length) return { statements }
                const all = await statementsFrom('npe/scorecard/statements/all')
                if (all.length) return { statements: all }
            } catch (error) {
                if (!(error instanceof ScorecardPublicError) || error.statusCode === 400) throw error
            }
            return { statements: CITIZEN_STATEMENTS }
        },
        async getAllStatements() {
            try {
                const statements = await statementsFrom('npe/scorecard/statements/all')
                if (statements.length) return { statements }
            } catch (error) {
                if (!(error instanceof ScorecardPublicError) || error.statusCode === 400) throw error
            }
            return { statements: CITIZEN_STATEMENTS }
        },
        async getDistrict(districtId, year) {
            if (!DISTRICT_ID_PATTERN.test(districtId) || !YEAR_PATTERN.test(String(year))) {
                throw new ScorecardPublicError('District and year are required.', 400)
            }
            return request(() => client.get(`npe/scorecard/district/${encodeURIComponent(districtId)}/${encodeURIComponent(year)}`))
        },
        async submit(input) {
            const payload = buildScorecardSubmission(input)
            return request(() => client.post('npe/scorecard', payload, {
                headers: { 'Content-Type': 'application/json' },
            }))
        },
    }
}

const readJsonBody = (request, limit = 65536) => new Promise((resolve, reject) => {
    if (request.body && typeof request.body === 'object' && !Buffer.isBuffer(request.body)) {
        resolve(request.body)
        return
    }
    const chunks = []
    let size = 0
    let settled = false
    const finish = (error, value) => {
        if (settled) return
        settled = true
        if (error) reject(error)
        else resolve(value)
    }
    request.on('data', (chunk) => {
        size += chunk.length
        if (size > limit) {
            finish(new ScorecardPublicError('Scorecard payload is too large.', 413))
            request.destroy()
            return
        }
        chunks.push(chunk)
    })
    request.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8').trim()
        if (!raw) {
            finish(null, {})
            return
        }
        try {
            finish(null, JSON.parse(raw))
        } catch (error) {
            finish(new ScorecardPublicError('Scorecard payload must be JSON.', 400))
        }
    })
    request.on('error', (error) => finish(error))
})

const sendJson = (response, statusCode, body) => {
    const payload = JSON.stringify(body)
    response.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(payload),
    })
    response.end(payload)
}

const createScorecardMiddleware = ({ env = process.env } = {}) => {
    let service = null
    const getService = () => {
        if (!service) service = createScorecardPublicService(configFromEnv(env))
        return service
    }

    return async (req, res) => {
        const pathname = new URL(req.originalUrl || req.url, 'http://localhost').pathname
        try {
            if (req.method === 'GET' && pathname === '/api/public/scorecard/statements') {
                sendJson(res, 200, await getService().getStatements())
                return
            }
            if (req.method === 'GET' && pathname === '/api/public/scorecard/statements/all') {
                sendJson(res, 200, await getService().getAllStatements())
                return
            }
            const district = pathname.match(/^\/api\/public\/scorecard\/district\/([^/]+)\/([^/]+)$/)
            if (req.method === 'GET' && district) {
                sendJson(res, 200, await getService().getDistrict(decodeURIComponent(district[1]), decodeURIComponent(district[2])))
                return
            }
            if (req.method === 'POST' && pathname === '/api/public/scorecard') {
                const body = await readJsonBody(req)
                sendJson(res, 201, await getService().submit(body))
                return
            }
            const allowed = req.method === 'GET' || req.method === 'POST'
            sendJson(res, allowed ? 404 : 405, { error: allowed ? 'Not found.' : 'Method not allowed.' })
        } catch (error) {
            if (error instanceof ScorecardPublicError) {
                sendJson(res, error.statusCode, { error: error.message })
                return
            }
            console.error(`Citizen scorecard request failed (${error.code || error.name || 'request-error'})`)
            sendJson(res, 503, { error: 'The citizen scorecard is temporarily unavailable.' })
        }
    }
}

module.exports = {
    CITIZEN_STATEMENTS,
    ScorecardPublicError,
    buildScorecardSubmission,
    configFromEnv,
    createScorecardMiddleware,
    createScorecardPublicService,
    normalizeStatements,
    readJsonBody,
}
