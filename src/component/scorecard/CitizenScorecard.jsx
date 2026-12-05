import React, { useEffect, useMemo, useState } from 'react'
import NavBar from '../header/NavBar'
import PublicFooter from '../footer/PublicFooter'
import ExploreBreadcrumbs from '../explore/components/ExploreBreadcrumbs'
import HeroBackdrop from '../shared/HeroBackdrop'
import { loadPublicAvailableYears } from '../explore/services/publicDataService'
import './CitizenScorecard.css'

const SCORECARD_API = 'https://dddpcms.aoinnovations.org/dddp/api/v1/npe/scorecard'
const SCORECARD_AUTH = {
    username: 'admin',
    password: 'sow12345',
}

const scorecardHeaders = (headers = {}) => ({
    Accept: 'application/json',
    Authorization: `Basic ${btoa(`${SCORECARD_AUTH.username}:${SCORECARD_AUTH.password}`)}`,
    ...headers,
})

const SCALE = [
    { value: 1, label: 'Strongly disagree' },
    { value: 2, label: 'Disagree' },
    { value: 3, label: 'Neither' },
    { value: 4, label: 'Agree' },
    { value: 5, label: 'Strongly agree' },
]

const FALLBACK_QUESTIONS = [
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

const GENDERS = ['Female', 'Male', 'Prefer not to say']
const AGE_CATEGORIES = ['18–24', '25–34', '35–44', '45–54', '55–64', '65 and above']
const DISABILITY_STATUSES = ['Yes', 'No', 'Prefer not to say']
const CONTACT_OPTIONS = ['Yes', 'No']

const EMPTY_PROFILE = {
    districtId: '',
    year: '',
    community: '',
    gender: '',
    ageCategory: '',
    disabilityStatus: '',
    assemblyContact: '',
}

const ratingKey = (id) => String(id)

const emptyRatings = (questions) => Object.fromEntries(questions.map((question) => [ratingKey(question.id), null]))

const scaleLabel = (value) => SCALE.find((item) => item.value === value)?.label || ''

const StarMark = () => (
    <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 1.7l2.16 4.64 5.04.62-3.74 3.46.98 5.08L10 13.16 5.56 15.5l.98-5.08L2.8 6.96l5.04-.62L10 1.7z" />
    </svg>
)

const Stars = ({ count }) => (
    <span className="scorecard-stars" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => <StarMark key={index} />)}
    </span>
)

const readJson = async (response) => {
    try {
        return await response.json()
    } catch (error) {
        return null
    }
}

const statementsFromPayload = (payload) => {
    const list = Array.isArray(payload)
        ? payload
        : payload?.statements || payload?.content || payload?.data || []
    if (!Array.isArray(list)) return []
    return list
        .map((item, index) => {
            const id = Number(item?.statementId ?? item?.id)
            const text = item?.statement || item?.text || item?.question
            if (!Number.isInteger(id) || id <= 0 || typeof text !== 'string' || !text.trim()) return null
            const order = Number(item.order ?? item.displayOrder ?? index)
            return { id, text: text.trim(), order: Number.isFinite(order) ? order : index }
        })
        .filter(Boolean)
        .sort((left, right) => left.order - right.order || left.id - right.id)
        .map(({ id, text }) => ({ id, text }))
}

const responseMessage = (body, fallback) => {
    if (typeof body === 'string' && body.trim()) return body.trim()
    if (typeof body?.error === 'string' && body.error.trim()) return body.error.trim()
    if (typeof body?.message === 'string' && body.message.trim()) return body.message.trim()
    return fallback
}

const CitizenScorecard = () => {
    const [profile, setProfile] = useState(EMPTY_PROFILE)
    const [questions, setQuestions] = useState(FALLBACK_QUESTIONS)
    const [statementsReady, setStatementsReady] = useState(false)
    const [statementsError, setStatementsError] = useState('')
    const [districts, setDistricts] = useState([])
    const [districtsLoading, setDistrictsLoading] = useState(true)
    const [years, setYears] = useState([])
    const [ratings, setRatings] = useState(() => emptyRatings(FALLBACK_QUESTIONS))
    const [errors, setErrors] = useState({})
    const [submitError, setSubmitError] = useState('')
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [toast, setToast] = useState(null)
    const [result, setResult] = useState(null)

    useEffect(() => {
        const controller = new AbortController()
        fetch(`${SCORECARD_API}/statements`, { headers: scorecardHeaders(), signal: controller.signal })
            .then(async (response) => {
                const payload = await readJson(response)
                if (!response.ok) throw new Error(responseMessage(payload, 'Citizen scorecard statements are unavailable.'))
                const statements = statementsFromPayload(payload)
                if (!statements.length) throw new Error('unavailable')
                return statements
            })
            .then((statements) => {
                setQuestions(statements)
                setRatings(emptyRatings(statements))
                setStatementsReady(true)
                setStatementsError('')
            })
            .catch((error) => {
                if (error.name === 'AbortError') return
                setQuestions(FALLBACK_QUESTIONS)
                setRatings(emptyRatings(FALLBACK_QUESTIONS))
                setStatementsReady(true)
                setStatementsError('')
            })
        return () => controller.abort()
    }, [])

    useEffect(() => {
        const controller = new AbortController()
        fetch('/api/public/dpat/geo/districts', { headers: { Accept: 'application/json' }, signal: controller.signal })
            .then(async (response) => {
                if (!response.ok) throw new Error('Districts are unavailable.')
                const payload = await response.json()
                return Array.isArray(payload) ? payload : []
            })
            .then((payload) => setDistricts(payload.filter((district) => district?.districtId && district?.districtName)))
            .catch((error) => {
                if (error.name === 'AbortError') return
                setDistricts([])
            })
            .finally(() => {
                if (!controller.signal.aborted) setDistrictsLoading(false)
            })
        return () => controller.abort()
    }, [])

    useEffect(() => {
        let cancelled = false
        loadPublicAvailableYears()
            .then((payload) => {
                if (cancelled) return
                const available = payload?.years?.length ? payload.years : [new Date().getFullYear()]
                const latest = payload?.latestYear || available[available.length - 1]
                setYears(available)
                setProfile((current) => (current.year ? current : { ...current, year: String(latest) }))
            })
            .catch(() => {
                if (cancelled) return
                const year = new Date().getFullYear()
                setYears([year])
                setProfile((current) => (current.year ? current : { ...current, year: String(year) }))
            })
        return () => {
            cancelled = true
        }
    }, [])

    useEffect(() => {
        if (!toast) return undefined
        const timer = window.setTimeout(() => setToast(null), 4200)
        return () => window.clearTimeout(timer)
    }, [toast])

    const districtGroups = useMemo(() => {
        const groups = new Map()
        districts.forEach((district) => {
            const region = district.regionName || 'Other'
            if (!groups.has(region)) groups.set(region, [])
            groups.get(region).push(district)
        })
        return [...groups.entries()]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([region, regionDistricts]) => ({
                region,
                districts: regionDistricts.slice().sort((left, right) => left.districtName.localeCompare(right.districtName)),
            }))
    }, [districts])

    const selectedDistrict = districts.find((district) => district.districtId === profile.districtId) || null
    const answeredCount = questions.filter((question) => ratings[ratingKey(question.id)]).length
    const average = answeredCount
        ? questions.reduce((sum, question) => sum + (ratings[ratingKey(question.id)] || 0), 0) / answeredCount
        : null
    const profileComplete = Object.values(profile).every((value) => String(value).trim())

    const setProfileField = (field, value) => {
        setProfile((current) => ({ ...current, [field]: value }))
        setErrors((current) => {
            if (!current[field]) return current
            const next = { ...current }
            delete next[field]
            return next
        })
    }

    const setRating = (id, value) => {
        const key = ratingKey(id)
        setRatings((current) => ({ ...current, [key]: value }))
        setErrors((current) => {
            if (!current[key] && !current.ratings) return current
            const next = { ...current }
            delete next[key]
            delete next.ratings
            return next
        })
    }

    const validate = () => {
        const next = {}
        if (!profile.districtId) next.districtId = 'Select your district.'
        if (!profile.year) next.year = 'Select a year.'
        if (!profile.community.trim()) next.community = 'Enter your community.'
        if (!profile.gender) next.gender = 'Select a gender.'
        if (!profile.ageCategory) next.ageCategory = 'Select an age category.'
        if (!profile.disabilityStatus) next.disabilityStatus = 'Select a disability status.'
        if (!profile.assemblyContact) next.assemblyContact = 'Say whether you have had contact with the Assembly.'
        const missingRatings = questions.filter((question) => !ratings[ratingKey(question.id)])
        if (missingRatings.length) {
            next.ratings = 'Rate every statement from 1 to 5.'
            missingRatings.forEach((question) => {
                next[ratingKey(question.id)] = 'Choose a rating.'
            })
        }
        return next
    }

    const onSubmit = async (event) => {
        event.preventDefault()
        const nextErrors = validate()
        setErrors(nextErrors)
        const firstKey = Object.keys(nextErrors)[0]
        if (firstKey) {
            const target = document.getElementById(
                firstKey === 'ratings' ? `scorecard-${questions.find((question) => nextErrors[ratingKey(question.id)])?.id}` : `scorecard-${firstKey}`,
            )
            target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            const focusable = target?.querySelector('input, select, button') || target
            focusable?.focus()
            setToast({ tone: 'error', message: 'Complete the highlighted fields before submitting.' })
            return
        }

        if (!statementsReady) {
            setSubmitError(statementsError || 'Citizen scorecard statements are unavailable.')
            return
        }

        setIsSubmitting(true)
        setSubmitError('')
        setToast(null)
        const startedAt = Date.now()
        const payload = {
            id: 0,
            districtId: profile.districtId,
            community: profile.community.trim(),
            gender: profile.gender,
            ageCategory: profile.ageCategory,
            disabilityStatus: profile.disabilityStatus,
            assemblyContactPast12Months: profile.assemblyContact === 'Yes',
            year: profile.year,
            createdBy: 'public-portal',
            updatedBy: 'public-portal',
            ratings: questions.map((question) => ({
                statementId: Number(question.id),
                score: ratings[ratingKey(question.id)],
            })),
        }

        try {
            const response = await fetch(SCORECARD_API, {
                method: 'POST',
                headers: scorecardHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify(payload),
            })
            const body = await readJson(response)
            if (!response.ok) {
                throw new Error(response.status === 401
                    ? 'The CMS scorecard service requires a sign-in.'
                    : responseMessage(body, 'The scorecard could not be saved.'))
            }
            const remaining = 700 - (Date.now() - startedAt)
            if (remaining > 0) await new Promise((resolve) => window.setTimeout(resolve, remaining))
            setToast({ tone: 'success', message: 'Your scorecard has been submitted.' })
            setResult({
                profile: {
                    ...profile,
                    community: profile.community.trim(),
                    districtName: selectedDistrict?.districtName || '',
                    regionName: selectedDistrict?.regionName || '',
                },
                questions,
                ratings: { ...ratings },
                average: questions.reduce((sum, question) => sum + ratings[ratingKey(question.id)], 0) / questions.length,
            })
            window.scrollTo({ top: 0, behavior: 'smooth' })
        } catch (error) {
            const remaining = 700 - (Date.now() - startedAt)
            if (remaining > 0) await new Promise((resolve) => window.setTimeout(resolve, remaining))
            const message = error.message || 'The scorecard could not be saved.'
            setSubmitError(message)
            setToast({ tone: 'error', message })
        } finally {
            setIsSubmitting(false)
        }
    }

    const startAnother = () => {
        setProfile((current) => ({ ...EMPTY_PROFILE, year: current.year }))
        setRatings(emptyRatings(questions))
        setErrors({})
        setSubmitError('')
        setToast(null)
        setResult(null)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    return (
        <div className="scorecard">
            <NavBar />
            <main>
                <header className="pt-page-hero scorecard-hero">
                    <HeroBackdrop />
                    <div className="pt-container">
                        <ExploreBreadcrumbs items={[
                            { label: 'Home', href: '/' },
                            { label: 'Score card' },
                            { label: 'Citizen Scorecard' },
                        ]} />
                        <span className="pt-eyebrow scorecard-hero__eyebrow"><i aria-hidden="true" /> Citizen evaluation</span>
                        <h1>Citizen Scorecard</h1>
                        <p className="pt-page-hero__lead">
                            Citizens rate their MMDCE on this platform, online or during a physical interview. These ratings make up 20% of the final evaluation score.
                        </p>
                        <ul className="scorecard-facts">
                            <li><strong>{questions.length}</strong><span>statements about the MMDCE and the Assembly</span></li>
                            <li><strong>1–5</strong><span>from strongly disagree to strongly agree</span></li>
                            <li><strong>20%</strong><span>of the final evaluation score</span></li>
                        </ul>
                    </div>
                </header>

                <section className="pt-section pt-section--tint scorecard-body" aria-label="Citizen Scorecard form">
                    <div className="pt-container">
                        {result ? (
                            <ScorecardReceipt result={result} onAnother={startAnother} />
                        ) : (
                            <div className="scorecard-layout">
                                <form className="scorecard-form" onSubmit={onSubmit} noValidate>
                                    <section className="scorecard-panel" aria-labelledby="scorecard-profile-title">
                                        <div className="scorecard-panel__head">
                                            <span className="section-kicker">Respondent profile</span>
                                            <h2 id="scorecard-profile-title">About you</h2>
                                            <p>District, community, and a few details that help read the ratings. Do not enter your name.</p>
                                        </div>
                                        <div className="scorecard-profile">
                                            <Field
                                                id="scorecard-districtId"
                                                label="District"
                                                error={errors.districtId}
                                                className="scorecard-field--district"
                                            >
                                                <select
                                                    id="scorecard-districtId"
                                                    value={profile.districtId}
                                                    aria-invalid={Boolean(errors.districtId)}
                                                    onChange={(event) => setProfileField('districtId', event.target.value)}
                                                >
                                                    <option value="">{districtsLoading ? 'Loading districts…' : 'Select a district'}</option>
                                                    {districtGroups.map((group) => (
                                                        <optgroup key={group.region} label={group.region}>
                                                            {group.districts.map((district) => (
                                                                <option key={district.districtId} value={district.districtId}>{district.districtName}</option>
                                                            ))}
                                                        </optgroup>
                                                    ))}
                                                </select>
                                            </Field>
                                            <Field
                                                id="scorecard-year"
                                                label="Year"
                                                error={errors.year}
                                                className="scorecard-field--year"
                                            >
                                                <select
                                                    id="scorecard-year"
                                                    value={profile.year}
                                                    aria-invalid={Boolean(errors.year)}
                                                    onChange={(event) => setProfileField('year', event.target.value)}
                                                >
                                                    <option value="">{years.length ? 'Select a year' : 'Loading years…'}</option>
                                                    {[...years].reverse().map((year) => (
                                                        <option key={year} value={year}>{year}</option>
                                                    ))}
                                                </select>
                                            </Field>
                                            <Field
                                                id="scorecard-community"
                                                label="Community"
                                                error={errors.community}
                                                className="scorecard-field--community scorecard-field--wide"
                                            >
                                                <input
                                                    id="scorecard-community"
                                                    type="text"
                                                    maxLength={80}
                                                    value={profile.community}
                                                    placeholder="Town, suburb or community"
                                                    aria-invalid={Boolean(errors.community)}
                                                    onChange={(event) => setProfileField('community', event.target.value)}
                                                />
                                            </Field>
                                            <Field id="scorecard-gender" label="Gender" error={errors.gender}>
                                                <select
                                                    id="scorecard-gender"
                                                    value={profile.gender}
                                                    aria-invalid={Boolean(errors.gender)}
                                                    onChange={(event) => setProfileField('gender', event.target.value)}
                                                >
                                                    <option value="">Select</option>
                                                    {GENDERS.map((option) => <option key={option} value={option}>{option}</option>)}
                                                </select>
                                            </Field>
                                            <Field id="scorecard-ageCategory" label="Age category" error={errors.ageCategory}>
                                                <select
                                                    id="scorecard-ageCategory"
                                                    value={profile.ageCategory}
                                                    aria-invalid={Boolean(errors.ageCategory)}
                                                    onChange={(event) => setProfileField('ageCategory', event.target.value)}
                                                >
                                                    <option value="">Select</option>
                                                    {AGE_CATEGORIES.map((option) => <option key={option} value={option}>{option}</option>)}
                                                </select>
                                            </Field>
                                            <Field id="scorecard-disabilityStatus" label="Disability status" error={errors.disabilityStatus}>
                                                <select
                                                    id="scorecard-disabilityStatus"
                                                    value={profile.disabilityStatus}
                                                    aria-invalid={Boolean(errors.disabilityStatus)}
                                                    onChange={(event) => setProfileField('disabilityStatus', event.target.value)}
                                                >
                                                    <option value="">Select</option>
                                                    {DISABILITY_STATUSES.map((option) => <option key={option} value={option}>{option}</option>)}
                                                </select>
                                            </Field>
                                            <Field
                                                id="scorecard-assemblyContact"
                                                label="Have you had contact with the Assembly in the past 12 months?"
                                                error={errors.assemblyContact}
                                                className="scorecard-field--wide"
                                            >
                                                <select
                                                    id="scorecard-assemblyContact"
                                                    value={profile.assemblyContact}
                                                    aria-invalid={Boolean(errors.assemblyContact)}
                                                    onChange={(event) => setProfileField('assemblyContact', event.target.value)}
                                                >
                                                    <option value="">Select</option>
                                                    {CONTACT_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                                                </select>
                                            </Field>
                                        </div>
                                    </section>

                                    <section className="scorecard-panel" aria-labelledby="scorecard-questions-title">
                                        <div className="scorecard-panel__head">
                                            <span className="section-kicker">Potential citizen scorecard questions</span>
                                            <h2 id="scorecard-questions-title">Rate each statement</h2>
                                            <p>Give one to five stars. One star is strongly disagree. Five stars is strongly agree.</p>
                                        </div>
                                        <ol className="scorecard-scale-key" aria-label="Rating scale">
                                            {SCALE.map((item) => (
                                                <li key={item.value}>
                                                    <Stars count={item.value} />
                                                    <span>{item.label}</span>
                                                </li>
                                            ))}
                                        </ol>
                                        {statementsError && <p className="scorecard-form-error" role="alert">{statementsError}</p>}
                                        {errors.ratings && <p className="scorecard-form-error" role="alert">{errors.ratings}</p>}
                                        <ol className="scorecard-questions">
                                            {questions.map((question, index) => (
                                                <li key={question.id} id={`scorecard-${question.id}`} className={errors[ratingKey(question.id)] ? 'is-missing' : undefined}>
                                                    <fieldset>
                                                        <legend>
                                                            <span>{index + 1}</span>
                                                            {question.text}
                                                        </legend>
                                                        <div className="scorecard-scale">
                                                            {SCALE.map((item) => (
                                                                <label key={item.value} className={ratings[ratingKey(question.id)] === item.value ? 'is-selected' : undefined}>
                                                                    <input
                                                                        type="radio"
                                                                        name={`rating-${question.id}`}
                                                                        value={item.value}
                                                                        aria-label={`${item.value} ${item.value === 1 ? 'star' : 'stars'}, ${item.label}`}
                                                                        checked={ratings[ratingKey(question.id)] === item.value}
                                                                        onChange={() => setRating(question.id, item.value)}
                                                                    />
                                                                    <Stars count={item.value} />
                                                                    <small>{item.label}</small>
                                                                </label>
                                                            ))}
                                                        </div>
                                                    </fieldset>
                                                </li>
                                            ))}
                                        </ol>
                                    </section>

                                    <div className="scorecard-submit">
                                        {submitError && <p className="scorecard-form-error" role="alert">{submitError}</p>}
                                        <button className="pt-button pt-button--primary" type="submit" disabled={isSubmitting || !statementsReady}>
                                            {isSubmitting ? 'Submitting…' : 'Submit scorecard'}
                                        </button>
                                        <p>Citizen ratings collected online and in interviews make up 20% of the MMDCE’s final score.</p>
                                    </div>
                                </form>

                                <aside className="scorecard-aside" aria-label="Scorecard progress">
                                    <div className="pt-card scorecard-progress">
                                        <span className="section-kicker">Your progress</span>
                                        <p className="scorecard-progress__count">
                                            <strong>{answeredCount}</strong>
                                            <span>of {questions.length} statements rated</span>
                                        </p>
                                        <div className="scorecard-progress__track" role="meter" aria-valuemin={0} aria-valuemax={questions.length || 1} aria-valuenow={answeredCount} aria-label="Statements rated">
                                            <span style={{ width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%` }} />
                                        </div>
                                        <dl>
                                            <div>
                                                <dt>Profile</dt>
                                                <dd>{profileComplete ? 'Complete' : 'Still needed'}</dd>
                                            </div>
                                            <div>
                                                <dt>Average so far</dt>
                                                <dd>{average == null ? '—' : `${average.toFixed(1)} / 5`}</dd>
                                            </div>
                                            <div>
                                                <dt>Weight in the evaluation</dt>
                                                <dd>20%</dd>
                                            </div>
                                        </dl>
                                        {selectedDistrict && (
                                            <p className="scorecard-progress__place">
                                                Rating the MMDCE for <strong>{selectedDistrict.districtName}</strong>{selectedDistrict.regionName ? `, ${selectedDistrict.regionName}` : ''}.
                                            </p>
                                        )}
                                    </div>
                                </aside>
                            </div>
                        )}
                    </div>
                </section>
            </main>
            <PublicFooter />
            {isSubmitting && (
                <div className="scorecard-dialog">
                    <div
                        className="scorecard-dialog__panel"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="scorecard-progress-title"
                        aria-describedby="scorecard-progress-text"
                    >
                        <span className="scorecard-dialog__spinner" aria-hidden="true" />
                        <h2 id="scorecard-progress-title" tabIndex={-1}>Submitting your scorecard</h2>
                        <p id="scorecard-progress-text">Sending your ratings for {selectedDistrict?.districtName || 'your district'}.</p>
                    </div>
                </div>
            )}
            {toast && (
                <div className={`scorecard-toast scorecard-toast--${toast.tone}`} role="status">
                    {toast.message}
                </div>
            )}
        </div>
    )
}

const Field = ({ id, label, error, className = '', children }) => (
    <div className={`scorecard-field${className ? ` ${className}` : ''}${error ? ' is-invalid' : ''}`}>
        <label htmlFor={id}>{label}</label>
        {error ? React.cloneElement(children, { 'aria-describedby': `${id}-error` }) : children}
        {error && <p id={`${id}-error`} role="alert">{error}</p>}
    </div>
)

const ScorecardReceipt = ({ result, onAnother }) => {
    const citizenPoints = (result.average / 5) * 20

    return (
        <div className="scorecard-receipt">
            <div className="pt-card scorecard-receipt__summary">
                <span className="scorecard-receipt__mark" aria-hidden="true">
                    <svg viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7.5" /></svg>
                </span>
                <span className="section-kicker">Scorecard completed</span>
                <h2>Thank you for rating your MMDCE</h2>
                <p>
                    Your scorecard for {result.profile.year} has been submitted.
                    Your average rating is <strong>{result.average.toFixed(1)} out of 5</strong>.
                    Ratings like this one, gathered online and in physical interviews, make up 20% of the final evaluation.
                    On that scale, an average of {result.average.toFixed(1)} is {citizenPoints.toFixed(1)} of the 20 citizen points.
                </p>
                <dl>
                    <div><dt>District</dt><dd>{result.profile.districtName}</dd></div>
                    <div><dt>Region</dt><dd>{result.profile.regionName || '—'}</dd></div>
                    <div><dt>Year</dt><dd>{result.profile.year}</dd></div>
                    <div><dt>Community</dt><dd>{result.profile.community}</dd></div>
                    <div><dt>Gender</dt><dd>{result.profile.gender}</dd></div>
                    <div><dt>Age category</dt><dd>{result.profile.ageCategory}</dd></div>
                    <div><dt>Disability status</dt><dd>{result.profile.disabilityStatus}</dd></div>
                    <div><dt>Assembly contact in 12 months</dt><dd>{result.profile.assemblyContact}</dd></div>
                </dl>
                <button className="pt-button pt-button--secondary" type="button" onClick={onAnother}>Start another scorecard</button>
            </div>
            <ol className="scorecard-receipt__answers">
                {result.questions.map((question, index) => (
                    <li key={question.id}>
                        <span>{index + 1}</span>
                        <p>{question.text}</p>
                        <strong>
                            <Stars count={result.ratings[ratingKey(question.id)]} />
                            <small>{scaleLabel(result.ratings[ratingKey(question.id)])}</small>
                        </strong>
                    </li>
                ))}
            </ol>
        </div>
    )
}

export default CitizenScorecard
