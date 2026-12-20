import { hotPart as l, tab, type PartASL } from "../signals/signals"
import { useAtom } from "jotai";
import * as XLSX from 'xlsx'
import Papa from 'papaparse'
import { useState } from 'react'
import Circles from "./Loader";
import { api } from "../utils/api";


// Decks kept even with no days on hand
const KEEP_DECKS = ['io', 'p8', 'u1', 'p3', 'p5', 'u2', 'p4', 'u3', 'p6', 'p7', 'p9', 'p0']

// What the ASL Dashboard's header row says at each column the parse reads. The
// rows are read by position, so another report (the ASN Dashboard, say) would be
// read as nonsense or as nothing; and upload_part_asl wipes every PartASL before
// writing, so that nothing would clear the table.
const ASL_HEADERS: [number, string][] = [
    [1,  'F/U'],
    [2,  'PART'],
    [4,  'DUNS'],
    [5,  'SUPPLIER'],
    [10, 'CBAL'],
    [11, 'DOH'],
]

// The xlsx export has blank rows above the header; the csv starts with it
const HEADER_SEARCH_ROWS = 10

const headerText = (v: unknown) => String(v ?? '').trim().toUpperCase()

const isAslHeader = (row: unknown) =>
    Array.isArray(row) && ASL_HEADERS.every(([col, label]) => headerText(row[col]).includes(label))

const HotPartsASL = () => {

    const [hotPart, setRailPart] = useAtom(l)
    const [loading, setLoading] = useState(false)
    // Parsed from the chosen file, waiting on Upload to Database
    const [pending, setPending] = useState<Map<string, PartASL> | null>(null)
    const [uploaded, setUploaded] = useState<number | null>(null)
    const [error, setError] = useState('')
    const [, setTab] = useAtom(tab)
    const railASLAsMap = new Map(Object.entries(hotPart))

    const processData = (rawData: any[][]) => {
        try {
            const headerAt = rawData.slice(0, HEADER_SEARCH_ROWS).findIndex(isAslHeader)
            if (headerAt < 0) {
                const asn = rawData.slice(0, HEADER_SEARCH_ROWS).some(row =>
                    Array.isArray(row) && row.some(c => headerText(c) === 'ASN TYPE'))
                setError(asn
                    ? 'That looks like the ASN Dashboard report. Choose the ASL Dashboard report instead. Nothing was uploaded.'
                    : 'This isn\'t the ASL Dashboard report: its header row (Plant, F/U, Part, …, Plant CBAL, Plant DOH) wasn\'t found. Nothing was uploaded.')
                return
            }

            const partMap = new Map<string, PartASL>()

            rawData
                .slice(headerAt + 1)
                .filter(row => {
                    if (row.length < 3 || row[16] !== 'REQ') {
                        return false
                    }

                    const doh = parseFloat(row[11])
                    const deck = String(row[1] ?? '').trim().toLowerCase()

                    return doh > 0 || KEEP_DECKS.includes(deck)
                })
                .forEach((row: any) => {
                    const part = row[2]
                    const doh = parseFloat(row[11])
                    const deck = String(row[1] ?? '').trim().toLowerCase()
                    const existing = partMap.get(part)

                    if (
                        !existing ||
                        doh > 0 ||
                        KEEP_DECKS.includes(deck)
                    )  {
                        partMap.set(part, {
                            deck:     row[1],
                            part:     row[2],
                            duns:     row[4],
                            supplier: row[5],
                            doh:      parseFloat(row[11]),
                            bank:     parseInt(row[6]) || 0,
                            desc:     row[3],
                            cbal:     parseFloat(row[10]),
                            day1:     parseFloat(row[18]),
                            day2:     parseFloat(row[19]),
                            day3:     parseFloat(row[20]),
                            day4:     parseFloat(row[21]),
                            day5:     parseFloat(row[22]),
                            day6:     parseFloat(row[23]),
                            // Parsed like day1-6: the backend types these as f64 now,
                            // so a raw string would fail the whole upload
                            day7:     parseFloat(row[24]),
                            day8:     parseFloat(row[25]),
                            day9:     parseFloat(row[26]),
                            day10:    parseFloat(row[27]),
                            day11:    parseFloat(row[28]),
                            day12:    parseFloat(row[29]),
                            day13:    parseFloat(row[30]),
                            day14:    parseFloat(row[31]),
                            day15:    parseFloat(row[32]),
                            day16:    parseFloat(row[33]),
                            day17:    parseFloat(row[34]),
                            day18:    parseFloat(row[35]),
                            day19:    parseFloat(row[36]),
                            day20:    parseFloat(row[37]),
                            day21:    parseFloat(row[38]),
                        })
                    }
                })

            // The right report with no usable rows still mustn't reach the
            // upload: an empty list would wipe the table just the same
            if (partMap.size === 0) {
                setError('No REQ rows found in this ASL Dashboard report. Nothing was uploaded.')
                return
            }
            setPending(partMap)
        } catch (error) {
            console.log(error)
            setError('The file couldn\'t be read. Nothing was uploaded.')
        } finally {
            setLoading(false)
        }
    }

    const uploadData = async () => {
        // upload_part_asl wipes every PartASL before inserting
        if (!pending || pending.size === 0) return
        setLoading(true)
        setError('')
        try {
            const res = await api.post('/api/upload_part_asl', Array.from(pending.values()))
            // The backend reports a failed upload as 200 with an error string, so
            // success has to be read from the body rather than the status.
            if (res.data !== 'PartASL uploaded successfully') {
                setError(typeof res.data === 'string' && res.data ? res.data : 'Upload failed')
                return
            }

            setRailPart(Object.fromEntries(pending))
            setUploaded(pending.size)
            setPending(null)
        } catch(error: any) {
            console.log(error)
            setError(error?.response?.data || 'Upload failed')
        } finally {
            setLoading(false)
        }
    }

    const handleFileUpload2 = (event: React.ChangeEvent<HTMLInputElement>) => {
        
        setLoading(true);
        setUploaded(null);
        setPending(null);
        setError('');

        const file = event.target.files?.[0];
        // Cleared so choosing the same file again (after picking the wrong one) still fires
        event.target.value = '';
        // Cancelling the file picker lands here — without this the spinner never ends.
        if (!file) { setLoading(false); return; }

        const isCSV = file.name.endsWith('.csv');

        if (isCSV) {

            Papa.parse(file, {
                header: false,
                skipEmptyLines: true,
                complete: (results: any) => {
                    processData(results.data);
                },
                error: () => {
                    setError('The file couldn\'t be read. Nothing was uploaded.');
                    setLoading(false);
                },
            });
        } else {
            
            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    const arrayBuffer = e.target?.result;
                    const workbook = XLSX.read(arrayBuffer, { type: 'array' });
                    const sheetName = workbook.SheetNames[0];
                    const sheet = workbook.Sheets[sheetName];
                    const rawData: any = XLSX.utils.sheet_to_json(sheet, { header: 1 });
                    processData(rawData);
                } catch (error) {
                    console.log(error);
                    setError('The file couldn\'t be read. Nothing was uploaded.');
                    setLoading(false);
                }
            };
            reader.readAsArrayBuffer(file);
        }        
    };

    const renderForm = () => {
        return (
            <>
                <div style={{ marginLeft: 'auto', marginRight: 'auto', marginTop: '3%', minHeight: '50vh', width: '70vw'}}>
                    <h3 style={{marginTop: '5%', marginBottom: '5%'}}>Input ASL Dashboard report for Days on Hand and Daily Usage Requirements</h3>
                    <h5 style={{marginTop: '2%', marginBottom: '2%'}}><a href='https://gmap-followup.gm.com/#/asl-dashboard' target='_blank'>GMAP Link</a></h5>
                    <input
                        id="file-upload2"
                        type="file"
                        accept=".xlsx, .xls, .csv"
                        onChange={handleFileUpload2}
                        style={{ display: 'none' }}
                    />
                    <label htmlFor="file-upload2" className="btn btn-primary">
                        Upload GMAP
                    </label>
                    {pending && (
                        <>
                            <h4 style={{ marginTop: '5%' }}>{pending.size} parts loaded</h4>
                            {/* Own line and colour, so it can't be taken for Next below */}
                            <div>
                                <a onClick={uploadData} className="btn btn-success mt-3">
                                    Upload to Database
                                </a>
                            </div>
                        </>
                    )}
                    {uploaded !== null && (
                        <p style={{ color: 'green', marginTop: '2%' }}>
                            Uploaded {uploaded} part{uploaded !== 1 ? 's' : ''} successfully
                        </p>
                    )}
                    {error && <p style={{ color: 'red', marginTop: '2%' }}>{error}</p>}
                </div>
            </>
        )
    }

    return (
        <>
            {loading ? <Circles /> : renderForm()}
            {railASLAsMap.size > 0 && 
                <>
                    <a onClick={() => setTab(prevTab => prevTab + 1)} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                        Next
                    </a>
                </>
            }
        </>
    )
}

export default HotPartsASL