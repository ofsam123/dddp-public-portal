const test = require('node:test')
const assert = require('node:assert/strict')
const {
    buildScorecardSubmission,
    createScorecardPublicService,
    normalizeStatements,
    ScorecardPublicError,
} = require('./scorecardPublic')

const validInput = {
    districtId: 'Sx46D8NTlAS',
    community: ' Kukuom ',
    gender: 'Female',
    ageCategory: '25–34',
    disabilityStatus: 'No',
    assemblyContactPast12Months: true,
    year: 2026,
    ratings: [{ statementId: 3, score: 5 }, { statementId: '4', score: 2 }],
}

test('buildScorecardSubmission maps the public form onto the CMS body', () => {
    assert.deepEqual(buildScorecardSubmission(validInput), {
        id: 0,
        districtId: 'Sx46D8NTlAS',
        community: 'Kukuom',
        gender: 'Female',
        ageCategory: '25–34',
        disabilityStatus: 'No',
        assemblyContactPast12Months: true,
        year: '2026',
        createdBy: 'public-portal',
        updatedBy: 'public-portal',
        ratings: [{ statementId: 3, score: 5 }, { statementId: 4, score: 2 }],
    })
    const { assemblyContactPast12Months, ...withoutFlag } = validInput
    assert.equal(buildScorecardSubmission({ ...withoutFlag, assemblyContact: 'No' }).assemblyContactPast12Months, false)
})

test('buildScorecardSubmission rejects a public geography slug', () => {
    assert.throws(
        () => buildScorecardSubmission({ ...validInput, districtId: 'district-ahafo-asunafo-north' }),
        (error) => error instanceof ScorecardPublicError && error.statusCode === 400,
    )
})

test('normalizeStatements reads common CMS list shapes', () => {
    assert.deepEqual(normalizeStatements({
        data: {
            content: [
                { statementId: 2, statement: ' Roads and drains are maintained. ', displayOrder: 2 },
                { id: 1, text: 'The Assembly keeps our community clean.', order: 1 },
            ],
        },
    }), [
        { id: 1, text: 'The Assembly keeps our community clean.' },
        { id: 2, text: 'Roads and drains are maintained.' },
    ])
})

test('scorecard service posts only the allow-listed CMS path', async () => {
    const calls = []
    const httpClient = {
        create() {
            return {
                get(path) {
                    calls.push(['GET', path])
                    return Promise.resolve({ data: [{ id: 1, statement: 'Overall, I am satisfied.' }] })
                },
                post(path, body) {
                    calls.push(['POST', path, body.createdBy])
                    return Promise.resolve({ data: { id: 44 } })
                },
            }
        },
    }
    const service = createScorecardPublicService({
        baseURL: 'https://cms.example/dddp/api/v1/',
        username: 'user',
        password: 'pass',
        httpClient,
    })

    assert.deepEqual(await service.getStatements(), {
        statements: [{ id: 1, text: 'Overall, I am satisfied.' }],
    })
    assert.deepEqual(await service.submit(validInput), { id: 44 })
    assert.deepEqual(calls, [
        ['GET', 'npe/scorecard/statements'],
        ['POST', 'npe/scorecard', 'public-portal'],
    ])
})

test('scorecard service posts to the CMS when local credentials are missing', async () => {
    const calls = []
    const httpClient = {
        create(config) {
            assert.equal(config.auth, undefined)
            assert.equal(config.baseURL, 'https://dddpcms.aoinnovations.org/dddp/api/v1/')
            return {
                get() {
                    return Promise.reject({ response: { status: 401 } })
                },
                post(path) {
                    calls.push(path)
                    return Promise.resolve({ data: { id: 9 } })
                },
            }
        },
    }
    const service = createScorecardPublicService({
        baseURL: 'https://dddpcms.aoinnovations.org/dddp/api/v1/',
        httpClient,
    })
    const statements = await service.getStatements()
    assert.equal(statements.statements.length, 10)
    assert.deepEqual(await service.submit(validInput), { id: 9 })
    assert.deepEqual(calls, ['npe/scorecard'])
})
