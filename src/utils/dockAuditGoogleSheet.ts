/// <reference types="google.accounts" />
import { type TrailerRecord } from '../signals/signals'
import { boardDateShift } from './dateShift'

/*
 * The Dock Audit Sheet: the shift's schedule as the formatted sheet the docks
 * audit against — blue filtered header, bordered rows, frozen through Dock Code.
 * Created as a new Google Sheet in the user's own Drive through the Sheets API,
 * signed in with their Google account (Google Identity Services, loaded in index.html).
 */

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string
// drive.file: only lets the app see the files it creates itself
const SCOPE = 'https://www.googleapis.com/auth/drive.file'

const BLUE   = '#0070C0'
const BORDER = '#92D050'
const WHITE  = '#FFFFFF'
// Aptos Narrow isn't available in Google Sheets; Roboto Condensed is the closest narrow font
const FONT   = 'Roboto Condensed'

type Align = 'left' | 'center'

interface Column {
    header: string
    width:  number          // in Excel characters, converted to pixels below
    align?: Align
    value:  (t: TrailerRecord) => string | number
}

// 2026-11-05 → 11/5/2026; anything else is passed through as entered
const sheetDate = (d: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d ?? '')
    return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : (d ?? '')
}

// 00:30 → 0:30
const sheetTime = (t: string): string => {
    const m = /^(\d{1,2}):(\d{2})/.exec(t ?? '')
    return m ? `${Number(m[1])}:${m[2]}` : (t ?? '')
}

const SHIFT_LABELS: Record<string, string> = {
    '1st': 'A-Day',
    '2nd': 'B-Aft',
    '3rd': 'C-Mid',
}

// 2026-03-11-2nd → 3/11-B-Aft; anything else is passed through as entered
const sheetDateShift = (ds: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})-(.+)$/.exec(ds ?? '')
    const shift = m && SHIFT_LABELS[m[4].trim().toLowerCase()]
    return m && shift ? `${Number(m[2])}/${Number(m[3])}-${shift}` : (ds ?? '')
}

const COLUMNS: Column[] = [
    { header: 'Date/Shift',           width: 11, value: t => sheetDateShift(t.dateShift) },
    { header: 'Hour',                 width: 5,  value: t => { const h = Number(t.hour); return `${t.hour ?? ''}` === '' || isNaN(h) ? '' : h } },
    { header: 'LMS/Accent',           width: 11, value: t => `${t.lmsAccent ?? ''}` },
    { header: 'Dock Code',            width: 6,  value: t => t.dockCode },
    { header: 'Dock Door',            width: 6,  value: t => t.door ?? '' },
    { header: 'Aca Type',             width: 8,  align: 'left', value: t => t.acaType },
    { header: 'Status',               width: 9,  align: 'left', value: t => t.status },
    { header: 'Route Id',             width: 15, align: 'left', value: t => t.routeId },
    { header: 'Scac',                 width: 7,  value: t => t.scac },
    { header: 'Trailer 1#',           width: 10, align: 'left', value: t => t.trailer1 },
    { header: 'Trailer 2#',           width: 10, align: 'left', value: t => t.trailer2 },
    { header: '1st Supplier',         width: 24, align: 'left', value: t => t.firstSupplier },
    { header: 'Dock Stop Sequence',   width: 9,  value: t => t.dockStopSequence },
    { header: 'Plan Start Date',      width: 11, value: t => sheetDate(t.planStartDate) },
    { header: 'Plan Start Time',      width: 6,  value: t => sheetTime(t.planStartTime) },
    { header: 'Schedule Start Date',  width: 11, value: t => sheetDate(t.scheduleStartDate) },
    { header: 'Adjusted Start Time',  width: 8,  value: t => sheetTime(t.adjustedStartTime) },
    { header: 'Schedule End Date',    width: 11, value: t => sheetDate(t.scheduleEndDate) },
    { header: 'Schedule End Time',    width: 8,  value: t => sheetTime(t.scheduleEndTime) },
    // The four the floor fills in by hand; whatever the record already has is carried
    { header: 'Plan\nStart\nTime',    width: 7,  value: () => '' },
    { header: 'Gate\nArrival\nTime',  width: 7,  value: t => sheetTime(t.gateArrivalTime) },
    { header: 'Actual\nStart\nTime',  width: 7,  value: t => sheetTime(t.actualStartTime) },
    { header: 'Actual\nEnd\nTime',    width: 7,  value: t => sheetTime(t.actualEndTime) },
    { header: 'Status O/X',           width: 8,  value: t => t.statusOX },
    { header: 'Ryder Comments',       width: 38, align: 'left', value: t => t.loadComments || t.ryderComments || '' },
    { header: 'GM  Comments',         width: 30, align: 'left', value: t => t.gmComments ?? '' },
]

// Columns kept in view while scrolling right: Date/Shift through Dock Code
const FROZEN_COLUMNS = 4

const startOf = (t: TrailerRecord): number => {
    const at = new Date(`${t.scheduleStartDate}T${t.adjustedStartTime}`).getTime()
    return isNaN(at) ? Infinity : at
}

/** "Dock Audit Sheet 11-15-2026-2nd", from the dateShift most of the rows carry. */
export const dockAuditFileName = (trailers: TrailerRecord[], suffix = ''): string => {
    const stamp = boardDateShift(trailers)
    const m = /^(\d{4})-(\d{2})-(\d{2})-(.+)$/.exec(stamp ?? '')
    let name: string
    if (m) {
        name = `Dock Audit Sheet ${m[2]}-${m[3]}-${m[1]}-${m[4]}`
    } else {
        // Rows with no usable stamp: today's date, and whatever the stamp says
        const d = new Date()
        const pad = (n: number) => String(n).padStart(2, '0')
        name = `Dock Audit Sheet ${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${d.getFullYear()}${stamp ? `-${stamp}` : ''}`
    }
    return suffix ? `${name} ${suffix}` : name
}

/* ---------- Google sign-in ---------- */

let token: { value: string; expires: number } | null = null

/** Uses the cached token while it's still good; otherwise shows Google's sign-in pop-up. */
const getToken = (): Promise<string> => {
    if (token && Date.now() < token.expires) return Promise.resolve(token.value)
    if (!window.google?.accounts?.oauth2) return Promise.reject(new Error('Google sign-in script not loaded'))
    return new Promise((resolve, reject) => {
        google.accounts.oauth2.initTokenClient({
            client_id: CLIENT_ID,
            scope: SCOPE,
            callback: res => {
                if (res.error || !res.access_token) {
                    reject(new Error(res.error_description || res.error || 'Google sign-in failed'))
                    return
                }
                // Refresh a minute early so a request never goes out on an expiring token
                token = { value: res.access_token, expires: Date.now() + (Number(res.expires_in) - 60) * 1000 }
                resolve(res.access_token)
            },
            error_callback: err => reject(new Error(err.message || err.type)),   // e.g. pop-up closed
        }).requestAccessToken()
    })
}

/* ---------- Sheet formatting ---------- */

const rgb = (hex: string) => ({
    red:   parseInt(hex.slice(1, 3), 16) / 255,
    green: parseInt(hex.slice(3, 5), 16) / 255,
    blue:  parseInt(hex.slice(5, 7), 16) / 255,
})

const HEADER_FORMAT = {
    backgroundColor:     rgb(BLUE),
    horizontalAlignment: 'CENTER',
    verticalAlignment:   'BOTTOM',
    wrapStrategy:        'WRAP',
    textFormat:          { fontFamily: FONT, fontSize: 11, bold: true, foregroundColor: rgb(WHITE) },
}

const edge = { style: 'SOLID', color: rgb(BORDER) }
const DATA_FORMATS = COLUMNS.map(c => ({
    backgroundColor:     rgb(WHITE),
    borders:             { top: edge, bottom: edge, left: edge, right: edge },
    horizontalAlignment: c.align === 'left' ? 'LEFT' : 'CENTER',
    verticalAlignment:   'MIDDLE',
    textFormat:          { fontFamily: FONT, fontSize: 11 },
}))

// Every cell gets a value, even blank ones, so empty cells are filled and bordered too
const cell = (value: string | number | undefined, format: object) => ({
    userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: String(value ?? '') },
    userEnteredFormat: format,
})

// Excel column width (characters) → pixels, roughly
const px = (chars: number) => Math.round(chars * 7 + 5)

/**
 * Creates the Dock Audit Sheet as a new Google Sheet in the user's Drive and opens it
 * in a new tab. Returns the sheet's URL (the caller can show it as a link in case the
 * browser blocks the new tab). Call this straight from the click handler, without an
 * `await` before it, so the browser allows Google's sign-in pop-up.
 */
export const createDockAuditSheet = async (trailers: TrailerRecord[], suffix = ''): Promise<string | undefined> => {
    if (trailers.length === 0) return
    const access = await getToken()

    // By dock, then schedule start date and adjusted start time (startOf is both)
    const rows = [...trailers].sort((a, b) =>
        (a.dockCode || '').trim().localeCompare((b.dockCode || '').trim())
        || startOf(a) - startOf(b)
        || (a.routeId || '').localeCompare(b.routeId || ''))

    const body = {
        properties: { title: dockAuditFileName(trailers, suffix) },
        sheets: [{
            properties: {
                sheetId: 0,
                title: 'Dock Audit',
                gridProperties: {
                    rowCount: Math.max(1000, rows.length + 1),
                    columnCount: COLUMNS.length,
                    frozenRowCount: 1,
                    frozenColumnCount: FROZEN_COLUMNS,
                },
            },
            data: [{
                startRow: 0,
                startColumn: 0,
                rowMetadata: [{ pixelSize: 64 }],                       // 48pt header row
                columnMetadata: COLUMNS.map(c => ({ pixelSize: px(c.width) })),
                rowData: [
                    { values: COLUMNS.map(c => cell(c.header, HEADER_FORMAT)) },
                    ...rows.map(t => ({ values: COLUMNS.map((c, i) => cell(c.value(t), DATA_FORMATS[i])) })),
                ],
            }],
            // No end row: the filter covers every row below the header
            basicFilter: { range: { sheetId: 0, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: COLUMNS.length } },
        }],
    }

    const res = await fetch('https://sheets.googleapis.com/v4/spreadsheets?fields=spreadsheetUrl', {
        method: 'POST',
        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
    if (res.status === 401) token = null   // token revoked or expired: sign in again next time
    if (!res.ok) throw new Error(`Google Sheets ${res.status}: ${await res.text()}`)

    const { spreadsheetUrl } = await res.json() as { spreadsheetUrl: string }
    const tab = window.open(spreadsheetUrl, '_blank')
    if (tab) tab.opener = null
    return spreadsheetUrl
}
