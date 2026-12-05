const http = require('http')
const { createScorecardMiddleware } = require('../server/scorecardPublic')

const PUBLIC_PORTAL = 'publicportal.aoinnovations.org'

const proxyPublicApi = (req, res) => {
    const headers = { ...req.headers, host: PUBLIC_PORTAL }
    delete headers.connection
    delete headers['proxy-connection']
    const proxyReq = http.request({
        hostname: PUBLIC_PORTAL,
        port: 80,
        path: req.originalUrl || req.url,
        method: req.method,
        headers,
    }, (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
        proxyRes.pipe(res)
    })
    proxyReq.on('error', () => {
        if (res.headersSent) return
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: 'Public data is temporarily unavailable.' }))
    })
    req.pipe(proxyReq)
}

module.exports = function setupProxy(app) {
    app.use('/api/public/scorecard', createScorecardMiddleware())
    app.use('/api', proxyPublicApi)
}
