import { tab, allTrls, isHoliday, scheduleRange } from "../signals/signals"
import { useAtom } from "jotai";
import * as XLSX from 'xlsx'
import Papa from 'papaparse'
import { useState } from 'react'
import Circles from "./Loader";
import { v4 } from 'uuid';
import { rangeDateShift } from '../utils/dateShift'
import { routePrefix } from '../utils/routePrefix'

const localDateString = (): string => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const currentShift = () => {
    const t = new Date()
    const h = t.getHours()
    if (h >= 23 || h < 7) {
        return '1st'
    }
    if (h >= 7 && h < 15) {
        return '2nd'
    } 
    return '3rd'
}

const getShiftDateRange = (shift: string, isHoliday: boolean): { start: Date, end: Date } => {
    const today = new Date()
    const y = today.getFullYear()
    const m = today.getMonth()
    const d = today.getDate()

    const isSunday = today.getDay() === 0 || isHoliday

    switch (shift) {
        case '1st':
            return {
                start: new Date(y, m, d, 6, 0),
                end:   new Date(y, m, d, 13, 59)
            }
        case '2nd':
            return {
                start: new Date(y, m, d, 14, 0),
                end:   new Date(y, m, d, 21, 59)
            }
        case '3rd':
            return {
                start: new Date(y, m, d, isSunday ? 20 : 22, 0),
                end:   new Date(y, m, d + 1, isSunday ? 5 : 5, 59)
            }
        default:
            return {
                start: new Date(y, m, d, 0, 0),
                end:   new Date(y, m, d, 23, 59)
            }
    }
}

const inShiftRange = (dateStr: string, timeStr: string, shift: string, isHoliday: boolean): boolean => {
    const dt = new Date(`${dateStr}T${timeStr}`)
    const { start, end } = getShiftDateRange(shift, isHoliday)
    return dt >= start && dt <= end
}


const keywords = ['gmvm ar', 'android', 'avancez', 'universal']

const parseExcelDateEstToCst = (serial: number) => {
    const utcMs = Math.round((serial - 25569) * 86400 * 1000 / 60000) * 60000
    const cstMs = utcMs - (1 * 60 * 60 * 1000)

    const date = new Date(cstMs)
    const dateStr = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
    const timeStr = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`

    return { dateStr, timeStr }
}

const parseExcelDate = (serial: number) => {
    const date = new Date((serial - 25569) * 86400 * 1000)
    const dateStr = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
    const timeStr = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`

    return { dateStr, timeStr }
}

// A sheet cell as trimmed text: whole numbers come out as "12345", blanks as ''
const cell = (v: unknown): string => v == null ? '' : String(v).trim()

// Lanes that are real routes; any other lane goes on the schedule by its load #
const ROUTE_PREFIXES = ['ARM', 'ARG', 'ARJ', 'ARR', 'ARN', 'ARD', 'ARS', 'ARC']

const getDock = (c: string, d: string, p: string) => {
    if (c.toLowerCase().includes('universal')) return 'U'
    if (c.toLowerCase().includes('avancez')) return 'V'
    if (c.toLowerCase().includes('android')) return 'V'
    if (p.split('-')[1]?.toLowerCase().includes('u')) return 'U'
    if (p.split('-')[1]?.toLowerCase().includes('v')) return 'V'
    if (p.split('-')[1]?.toLowerCase().includes('e') && !p.split('-')[1]?.toLowerCase().includes('b')) return 'E'
    if (p.split('-')[1]?.toLowerCase().includes('bw')) return 'BW'
    if (p.split('-')[1]?.toLowerCase().includes('bn')) return 'BN'
    if (p.split('-')[1]?.toLowerCase().includes('be')) return 'BE'
    if (p.split('-')[1]?.toLowerCase().includes('f') && p.split('-')[1]?.toLowerCase() !== 'f1') return 'F'
    if (p.split('-')[1]?.toLowerCase() === 'f1' ) return 'F1'
    return d
}

const getDuns = (d: string, c: string) => {
    if (d.length > 1) return d
    const match = c.match(/DUNS\s*(\d+)/)
    return match ? match[1] : ''
}

const Ascent = () => {

    const [loading, setLoading] = useState(false)
    const [, setTab] = useAtom(tab)
    const [, setAll] = useAtom(allTrls)
    const [h] = useAtom(isHoliday)
    const [range] = useAtom(scheduleRange)

    const processData = (rawData: any[][]) => {
        const parsedData = rawData
            .slice(1)
            .filter(row => row.length >= 3)
            .filter(row => row[18] !== 'N')
            .filter(row => keywords.some(k => String(row[6]).toLowerCase().includes(k)))
            .map((row: any) => {
                // The sheet hands whole numbers (load #, trailer, DUNS, part) over as
                // numbers; every text field goes through cell() so the pages that
                // lowercase them can't hit a number
                const loadNo = cell(row[0])
                const start  = parseExcelDateEstToCst(row[16])
                const end    = parseExcelDate(row[16])
                const dock   = getDock(cell(row[6]), cell(row[7]), cell(row[12]))
                // A lane under one of the route prefixes is the route; anything else goes by its load #
                // 6 characters, 7 for ARM320 / ARC / ARD (see routePrefix)
                const lane    = routePrefix(cell(row[3]))
                const isRoute = ROUTE_PREFIXES.some(p => lane.startsWith(p))
                const kind   = cell(row[23])

                return {
                    uuid: v4(),
                    dateShift: rangeDateShift(range) ?? `${localDateString()}-${currentShift()}`,
                    hour: parseInt(start.timeStr),
                    lmsAccent: loadNo,
                    dockCode: dock.trim(),
                    acaType: 'EXPEDITE',
                    status: 'EXPEDITE',
                    routeId: isRoute ? lane : loadNo,
                    scac: cell(row[21]),
                    trailer1: cell(row[20]),
                    trailer2: '',
                    editRef: '',
                    firstSupplier: cell(row[5]),
                    dockStopSequence: dock,
                    planStartDate: start.dateStr,
                    planStartTime: start.timeStr,
                    scheduleStartDate: start.dateStr,
                    adjustedStartTime: start.timeStr,
                    scheduleEndDate: end.dateStr,
                    scheduleEndTime: end.timeStr,
                    gateArrivalTime: '',
                    doorArrivalTime: '',
                    actualStartTime: '',
                    actualEndTime: '',
                    statusOX: '',
                    loadComments: kind === 'I' || kind === 'R'
                        ? `DUNS: ${getDuns(cell(row[4]), cell(row[5]))} PART: ${parseInt(cell(row[12]))} RT`
                        : 'One Way No Reload',
                    ryderComments: '',
                    gmComments: '',

                    dockComments: '',
                    gateArrivalDate: '',
                    doorArrivalDate: '',
                    actualStartDate: '',
                    actualEndDate: '',
                    stat: '',
                    lowestDoh: '',
                    door: ''
                }
            });
        
        const shift = currentShift()

        const enriched = parsedData
            .filter(a => {
                if (range) {
                    const dt = new Date(`${a.planStartDate}T${a.planStartTime}`)
                    return dt >= new Date(`${range.startDate}T${range.startTime}`) && dt <= new Date(`${range.endDate}T${range.endTime}`)
                }
                return inShiftRange(a.planStartDate, a.planStartTime, shift, h)
            })
            .map(a => ({
                ...a,
                dockCode: a.dockCode.length > 0 ? a.dockCode : '?',
                origin: 'Ascent'
            }))
        setAll(prev => [...prev, ...enriched])

        setLoading(false)
        setTab(prevTab => prevTab + 1)
    };

    const handleFileUpload2 = (event: React.ChangeEvent<HTMLInputElement>) => {
        
        setLoading(true);

        const file = event.target.files?.[0];
        if (!file) return;

        const isCSV = file.name.endsWith('.csv');

        if (isCSV) {

            Papa.parse(file, {
                header: false,
                skipEmptyLines: true,
                complete: (results: any) => {
                    processData(results.data);
                }
            });
        } else {
            
            const reader = new FileReader();
            reader.onload = (e) => {
                const arrayBuffer = e.target?.result;
                const workbook = XLSX.read(arrayBuffer, { type: 'array' });
                const sheetName = workbook.SheetNames[0];
                const sheet = workbook.Sheets[sheetName];
                const rawData: any = XLSX.utils.sheet_to_json(sheet, { header: 1 });
                processData(rawData);
            };
            reader.readAsArrayBuffer(file);
        }        
    };

    const renderForm = () => {
        return (
            <>
                <div style={{ marginLeft: 'auto', marginRight: 'auto', marginTop: '3%', height: '50vh', width: '70vw'}}>
                    <h3 style={{marginTop: '5%', marginBottom: '5%'}}>Input Daily Dock Schedule Report for LMS Trailer Information</h3>
                    <input
                        id="file-upload2"
                        type="file"
                        accept=".xlsx, .xls, .csv"
                        onChange={handleFileUpload2}
                        style={{ display: 'none' }}
                    />
                    <label htmlFor="file-upload2" className="btn btn-primary">
                        Upload Status Board Report
                    </label>
                </div>
            </>
        )
    }


    return (
        <>
            {loading ? <Circles /> : renderForm()}
                <>
                    <h4>Ascent Loads successfully pulled</h4>
                    <a onClick={() => setTab(prevTab => prevTab + 1)} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                        Next
                    </a>
                </>
        </>
    )
}

export default Ascent