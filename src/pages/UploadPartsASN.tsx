import { hotASN as l, tab, type PartASN, hotPart, type PartASL } from "../signals/signals"
import { useAtom } from "jotai";
import * as XLSX from 'xlsx'
import Papa from 'papaparse'
import { useState } from 'react'
import Circles from "./Loader";
import { api } from "../utils/api";

// What the ASN Dashboard's header row says at each column the parse reads. The
// rows are read by position, so another report (the ASL Dashboard, say) would be
// read as nonsense or as nothing; and upload_part_asn wipes every PartASN before
// writing, so that nothing would clear the table.
const ASN_HEADERS: [number, string][] = [
    [0,  'ASN TYPE'],
    [4,  'PART'],
    [12, 'DUNS'],
    [15, 'QTY'],
    [20, 'SID'],
    [25, 'SCAC'],
    [26, 'TRAILER'],
]

// The xlsx export has a block of filter rows above the header
const HEADER_SEARCH_ROWS = 15

const headerText = (v: unknown) => String(v ?? '').trim().toUpperCase()

const isAsnHeader = (row: unknown) =>
    Array.isArray(row) && ASN_HEADERS.every(([col, label]) => headerText(row[col]).includes(label))

// A cell as trimmed text: numbers (a part # or DUNS the sheet typed as numeric)
// come out as text rather than failing .trim(), and blanks as '' — the backend's
// PartASN text fields have no default, so a missing one would fail the upload
const text = (v: unknown): string => v === null || v === undefined ? '' : String(v).trim()

const HotPartsASN = () => {

    const [railASN, setRailASN] = useAtom(l)
    const [railASL, setRailASL] = useAtom(hotPart)
    const [loading, setLoading] = useState(false)
    // Parsed from the chosen file, waiting on Upload to Database
    const [pending, setPending] = useState<PartASN[] | null>(null)
    const [uploaded, setUploaded] = useState<number | null>(null)
    const [error, setError] = useState('')
    const [, setTab] = useAtom(tab)
    const railASLMap = new Map(Object.entries(railASL))
    const railASNMap = new Map(Object.entries(railASN))

    const processAndSave = (asnMap: Map<string, PartASN[]>, partMap: Map<string, PartASL>) => {
        const updatedParts = { ...Object.fromEntries(partMap) };
        const updatedAsns: Record<string, PartASN[]> = {...Object.fromEntries(asnMap)};

        setRailASL(updatedParts);
        setRailASN(updatedAsns);
    };

    const processData = (rawData: any[][]) => {
        try {
            const headerAt = rawData.slice(0, HEADER_SEARCH_ROWS).findIndex(isAsnHeader)
            if (headerAt < 0) {
                const asl = rawData.slice(0, HEADER_SEARCH_ROWS).some(row =>
                    Array.isArray(row) && row.some(c => headerText(c) === 'PLANT DOH'))
                setError(asl
                    ? 'That looks like the ASL Dashboard report. Choose the ASN Dashboard report instead. Nothing was uploaded.'
                    : 'This isn\'t the ASN Dashboard report: its header row (ASN Type, …, Part, DUNS, Qty, SID, SCAC, Trailer) wasn\'t found. Nothing was uploaded.')
                return
            }

            const parsedData = rawData
                .slice(headerAt + 1)
                .filter(row => row.length >= 3)
                .map((row: any) => ({
                    scac:         text(row[25]),
                    trailer:      text(row[26]),
                    deck:         text(row[2]),
                    part:         text(row[4]),
                    duns:         text(row[12]),
                    quantity:     parseFloat(row[15]),
                    status:       parseInt(row[19]),
                    sid:          text(row[20]),
                    shipComment:  text(row[21]),
                    countComment: text(row[8]),
                    dock:         text(row[28]),
                    shipDate:     text(row[16]),
                    eda:          text(row[17]),
                    eta:          text(row[18]),
                    mode:         text(row[22]),
                    country:      text(row[14])
                }));
            // Lines without a SID are the filter block and blank rows above and below the data
            const filtered: PartASN[] = parsedData.filter(a => a.sid !== '' && a.scac !== 'SCAC')

            // The right report with no ASN lines still mustn't reach the upload:
            // an empty list would wipe the table just the same
            if (filtered.length === 0) {
                setError('No ASN lines found in this ASN Dashboard report. Nothing was uploaded.')
                return
            }
            setPending(filtered)
        } catch (error) {
            console.log(error)
            setError('The file couldn\'t be read. Nothing was uploaded.')
        } finally {
            setLoading(false)
        }
    };

    const uploadData = async () => {
        // upload_part_asn wipes every PartASN before inserting
        if (!pending || pending.length === 0) return
        setLoading(true)
        setError('')
        try {
            const res = await api.post('/api/upload_part_asn', pending)
            // The backend reports a failed upload as 200 with an error string, so
            // success has to be read from the body rather than the status.
            if (res.data !== 'PartASN uploaded successfully') {
                setError(typeof res.data === 'string' && res.data ? res.data : 'Upload failed')
                return
            }
            const newMap = new Map<string, PartASN[]>();
            pending.forEach((asn: PartASN) => {
                const trailer = asn.trailer
                newMap.set(trailer, [...(newMap.get(trailer) ?? []), asn])
            });
            processAndSave(newMap, railASLMap)
            setUploaded(pending.length)
            setPending(null)
        } catch (error: any) {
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
                    <h3 style={{marginTop: '5%', marginBottom: '5%'}}>Input ASN Dashboard report for ASN information</h3>
                    <h5 style={{marginTop: '2%', marginBottom: '2%'}}><a href='https://gmap-followup.gm.com/#/asn-dashboard' target='_blank'>GMAP Link</a></h5>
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
                            <h4 style={{ marginTop: '5%' }}>{pending.length} ASN line{pending.length !== 1 ? 's' : ''} loaded</h4>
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
                            Uploaded {uploaded} ASN line{uploaded !== 1 ? 's' : ''} successfully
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
            {railASNMap.size > 0 && 
                <>
                    <a onClick={() => setTab(prevTab => prevTab + 1)} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                        Next
                    </a>
                </>
            }
        </>
    )
}

export default HotPartsASN