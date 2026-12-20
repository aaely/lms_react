import { type IncomingLMSRecord } from "../signals/signals"
import Papa from 'papaparse'
import { useState } from 'react'
import Circles from "./Loader";
import { api } from "../utils/api";

type LmsPayload = {
    load_no:               string
    location:              string
    dock:                  string
    route_id:              string
    route_ver:             string
    scac:                  string
    status:                string
    trailer:               string
    trailer2:              string
    schedule_start_time:   string
    schedule_arrival_time: string
    actual_start_time:     string
    actual_end_time:       string
    dock_sequence:         string
    aca:                   string
}

// Columns the LMS export must have. upload_lms deletes every LMSRecord before
// writing, so another CSV (whose rows would all read blank here) would wipe
// the schedule. aca isn't listed: older exports don't carry it.
const REQUIRED_COLUMNS: (keyof IncomingLMSRecord)[] = [
    'loadNo', 'dock', 'routeid', 'scac', 'trailer1', 'SchedArrivalTime',
]

// The export starts with a byte-order mark, which would otherwise stick to "loadNo"
const cleanHeader = (h: string) => h.replace(/^﻿/, '').trim()

const UploadLMS = () => {

    const [loading, setLoading] = useState(false)
    // Parsed from the chosen file, waiting on Upload to Database
    const [pending, setPending] = useState<LmsPayload[] | null>(null)
    // Dock Y loads in the file, left out of the upload
    const [skipped, setSkipped] = useState(0)
    const [uploaded, setUploaded] = useState<number | null>(null)
    const [error, setError] = useState('')

    const handleLMSUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        setLoading(true)
        setUploaded(null)
        setPending(null)
        setSkipped(0)
        setError('')
        const file = event.target.files?.[0]
        // Cleared so choosing the same file again (after picking the wrong one) still fires
        event.target.value = ''
        // Cancelling the file picker lands here — without this the spinner never ends.
        if (!file) { setLoading(false); return }

        Papa.parse<IncomingLMSRecord>(file, {
            header: true,
            skipEmptyLines: true,
            transformHeader: cleanHeader,
            complete: (results) => {
                try {
                    const columns = results.meta.fields ?? []
                    const missing = REQUIRED_COLUMNS.filter(c => !columns.includes(c))
                    if (missing.length > 0) {
                        setError(`This isn't the LMS schedule export: it has no ${missing.join(', ')} column${missing.length !== 1 ? 's' : ''}. Nothing was uploaded.`)
                        return
                    }

                    const payload: LmsPayload[] = results.data.map(row => ({
                        load_no:               row.loadNo ?? '',
                        location:              row.location ?? '',
                        dock:                  row.dock ?? '',
                        route_id:              row.routeid ?? '',
                        route_ver:             row.routever ?? '',
                        scac:                  row.scac ?? '',
                        status:                row.status ?? '',
                        trailer:               row.trailer1 ?? '',
                        trailer2:              row.trailer2 ?? '',
                        schedule_start_time:   row.ScheduleStartTime ?? '',
                        schedule_arrival_time: row.SchedArrivalTime ?? '',
                        actual_start_time:     row.ActualStartTime ?? '',
                        actual_end_time:       row.ActualEndTime ?? '',
                        dock_sequence:         row.dock_sequence ?? '',
                        aca:                   row.aca ?? '',
                    }))
                    // Lines with no load # are trailing blanks or a footer, not loads
                    const loads = payload.filter(a => a.load_no.trim() !== '')
                    const entries = loads.filter(a => a.dock.trim().toUpperCase() !== 'Y')

                    // The right file with no loads still mustn't reach the upload:
                    // an empty list would wipe the schedule just the same
                    if (entries.length === 0) {
                        setError('No loads found in this LMS export. Nothing was uploaded.')
                        return
                    }
                    setSkipped(loads.length - entries.length)
                    setPending(entries)
                } catch (e) {
                    console.log(e)
                    setError('The file couldn\'t be read. Nothing was uploaded.')
                } finally {
                    setLoading(false)
                }
            },
            error: () => {
                setError('The file couldn\'t be read. Nothing was uploaded.')
                setLoading(false)
            },
        })
    }

    const uploadData = async () => {
        // upload_lms deletes every LMSRecord before inserting
        if (!pending || pending.length === 0) return
        setLoading(true)
        setError('')
        try {
            const res = await api.post('/api/upload_lms', pending)
            // A failed upload comes back as 200 with an error string; a good one
            // returns the saved records
            if (!Array.isArray(res.data)) {
                setError(typeof res.data === 'string' && res.data ? res.data : 'Upload failed')
                return
            }
            setUploaded(pending.length)
            setPending(null)
        } catch (e: any) {
            console.log(e)
            setError(e?.response?.data || 'Upload failed')
        } finally {
            setLoading(false)
        }
    }

    const renderForm = () => (
        <div style={{ marginLeft: 'auto', marginRight: 'auto', marginTop: '3%', width: '70vw' }}>
            <h3 style={{ marginBottom: '2%' }}>Upload LMS Schedule</h3>
            <input
                id="file-upload-lms"
                type="file"
                accept=".csv"
                onChange={handleLMSUpload}
                style={{ display: 'none' }}
            />
            <label htmlFor="file-upload-lms" className="btn btn-primary">
                Choose CSV
            </label>
            {pending && (
                <>
                    <h4 style={{ marginTop: '5%' }}>
                        {pending.length} load{pending.length !== 1 ? 's' : ''} loaded
                        {skipped > 0 && <small style={{ color: '#888' }}> ({skipped} dock Y left out)</small>}
                    </h4>
                    <div>
                        <a onClick={uploadData} className="btn btn-success mt-3">
                            Upload to Database
                        </a>
                    </div>
                </>
            )}
            {uploaded !== null && (
                <p style={{ color: 'green', marginTop: '2%' }}>
                    Uploaded {uploaded} record{uploaded !== 1 ? 's' : ''} successfully
                </p>
            )}
            {error && <p style={{ color: 'red', marginTop: '2%' }}>{error}</p>}
        </div>
    )

    return loading ? <Circles /> : renderForm()
}

export default UploadLMS
